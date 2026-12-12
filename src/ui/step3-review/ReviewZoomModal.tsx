import { RotateCcw, RotateCw, X } from 'lucide-react';
import { useEffect, useState } from 'react';

import { createPreviewObjectUrl } from '../../services/thumbnailPool';
import { useBatchStore } from '../../store/useBatchStore';

export interface ReviewZoomTarget {
  photoId: string;
  mode: 'item' | 'marker';
}

interface ReviewZoomModalProps {
  target: ReviewZoomTarget | null;
  onClose: () => void;
}

/** Wraps any rotation delta into `0..270` for the marker view-only rotation. */
function normalizeViewRotation(value: number): number {
  return ((value % 360) + 360) % 360;
}

/**
 * Step 3 full-screen HD preview for the selected item photo (`Z`) or the pinned
 * marker reference (`V`). The temporary HD ObjectURL is created on demand and
 * revoked immediately when the target changes or the modal closes (03 §4.3).
 */
export function ReviewZoomModal({ target, onClose }: ReviewZoomModalProps) {
  const photosById = useBatchStore((state) => state.photosById);
  const rotatePhoto = useBatchStore((state) => state.rotatePhoto);

  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [viewRotation, setViewRotation] = useState(0);

  // On-demand HD preview; revoke as soon as the target changes or on unmount.
  useEffect(() => {
    setViewRotation(0);
    if (!target) {
      setPreviewUrl(null);
      return;
    }
    const preview = createPreviewObjectUrl(target.photoId);
    setPreviewUrl(preview?.url ?? null);
    return () => {
      preview?.revoke();
    };
  }, [target?.photoId, target?.mode]);

  useEffect(() => {
    if (!target) return;
    const handleKeyDown = (event: KeyboardEvent): void => {
      const key = event.key;
      const isZoomToggle = key === 'z' || key === 'Z' || key === 'v' || key === 'V';
      // Never treat Cmd/Ctrl/Alt+Z (Undo) or other modified keys as a close toggle.
      const hasModifier = event.metaKey || event.ctrlKey || event.altKey;
      if (key === 'Escape' || (isZoomToggle && !hasModifier)) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [target, onClose]);

  if (!target) return null;

  const photo = photosById[target.photoId] ?? null;
  if (!photo) return null;

  const isMarker = target.mode === 'marker';
  const rotation = isMarker ? viewRotation : photo.rotation;
  const isSideways = rotation % 180 !== 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="presentation"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Zoom preview: ${photo.originalName}`}
        className="flex h-full max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-neutral-200 px-4 py-2.5">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-neutral-900">
              {photo.originalName}
            </p>
            <p className="text-[11px] text-neutral-500">
              {isMarker ? 'Marker Reference' : 'Item Photo'}
            </p>
          </div>

          <div className="ml-auto flex items-center gap-1.5">
            {isMarker ? (
              <>
                <button
                  type="button"
                  title="Rotate View -90°"
                  aria-label="Rotate View -90°"
                  onClick={() =>
                    setViewRotation((current) => normalizeViewRotation(current - 90))
                  }
                  className="inline-flex items-center gap-1 rounded-md border border-neutral-300 bg-white px-2 py-1 text-[11px] font-medium text-neutral-700 transition-colors hover:bg-neutral-100"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  -90°
                </button>
                <button
                  type="button"
                  title="Rotate View +90°"
                  aria-label="Rotate View +90°"
                  onClick={() =>
                    setViewRotation((current) => normalizeViewRotation(current + 90))
                  }
                  className="inline-flex items-center gap-1 rounded-md border border-neutral-300 bg-white px-2 py-1 text-[11px] font-medium text-neutral-700 transition-colors hover:bg-neutral-100"
                >
                  <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                  +90°
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  title="Rotate -90°"
                  aria-label="Rotate -90°"
                  onClick={() => rotatePhoto(photo.id, -90)}
                  className="inline-flex items-center gap-1 rounded-md border border-neutral-300 bg-white px-2 py-1 text-[11px] font-medium text-neutral-700 transition-colors hover:bg-neutral-100"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  -90°
                </button>
                <button
                  type="button"
                  title="Rotate +90°"
                  aria-label="Rotate +90°"
                  onClick={() => rotatePhoto(photo.id, 90)}
                  className="inline-flex items-center gap-1 rounded-md border border-neutral-300 bg-white px-2 py-1 text-[11px] font-medium text-neutral-700 transition-colors hover:bg-neutral-100"
                >
                  <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                  +90°
                </button>
              </>
            )}

            <button
              type="button"
              aria-label="Close preview"
              onClick={onClose}
              className="rounded-md p-1 text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </header>

        <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-neutral-100 p-4">
          {previewUrl ? (
            <img
              src={previewUrl}
              alt={photo.originalName}
              draggable={false}
              className="block h-auto w-auto max-w-full select-none object-contain"
              style={{
                transform: `rotate(${rotation}deg)`,
                maxWidth: isSideways ? 'calc(100dvh - 240px)' : '100%',
                maxHeight: isSideways ? 'calc(100vw - 120px)' : 'calc(100dvh - 240px)',
              }}
            />
          ) : (
            <p className="text-sm font-medium text-neutral-500">Preview unavailable</p>
          )}
        </div>
      </div>
    </div>
  );
}
