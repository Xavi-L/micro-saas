import type { LucideIcon } from 'lucide-react';
import {
  Ban,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  RotateCw,
  Scissors,
  Split,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { flattenGroupsForGrid } from '../../core/grouping';
import { createPreviewObjectUrl } from '../../services/thumbnailPool';
import { useBatchStore } from '../../store/useBatchStore';
import { isEditableTarget } from '../layout/useGlobalShortcuts';

const ROLE_LABEL = {
  active: 'Active photo',
  marker: 'Marker · Excluded',
  discarded: 'Discarded',
} as const;

interface ToolbarButtonProps {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
}

function ToolbarButton({
  icon: Icon,
  label,
  onClick,
  disabled = false,
  active = false,
}: ToolbarButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
        active
          ? 'border-neutral-900 bg-neutral-900 text-white'
          : 'border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-100 hover:text-neutral-900'
      }`}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {label}
    </button>
  );
}

/**
 * Full-screen quick-zoom preview. The HD `ObjectURL` is created on demand and
 * revoked as soon as the photo changes or the overlay closes (03 §4.3).
 */
export function ZoomLightbox() {
  const zoomedPhotoId = useBatchStore((state) => state.zoomedPhotoId);
  const photosById = useBatchStore((state) => state.photosById);
  const groups = useBatchStore((state) => state.groups);
  const splitMode = useBatchStore((state) => state.splitMode);

  const setZoomedPhotoId = useBatchStore((state) => state.setZoomedPhotoId);
  const setFocusedPhotoId = useBatchStore((state) => state.setFocusedPhotoId);
  const toggleMarker = useBatchStore((state) => state.toggleMarker);
  const toggleManualBreak = useBatchStore((state) => state.toggleManualBreak);
  const toggleDiscard = useBatchStore((state) => state.toggleDiscard);
  const rotatePhoto = useBatchStore((state) => state.rotatePhoto);

  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);

  const rows = useMemo(
    () => flattenGroupsForGrid({ photosById, groups, splitMode }),
    [photosById, groups, splitMode],
  );

  const currentIndex =
    zoomedPhotoId === null ? -1 : rows.findIndex((row) => row.photoId === zoomedPhotoId);
  const currentRow = currentIndex >= 0 ? rows[currentIndex] : null;
  const photo = zoomedPhotoId === null ? null : (photosById[zoomedPhotoId] ?? null);

  // On-demand HD preview; revoke immediately when the id changes or on unmount.
  useEffect(() => {
    if (zoomedPhotoId === null) {
      setPreviewUrl(null);
      return;
    }
    const preview = createPreviewObjectUrl(zoomedPhotoId);
    setPreviewUrl(preview?.url ?? null);
    return () => {
      preview?.revoke();
    };
  }, [zoomedPhotoId]);

  useEffect(() => {
    if (zoomedPhotoId !== null) closeButtonRef.current?.focus();
  }, [zoomedPhotoId]);

  useEffect(() => {
    if (zoomedPhotoId === null) return;

    const handleKeyDown = (event: KeyboardEvent): void => {
      const store = useBatchStore.getState();
      if (store.zoomedPhotoId === null) return;
      if (isEditableTarget(event.target)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;

      const activeId = store.zoomedPhotoId;
      const index = rows.findIndex((row) => row.photoId === activeId);

      const navigate = (delta: number): void => {
        if (index < 0) return;
        const next = Math.max(0, Math.min(rows.length - 1, index + delta));
        const nextId = rows[next].photoId;
        store.setZoomedPhotoId(nextId);
        store.setFocusedPhotoId(nextId);
      };

      switch (event.key) {
        case 'Escape':
          event.preventDefault();
          store.setZoomedPhotoId(null);
          return;
        case 'ArrowLeft':
          event.preventDefault();
          navigate(-1);
          return;
        case 'ArrowRight':
          event.preventDefault();
          navigate(1);
          return;
        case 'm':
        case 'M':
        case ' ':
          event.preventDefault();
          store.toggleMarker(activeId);
          return;
        case 'b':
        case 'B':
          event.preventDefault();
          store.toggleManualBreak(activeId);
          return;
        case 'x':
        case 'X':
          event.preventDefault();
          store.toggleDiscard(activeId);
          return;
        case 'r':
        case 'R':
          event.preventDefault();
          store.rotatePhoto(activeId, event.shiftKey ? -90 : 90);
          return;
        case 'z':
        case 'Z':
          event.preventDefault();
          store.setZoomedPhotoId(null);
          return;
        default:
          return;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [rows, zoomedPhotoId]);

  if (zoomedPhotoId === null || photo === null) return null;

  const canGoPrev = currentIndex > 0;
  const canGoNext = currentIndex >= 0 && currentIndex < rows.length - 1;
  const isSideways = photo.rotation % 180 !== 0;

  const navigate = (delta: number): void => {
    if (currentIndex < 0) return;
    const next = Math.max(0, Math.min(rows.length - 1, currentIndex + delta));
    const nextId = rows[next].photoId;
    setZoomedPhotoId(nextId);
    setFocusedPhotoId(nextId);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="presentation"
      onClick={() => setZoomedPhotoId(null)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Photo preview: ${photo.originalName}`}
        className="flex h-full max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-neutral-200 px-4 py-2.5">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-neutral-900">
              {photo.originalName}
            </p>
            <p className="text-[11px] text-neutral-500">
              {currentRow ? `Item #${currentRow.groupIndex + 1}` : 'Photo'}
            </p>
          </div>
          <span
            className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
              photo.role === 'marker'
                ? 'border-amber-300 bg-amber-50 text-amber-900'
                : photo.role === 'discarded'
                  ? 'border-red-300 bg-red-50 text-red-800'
                  : 'border-emerald-300 bg-emerald-50 text-emerald-900'
            }`}
          >
            {ROLE_LABEL[photo.role]}
          </span>

          <button
            ref={closeButtonRef}
            type="button"
            aria-label="Close preview"
            onClick={() => setZoomedPhotoId(null)}
            className="ml-auto rounded-md p-1 text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </header>

        <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-neutral-100 p-4">
          {previewUrl ? (
            <img
              src={previewUrl}
              alt={photo.originalName}
              draggable={false}
              className="block h-auto w-auto max-w-full object-contain"
              style={{
                transform: `rotate(${photo.rotation}deg)`,
                // Swap the fitting box when rotated sideways so the visual
                // bounds still stay inside the viewport.
                maxWidth: isSideways ? 'calc(100dvh - 240px)' : '100%',
                maxHeight: isSideways ? 'calc(100vw - 120px)' : 'calc(100dvh - 240px)',
              }}
            />
          ) : (
            <p className="text-sm font-medium text-neutral-500">Preview unavailable</p>
          )}
        </div>

        <footer className="flex flex-wrap items-center justify-center gap-1.5 border-t border-neutral-200 px-4 py-3">
          <ToolbarButton
            icon={Scissors}
            label="Marker (M)"
            onClick={() => toggleMarker(photo.id)}
            active={photo.role === 'marker'}
          />
          <ToolbarButton
            icon={Split}
            label="Break (B)"
            onClick={() => toggleManualBreak(photo.id)}
          />
          <ToolbarButton
            icon={Ban}
            label="Discard (X)"
            onClick={() => toggleDiscard(photo.id)}
            active={photo.role === 'discarded'}
          />
          <ToolbarButton
            icon={RotateCcw}
            label="Rotate -90° (⇧R)"
            onClick={() => rotatePhoto(photo.id, -90)}
          />
          <ToolbarButton
            icon={RotateCw}
            label="Rotate +90° (R)"
            onClick={() => rotatePhoto(photo.id, 90)}
          />
          <ToolbarButton
            icon={ChevronLeft}
            label="Prev (←)"
            onClick={() => navigate(-1)}
            disabled={!canGoPrev}
          />
          <ToolbarButton
            icon={ChevronRight}
            label="Next (→)"
            onClick={() => navigate(1)}
            disabled={!canGoNext}
          />
          <ToolbarButton
            icon={X}
            label="Close (Esc)"
            onClick={() => setZoomedPhotoId(null)}
          />
        </footer>
      </div>
    </div>
  );
}
