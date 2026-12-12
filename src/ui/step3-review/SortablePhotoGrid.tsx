import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  rectSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { LucideIcon } from 'lucide-react';
import { ChevronLeft, ChevronRight, RotateCcw, RotateCw, Star, X } from 'lucide-react';
import { useEffect, useState } from 'react';

import type { ItemGroup, PhotoAsset } from '../../core/types';
import { thumbnailPool } from '../../services/thumbnailPool';
import { useBatchStore } from '../../store/useBatchStore';

interface SortablePhotoGridProps {
  group: ItemGroup;
  photosById: Record<string, PhotoAsset>;
  selectedPhotoId: string | null;
  onSelectPhoto: (photoId: string) => void;
  onZoomPhoto: (photoId: string) => void;
  onReorder: (fromIndex: number, toIndex: number) => void;
}

interface ActionButtonProps {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  disabled?: boolean;
}

/** Compact action pill that never lets its click bubble up to the drag surface. */
function ActionButton({ icon: Icon, label, onClick, disabled = false }: ActionButtonProps) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      onDoubleClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
      className="inline-flex h-6 w-6 items-center justify-center rounded border border-neutral-300 bg-white text-neutral-700 transition-colors hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-40"
    >
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
    </button>
  );
}

interface SortablePhotoTileProps {
  group: ItemGroup;
  photo: PhotoAsset;
  index: number;
  total: number;
  isSelected: boolean;
  isCover: boolean;
  activeSequence: number | null;
  onSelectPhoto: (photoId: string) => void;
  onZoomPhoto: (photoId: string) => void;
  onReorder: (fromIndex: number, toIndex: number) => void;
}

/** One draggable ordered photo tile with badge, lazy thumbnail and action strip. */
function SortablePhotoTile({
  group,
  photo,
  index,
  total,
  isSelected,
  isCover,
  activeSequence,
  onSelectPhoto,
  onZoomPhoto,
  onReorder,
}: SortablePhotoTileProps) {
  const setCoverPhoto = useBatchStore((state) => state.setCoverPhoto);
  const rotatePhoto = useBatchStore((state) => state.rotatePhoto);
  const toggleDiscard = useBatchStore((state) => state.toggleDiscard);

  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: photo.id });

  const [thumbUrl, setThumbUrl] = useState<string | null>(
    () => thumbnailPool.getCached(photo.id)?.url ?? null,
  );

  useEffect(() => {
    let cancelled = false;
    const cached = thumbnailPool.getCached(photo.id);
    if (cached) {
      setThumbUrl(cached.url);
      return;
    }
    if (photo.decodeError) {
      setThumbUrl(null);
      return;
    }

    setThumbUrl(null);
    let settled = false;

    void thumbnailPool.requestThumbnail(photo.id, 'high').then(
      (entry) => {
        settled = true;
        if (cancelled) return;
        setThumbUrl(entry.url);
        const store = useBatchStore.getState();
        const current = store.photosById[photo.id];
        if (current && current.naturalWidth === null) {
          store.updatePhotoDimensions(photo.id, entry.naturalWidth, entry.naturalHeight);
        }
      },
      (caught: unknown) => {
        settled = true;
        if (cancelled) return;
        const message = caught instanceof Error ? caught.message : String(caught);
        if (/cancel|clear/i.test(message)) return;
        useBatchStore.getState().setPhotoDecodeError(photo.id, message);
      },
    );

    return () => {
      cancelled = true;
      if (!settled) thumbnailPool.cancelPending(photo.id);
    };
  }, [photo.id, photo.decodeError]);

  const isDiscarded = photo.role === 'discarded';
  const sequenceLabel =
    activeSequence !== null ? String(activeSequence).padStart(2, '0') : null;

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      {...attributes}
      {...listeners}
      onClick={() => onSelectPhoto(photo.id)}
      onDoubleClick={() => onZoomPhoto(photo.id)}
      aria-label={photo.originalName}
      className={`group relative flex h-40 touch-none flex-col overflow-hidden rounded-md border bg-white shadow-sm transition-shadow ${
        isSelected
          ? 'border-blue-500 ring-2 ring-blue-500 ring-offset-1'
          : 'border-neutral-200 hover:border-neutral-300'
      } ${isDragging ? 'z-30 opacity-70 shadow-lg' : ''}`}
    >
      <div className="relative min-h-0 flex-1 overflow-hidden bg-neutral-100">
        {photo.decodeError ? (
          <div className="flex h-full w-full items-center justify-center px-2 text-center text-[11px] font-semibold text-neutral-500">
            Unreadable image
          </div>
        ) : thumbUrl ? (
          <img
            src={thumbUrl}
            alt={photo.originalName}
            draggable={false}
            className={`h-full w-full select-none object-contain ${
              isDiscarded ? 'opacity-50 grayscale' : ''
            }`}
            style={{ transform: `rotate(${photo.rotation}deg)` }}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-[11px] text-neutral-400">
            Loading…
          </div>
        )}

        {isDiscarded ? (
          <span className="pointer-events-none absolute left-1 top-1 z-20 rounded bg-red-900/90 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-white shadow-sm">
            Excluded
          </span>
        ) : sequenceLabel !== null ? (
          <span className="pointer-events-none absolute left-1 top-1 z-20 inline-flex items-center gap-0.5 rounded bg-white/90 px-1.5 py-0.5 text-[10px] font-semibold text-neutral-900 shadow-sm ring-1 ring-black/5">
            {sequenceLabel}
            {isCover && (
              <>
                <Star className="h-3 w-3 text-amber-500" aria-hidden="true" />
                Cover
              </>
            )}
          </span>
        ) : null}

        <div
          onPointerDown={(event) => event.stopPropagation()}
          className={`absolute inset-x-0 bottom-0 z-20 flex items-center justify-center gap-0.5 bg-white/90 px-1 py-0.5 backdrop-blur-sm transition-opacity ${
            isSelected
              ? 'opacity-100'
              : 'pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100'
          }`}
        >
          <ActionButton
            icon={Star}
            label="Set as Cover (C)"
            disabled={isCover || isDiscarded}
            onClick={() => setCoverPhoto(group.id, photo.id)}
          />
          <ActionButton
            icon={RotateCw}
            label="Rotate +90° (R)"
            onClick={() => rotatePhoto(photo.id, 90)}
          />
          {isDiscarded ? (
            <ActionButton
              icon={RotateCcw}
              label="Restore (X)"
              onClick={() => toggleDiscard(photo.id)}
            />
          ) : (
            <ActionButton
              icon={X}
              label="Discard (X)"
              onClick={() => toggleDiscard(photo.id)}
            />
          )}
          <ActionButton
            icon={ChevronLeft}
            label="Move left ([)"
            disabled={index <= 0}
            onClick={() => onReorder(index, index - 1)}
          />
          <ActionButton
            icon={ChevronRight}
            label="Move right (])"
            disabled={index >= total - 1}
            onClick={() => onReorder(index, index + 1)}
          />
        </div>
      </div>

      <div className="flex h-[26px] shrink-0 items-center overflow-hidden border-t border-neutral-100 px-1.5">
        <span className="min-w-0 truncate text-[10px] text-neutral-500" title={photo.originalName}>
          {photo.originalName}
        </span>
      </div>
    </div>
  );
}

/**
 * Step 3 ordered photo grid: drag-and-drop reordering plus per-photo cover,
 * rotate, discard/restore and step-adjacent move actions (spec 02 §2 Step 3).
 */
export function SortablePhotoGrid({
  group,
  photosById,
  selectedPhotoId,
  onSelectPhoto,
  onZoomPhoto,
  onReorder,
}: SortablePhotoGridProps) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const activeIds = group.photoIds.filter(
    (id) => photosById[id]?.role === 'active',
  );
  const coverId = group.coverPhotoId ?? activeIds[0] ?? null;
  const total = group.photoIds.length;

  const handleDragEnd = (event: DragEndEvent): void => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = group.photoIds.indexOf(String(active.id));
    const newIndex = group.photoIds.indexOf(String(over.id));
    if (oldIndex < 0 || newIndex < 0 || oldIndex === newIndex) return;
    onReorder(oldIndex, newIndex);
  };

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
      <SortableContext items={group.photoIds} strategy={rectSortingStrategy}>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3">
          {group.photoIds.map((photoId, index) => {
            const photo = photosById[photoId];
            if (!photo) return null;
            const activeIndex = activeIds.indexOf(photoId);
            const isCover = photo.role === 'active' && photoId === coverId;
            return (
              <SortablePhotoTile
                key={photoId}
                group={group}
                photo={photo}
                index={index}
                total={total}
                isSelected={photoId === selectedPhotoId}
                isCover={isCover}
                activeSequence={activeIndex >= 0 ? activeIndex + 1 : null}
                onSelectPhoto={onSelectPhoto}
                onZoomPhoto={onZoomPhoto}
                onReorder={onReorder}
              />
            );
          })}
        </div>
      </SortableContext>
    </DndContext>
  );
}
