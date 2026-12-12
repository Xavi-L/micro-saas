import { useVirtualizer } from '@tanstack/react-virtual';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { flattenGroupsForGrid } from '../../core/grouping';
import type { GridDensity } from '../../store/useBatchStore';
import { useBatchStore } from '../../store/useBatchStore';
import { isEditableTarget } from '../layout/useGlobalShortcuts';
import { PhotoCard } from './PhotoCard';

const GRID_GAP = 8;
const GRID_PAD = 12;
const GROUP_BAR_HEIGHT = 4;
const FOOTER_HEIGHT = 22;

interface DensityConfig {
  target: number;
  min: number;
  max: number;
}

const DENSITY_CONFIG: Record<GridDensity, DensityConfig> = {
  S: { target: 135, min: 3, max: 10 },
  M: { target: 185, min: 2, max: 8 },
  L: { target: 255, min: 2, max: 6 },
};

/**
 * Row-virtualized Step 2 thumbnail grid. Rows are sliced from the flattened
 * group sequence, and arrow keys / single-letter shortcuts drive the focused
 * photo without ever touching the global undo bindings (spec 02 §2 Step 2).
 */
export function VirtualThumbnailGrid() {
  const photosById = useBatchStore((state) => state.photosById);
  const groups = useBatchStore((state) => state.groups);
  const splitMode = useBatchStore((state) => state.splitMode);
  const gridDensity = useBatchStore((state) => state.gridDensity);
  const focusedPhotoId = useBatchStore((state) => state.focusedPhotoId);

  const setFocusedPhotoId = useBatchStore((state) => state.setFocusedPhotoId);
  const setZoomedPhotoId = useBatchStore((state) => state.setZoomedPhotoId);
  const toggleDiscard = useBatchStore((state) => state.toggleDiscard);

  const rows = useMemo(
    () => flattenGroupsForGrid({ photosById, groups, splitMode }),
    [photosById, groups, splitMode],
  );

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(0);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;

    const updateWidth = (): void => setContainerWidth(element.clientWidth);
    updateWidth();

    const observer = new ResizeObserver(updateWidth);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const { columns, cardWidth } = useMemo(() => {
    const config = DENSITY_CONFIG[gridDensity];
    // Until the ResizeObserver fires (clientWidth is still 0), assume a sane
    // fallback width so `cardWidth` never flashes at 1px on first paint.
    const available =
      containerWidth > 0 ? Math.max(0, containerWidth - GRID_PAD * 2) : config.target * 4;
    const rawColumns = Math.floor((available + GRID_GAP) / (config.target + GRID_GAP));
    const clampedColumns = Math.min(config.max, Math.max(config.min, rawColumns));
    const width =
      clampedColumns > 0
        ? Math.max(1, (available - GRID_GAP * (clampedColumns - 1)) / clampedColumns)
        : config.target;
    return { columns: clampedColumns, cardWidth: width };
  }, [containerWidth, gridDensity]);

  const rowHeight = cardWidth + GROUP_BAR_HEIGHT + FOOTER_HEIGHT + GRID_GAP;
  const rowCount = Math.ceil(rows.length / columns);

  const rowVirtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: 3,
  });

  // Card width (and therefore row height) changes with the viewport or density.
  useEffect(() => {
    rowVirtualizer.measure();
  }, [rowHeight, columns, rowVirtualizer]);

  const handleFocus = useCallback(
    (id: string) => setFocusedPhotoId(id),
    [setFocusedPhotoId],
  );
  const handleZoom = useCallback(
    (id: string) => setZoomedPhotoId(id),
    [setZoomedPhotoId],
  );
  const handleDiscardCorrupt = useCallback(
    (id: string) => toggleDiscard(id),
    [toggleDiscard],
  );

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      const store = useBatchStore.getState();
      if (
        store.activeStep !== 'split' ||
        store.zoomedPhotoId !== null ||
        store.isShortcutsOpen ||
        isEditableTarget(event.target)
      ) {
        return;
      }
      // Leave Cmd/Ctrl/Alt combinations (undo, redo, browser shortcuts) alone.
      if (event.metaKey || event.ctrlKey || event.altKey) return;

      const focusedId = store.focusedPhotoId;
      if (!focusedId) return;
      const currentIndex = rows.findIndex((row) => row.photoId === focusedId);
      if (currentIndex < 0) return;

      const moveFocus = (nextIndex: number): void => {
        const clamped = Math.max(0, Math.min(rows.length - 1, nextIndex));
        const target = rows[clamped];
        store.setFocusedPhotoId(target.photoId);
        rowVirtualizer.scrollToIndex(Math.floor(clamped / columns), { align: 'auto' });
      };

      switch (event.key) {
        case 'ArrowLeft':
          event.preventDefault();
          moveFocus(currentIndex - 1);
          return;
        case 'ArrowRight':
          event.preventDefault();
          moveFocus(currentIndex + 1);
          return;
        case 'ArrowUp':
          event.preventDefault();
          moveFocus(currentIndex - columns);
          return;
        case 'ArrowDown':
          event.preventDefault();
          moveFocus(currentIndex + columns);
          return;
        case 'm':
        case 'M':
        case ' ':
          event.preventDefault();
          store.toggleMarker(focusedId);
          return;
        case 'b':
        case 'B':
          event.preventDefault();
          store.toggleManualBreak(focusedId);
          return;
        case 'x':
        case 'X':
          event.preventDefault();
          store.toggleDiscard(focusedId);
          return;
        case 'r':
        case 'R':
          event.preventDefault();
          store.rotatePhoto(focusedId, event.shiftKey ? -90 : 90);
          return;
        case 'z':
        case 'Z':
        case 'Enter':
          event.preventDefault();
          store.setZoomedPhotoId(focusedId);
          return;
        default:
          return;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [rows, columns, rowVirtualizer]);

  const virtualRows = rowVirtualizer.getVirtualItems();

  return (
    <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto bg-neutral-100/70">
      {rows.length === 0 ? (
        <div className="flex h-full items-center justify-center p-8 text-sm text-neutral-500">
          No photos to split yet. Import a batch to begin.
        </div>
      ) : (
        <div
          className="relative w-full"
          style={{
            height: rowVirtualizer.getTotalSize() + GRID_PAD * 2,
            paddingTop: GRID_PAD,
            paddingBottom: GRID_PAD,
          }}
        >
          {virtualRows.map((virtualRow) => {
            const start = virtualRow.index * columns;
            const rowPhotos = rows.slice(start, start + columns);

            return (
              <div
                key={virtualRow.key}
                className="absolute left-0 top-0 flex w-full items-start"
                style={{
                  height: virtualRow.size,
                  paddingBottom: GRID_GAP,
                  paddingLeft: GRID_PAD,
                  paddingRight: GRID_PAD,
                  gap: GRID_GAP,
                  transform: `translateY(${virtualRow.start}px)`,
                }}
              >
                {rowPhotos.map((row) => {
                  const photo = photosById[row.photoId];
                  if (!photo) return null;
                  return (
                    <div
                      key={row.photoId}
                      className="h-full shrink-0"
                      style={{ width: cardWidth }}
                    >
                      <PhotoCard
                        row={row}
                        photo={photo}
                        splitMode={splitMode}
                        isFocused={row.photoId === focusedPhotoId}
                        onFocus={handleFocus}
                        onZoom={handleZoom}
                        onDiscardCorrupt={handleDiscardCorrupt}
                      />
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
