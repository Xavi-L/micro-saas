import { Star } from 'lucide-react';
import { memo, useEffect, useState } from 'react';

import type { FlattenedGridPhoto, PhotoAsset, SplitMode } from '../../core/types';
import { thumbnailPool } from '../../services/thumbnailPool';
import { useBatchStore } from '../../store/useBatchStore';

interface PhotoCardProps {
  row: FlattenedGridPhoto;
  photo: PhotoAsset;
  splitMode: SplitMode;
  isFocused: boolean;
  onFocus: (id: string) => void;
  onZoom: (id: string) => void;
  onDiscardCorrupt: (id: string) => void;
}

/** Soft 8-colour cycle so neighbouring groups are distinguishable at a glance. */
const GROUP_BAR_COLORS = [
  '#f87171',
  '#fb923c',
  '#facc15',
  '#4ade80',
  '#22d3ee',
  '#60a5fa',
  '#a78bfa',
  '#f472b6',
] as const;

const BADGE_CLASS =
  'pointer-events-none absolute left-1 top-1 z-20 rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide shadow-sm';

/**
 * One virtualized Step 2 thumbnail. Wrapped in `React.memo` so scrolling a
 * 300+ photo batch only re-renders cards whose own props actually changed.
 */
export const PhotoCard = memo(function PhotoCard({
  row,
  photo,
  splitMode,
  isFocused,
  onFocus,
  onZoom,
  onDiscardCorrupt,
}: PhotoCardProps) {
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
        // Cancellation and pool resets are expected, not decode failures.
        if (/cancel|clear/i.test(message)) return;
        useBatchStore.getState().setPhotoDecodeError(photo.id, message);
      },
    );

    return () => {
      cancelled = true;
      if (!settled) thumbnailPool.cancelPending(photo.id);
    };
  }, [photo.id, photo.decodeError]);

  const isMarker = photo.role === 'marker';
  const isDiscarded = photo.role === 'discarded';
  const isCover = row.activeIndexInGroup === 0;

  const borderClass = isMarker
    ? 'border-2 border-amber-500'
    : isFocused
      ? 'border border-neutral-200'
      : 'border border-neutral-200 hover:border-neutral-300';

  return (
    <div
      role="button"
      tabIndex={-1}
      aria-label={`${photo.originalName}${isMarker ? ' — marker' : isDiscarded ? ' — excluded' : ''}`}
      aria-current={isFocused ? 'true' : undefined}
      onClick={() => onFocus(photo.id)}
      onDoubleClick={() => onZoom(photo.id)}
      className={`relative flex h-full w-full cursor-pointer select-none flex-col overflow-hidden rounded-md bg-white shadow-sm transition-shadow ${borderClass} ${
        isFocused ? 'ring-[3px] ring-blue-600 ring-offset-1' : ''
      }`}
    >
      {/* Group colour bar: 4px, cycling by group index. */}
      <div
        className="h-1 w-full shrink-0"
        style={{ backgroundColor: GROUP_BAR_COLORS[row.groupIndex % GROUP_BAR_COLORS.length] }}
        aria-hidden="true"
      />

      <div className="relative min-h-0 flex-1 overflow-hidden bg-neutral-100">
        {photo.decodeError ? (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 px-2 text-center">
            <span className="text-[11px] font-semibold text-neutral-700">
              Unreadable image
            </span>
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onDiscardCorrupt(photo.id);
              }}
              className="rounded-md border border-red-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-red-700 transition-colors hover:bg-red-50"
            >
              Discard
            </button>
          </div>
        ) : thumbUrl ? (
          <img
            src={thumbUrl}
            alt={photo.originalName}
            draggable={false}
            className={`h-full w-full object-contain ${isDiscarded ? 'opacity-50 grayscale' : ''}`}
            style={{ transform: `rotate(${photo.rotation}deg)` }}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-[11px] text-neutral-400">
            Loading…
          </div>
        )}

        {/* Role / position badge, kept out of the image centre. */}
        {isMarker ? (
          <span className={`${BADGE_CLASS} bg-amber-500/90 text-white`}>
            Marker · Excluded
          </span>
        ) : isDiscarded ? (
          <span className={`${BADGE_CLASS} bg-red-800/90 text-white`}>Excluded</span>
        ) : row.activeIndexInGroup !== null ? (
          <span className="pointer-events-none absolute left-1 top-1 z-20 inline-flex items-center gap-0.5 rounded bg-white/90 px-1.5 py-0.5 text-[10px] font-semibold text-neutral-900 shadow-sm ring-1 ring-black/5">
            {isCover ? (
              <>
                <Star className="h-3 w-3 text-amber-500" aria-hidden="true" />#1 · Cover
              </>
            ) : (
              <>#{row.activeIndexInGroup + 1}</>
            )}
          </span>
        ) : null}

        {/* Marker divider: right edge for marker-ends-item, left edge for starts. */}
        {isMarker && (
          <div
            className={`absolute inset-y-0 z-10 w-1 bg-amber-500 ${
              splitMode === 'marker-ends-item' ? 'right-0' : 'left-0'
            }`}
            aria-hidden="true"
          />
        )}

        {/* Manual break: blue divider plus NEW ITEM pill, never excludes photos. */}
        {row.isManualBreakBefore && (
          <>
            <div className="absolute inset-y-0 left-0 z-10 w-1 bg-blue-600" aria-hidden="true" />
            <span className="pointer-events-none absolute left-2 top-8 z-20 rounded bg-blue-600 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-white shadow">
              New Item
            </span>
          </>
        )}
      </div>

      <div className="flex h-[22px] shrink-0 items-center justify-end overflow-hidden border-t border-neutral-100 px-1.5">
        <span className="min-w-0 truncate text-right text-[10px] text-neutral-500">
          {photo.originalName}
        </span>
      </div>
    </div>
  );
});
