import type { LucideIcon } from 'lucide-react';
import {
  Ban,
  RotateCw,
  Scissors,
  Split,
  TriangleExclamationPoint,
  ZoomIn,
} from 'lucide-react';
import type { ReactNode } from 'react';

import type { SplitMode } from '../../core/types';
import type { GridDensity } from '../../store/useBatchStore';
import { useBatchStore } from '../../store/useBatchStore';

const SPLIT_MODES: ReadonlyArray<{
  mode: SplitMode;
  label: string;
  hint: string;
}> = [
  { mode: 'marker-ends-item', label: 'Marker Ends Item', hint: '[Photos…] [Marker] |' },
  { mode: 'marker-starts-item', label: 'Marker Starts Item', hint: '| [Marker] [Photos…]' },
];

const DENSITIES: ReadonlyArray<GridDensity> = ['S', 'M', 'L'];

const segmentClass =
  'px-2.5 py-1 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40';

const actionButtonClass =
  'inline-flex items-center gap-1.5 rounded-md border border-neutral-200 bg-white px-2.5 py-1.5 text-xs font-medium text-neutral-700 transition-colors hover:bg-neutral-100 hover:text-neutral-900 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-white';

interface QuickActionProps {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  disabled: boolean;
  active?: boolean;
  activeClass?: string;
}

/** One mouse-friendly action that mirrors a Step 2 keyboard shortcut. */
function QuickAction({
  icon: Icon,
  label,
  onClick,
  disabled,
  active = false,
  activeClass = 'border-blue-500 bg-blue-50 text-blue-800',
}: QuickActionProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      className={`${actionButtonClass} ${active ? activeClass : ''}`}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {label}
    </button>
  );
}

function AdvisoryPill({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-900">
      <TriangleExclamationPoint className="h-3 w-3" aria-hidden="true" />
      {children}
    </span>
  );
}

/**
 * Step 2 top toolbar: split mode, grid density, shortcut-equivalent quick
 * actions and gentle group-boundary advisories (spec 02 §2 Step 2).
 */
export function SplitToolbar() {
  const splitMode = useBatchStore((state) => state.splitMode);
  const gridDensity = useBatchStore((state) => state.gridDensity);
  const focusedPhotoId = useBatchStore((state) => state.focusedPhotoId);
  const focusedRole = useBatchStore((state) =>
    state.focusedPhotoId ? (state.photosById[state.focusedPhotoId]?.role ?? null) : null,
  );
  const groups = useBatchStore((state) => state.groups);
  const photosById = useBatchStore((state) => state.photosById);

  const switchSplitMode = useBatchStore((state) => state.switchSplitMode);
  const setGridDensity = useBatchStore((state) => state.setGridDensity);
  const toggleMarker = useBatchStore((state) => state.toggleMarker);
  const toggleManualBreak = useBatchStore((state) => state.toggleManualBreak);
  const toggleDiscard = useBatchStore((state) => state.toggleDiscard);
  const rotatePhoto = useBatchStore((state) => state.rotatePhoto);
  const setZoomedPhotoId = useBatchStore((state) => state.setZoomedPhotoId);
  const setActiveStep = useBatchStore((state) => state.setActiveStep);

  const itemCount = groups.length;
  const hasFocused = focusedPhotoId !== null;
  const disabled = !hasFocused;

  // Advisories are informational only: photos are never dropped silently.
  let emptyGroupCount = 0;
  let lastGroupActiveCount = 0;
  let hasAnyMarker = false;

  groups.forEach((group, index) => {
    const activeCount = group.photoIds.reduce(
      (count, id) => (photosById[id]?.role === 'active' ? count + 1 : count),
      0,
    );
    if (activeCount === 0) emptyGroupCount += 1;
    if (index === groups.length - 1) lastGroupActiveCount = activeCount;
    if (group.markerPhotoId !== null) hasAnyMarker = true;
  });

  const lastGroup = groups[groups.length - 1];
  const showTrailingWarning =
    splitMode === 'marker-ends-item' &&
    itemCount > 0 &&
    hasAnyMarker &&
    lastGroup !== undefined &&
    lastGroup.markerPhotoId === null &&
    lastGroupActiveCount >= 1;

  return (
    <div className="sticky top-0 z-20 shrink-0 border-b border-neutral-200 bg-white/95 backdrop-blur">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
            Split Mode
          </span>
          <div
            role="radiogroup"
            aria-label="Split mode"
            className="inline-flex overflow-hidden rounded-md border border-neutral-300"
          >
            {SPLIT_MODES.map((option, index) => {
              const isSelected = option.mode === splitMode;
              return (
                <button
                  key={option.mode}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  title={option.hint}
                  onClick={() => switchSplitMode(option.mode)}
                  className={`${segmentClass} ${
                    index > 0 ? 'border-l border-neutral-300' : ''
                  } ${
                    isSelected
                      ? 'bg-neutral-900 text-white'
                      : 'bg-white text-neutral-700 hover:bg-neutral-100'
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
            Grid
          </span>
          <div
            role="group"
            aria-label="Grid density"
            className="inline-flex overflow-hidden rounded-md border border-neutral-300"
          >
            {DENSITIES.map((density, index) => {
              const isSelected = density === gridDensity;
              return (
                <button
                  key={density}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setGridDensity(density)}
                  className={`${segmentClass} w-8 ${index > 0 ? 'border-l border-neutral-300' : ''} ${
                    isSelected
                      ? 'bg-neutral-900 text-white'
                      : 'bg-white text-neutral-700 hover:bg-neutral-100'
                  }`}
                >
                  {density}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <QuickAction
            icon={Scissors}
            label="Mark as Separator (M / Space)"
            onClick={() => focusedPhotoId && toggleMarker(focusedPhotoId)}
            disabled={disabled}
            active={focusedRole === 'marker'}
            activeClass="border-amber-400 bg-amber-50 text-amber-900"
          />
          <QuickAction
            icon={Split}
            label="Split Before Here (B)"
            onClick={() => focusedPhotoId && toggleManualBreak(focusedPhotoId)}
            disabled={disabled}
          />
          <QuickAction
            icon={Ban}
            label="Discard Photo (X)"
            onClick={() => focusedPhotoId && toggleDiscard(focusedPhotoId)}
            disabled={disabled}
            active={focusedRole === 'discarded'}
            activeClass="border-red-300 bg-red-50 text-red-800"
          />
          <QuickAction
            icon={RotateCw}
            label="Rotate +90° (R)"
            onClick={() => focusedPhotoId && rotatePhoto(focusedPhotoId, 90)}
            disabled={disabled}
          />
          <QuickAction
            icon={ZoomIn}
            label="Zoom (Z)"
            onClick={() => focusedPhotoId && setZoomedPhotoId(focusedPhotoId)}
            disabled={disabled}
          />
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          {showTrailingWarning && (
            <AdvisoryPill>1 trailing group without marker — verify in Review</AdvisoryPill>
          )}
          {emptyGroupCount > 0 && (
            <AdvisoryPill>
              {emptyGroupCount} empty group{emptyGroupCount === 1 ? '' : 's'} — verify in
              Review
            </AdvisoryPill>
          )}

          <button
            type="button"
            disabled={itemCount === 0}
            onClick={() => setActiveStep('review')}
            className="inline-flex items-center gap-1.5 rounded-md bg-neutral-900 px-3.5 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Review {itemCount} Items →
          </button>
        </div>
      </div>
    </div>
  );
}
