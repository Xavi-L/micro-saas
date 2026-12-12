import { useState } from 'react';
import { ArrowDownAZ, Clock, TriangleExclamationPoint } from 'lucide-react';

import type { SortMode } from '../../core/types';
import { useBatchStore } from '../../store/useBatchStore';

interface SortOption {
  mode: SortMode;
  label: string;
  sublabel: string;
  icon: typeof Clock;
}

const SORT_OPTIONS: ReadonlyArray<SortOption> = [
  {
    mode: 'exif-asc',
    label: 'Capture Time (EXIF)',
    sublabel: 'Uses EXIF DateTimeOriginal; falls back to filename',
    icon: Clock,
  },
  {
    mode: 'name-natural-asc',
    label: 'Filename (Natural A→Z)',
    sublabel: 'Natural order (IMG_2 before IMG_10)',
    icon: ArrowDownAZ,
  },
];

/**
 * Sort-mode radio group. Switching after manual Step 2 edits first asks for an
 * inline confirmation because it resets manual split boundaries (spec 02 Step 1.4).
 */
export function SortToggle() {
  const photoCount = useBatchStore((state) => Object.keys(state.photosById).length);
  const sortMode = useBatchStore((state) => state.sortMode);
  const sortFallbackReason = useBatchStore((state) => state.sortFallbackReason);
  const exifCoverageRatio = useBatchStore((state) => state.exifCoverageRatio);
  const hasManualSplitOrOrderChanges = useBatchStore(
    (state) => state.hasManualSplitOrOrderChanges,
  );
  const changeSortMode = useBatchStore((state) => state.changeSortMode);

  const [pendingMode, setPendingMode] = useState<SortMode | null>(null);

  if (photoCount === 0) return null;

  const requestChange = (mode: SortMode): void => {
    if (mode === sortMode) {
      setPendingMode(null);
      return;
    }
    if (hasManualSplitOrOrderChanges) {
      setPendingMode(mode);
      return;
    }
    changeSortMode(mode);
  };

  const confirmSwitch = (): void => {
    if (pendingMode === null) return;
    changeSortMode(pendingMode);
    setPendingMode(null);
  };

  const exifPercent = Math.round(exifCoverageRatio * 100);

  return (
    <section
      aria-labelledby="sort-order-heading"
      className="rounded-lg border border-neutral-200 bg-white p-4"
    >
      <h2 id="sort-order-heading" className="text-sm font-semibold text-neutral-900">
        Sort Order
      </h2>

      <div
        role="radiogroup"
        aria-labelledby="sort-order-heading"
        className="mt-3 grid gap-3 sm:grid-cols-2"
      >
        {SORT_OPTIONS.map((option) => {
          const Icon = option.icon;
          const isSelected = option.mode === sortMode;
          return (
            <button
              key={option.mode}
              type="button"
              role="radio"
              aria-checked={isSelected}
              onClick={() => requestChange(option.mode)}
              className={`flex items-start gap-3 rounded-lg border px-3 py-3 text-left transition-colors ${
                isSelected
                  ? 'border-blue-500 bg-blue-50 ring-1 ring-blue-500'
                  : 'border-neutral-200 bg-white hover:border-neutral-300 hover:bg-neutral-50'
              }`}
            >
              <span
                className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border ${
                  isSelected
                    ? 'border-blue-500 bg-white text-blue-600'
                    : 'border-neutral-200 bg-neutral-100 text-neutral-500'
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-neutral-900">
                  {option.label}
                </span>
                <span className="mt-0.5 block text-xs text-neutral-500">
                  {option.sublabel}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      {sortFallbackReason ? (
        <div className="mt-3 flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2">
          <TriangleExclamationPoint
            className="mt-0.5 h-4 w-4 shrink-0 text-amber-600"
            aria-hidden="true"
          />
          <p className="text-xs font-medium text-amber-900">{sortFallbackReason}</p>
        </div>
      ) : (
        <p className="mt-3 text-xs text-neutral-500">
          EXIF coverage:{' '}
          <span className="font-semibold tabular-nums text-neutral-700">
            {exifPercent}%
          </span>{' '}
          of photos
        </p>
      )}

      {pendingMode !== null && (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2">
          <p className="min-w-0 flex-1 text-xs font-medium text-amber-900">
            Changing sort order resets your manual split boundaries. Confirm switch?
          </p>
          <button
            type="button"
            onClick={confirmSwitch}
            className="rounded-md bg-amber-600 px-2.5 py-1 text-xs font-semibold text-white transition-colors hover:bg-amber-700"
          >
            Switch Sort Order
          </button>
          <button
            type="button"
            onClick={() => setPendingMode(null)}
            className="rounded-md border border-neutral-300 bg-white px-2.5 py-1 text-xs font-medium text-neutral-700 transition-colors hover:bg-neutral-100"
          >
            Cancel
          </button>
        </div>
      )}
    </section>
  );
}
