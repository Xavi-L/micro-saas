import { useEffect, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';

import { selectBatchCounters, useBatchStore } from '../../store/useBatchStore';
import { Stepper } from './Stepper';
import { useGlobalShortcuts } from './useGlobalShortcuts';

const headerButtonClass =
  'rounded-md border border-neutral-200 bg-white px-2.5 py-1 text-xs font-medium text-neutral-700 transition-colors hover:bg-neutral-100 hover:text-neutral-900 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-white';

/** Persistent top bar: brand, privacy badges, stepper, live counters and actions. */
export function TopBar() {
  // Mounts the global keyboard listener once for the whole shell.
  useGlobalShortcuts();

  const counters = useBatchStore(useShallow(selectBatchCounters));
  const undoCount = useBatchStore((state) => state.past.length);
  const redoCount = useBatchStore((state) => state.future.length);
  const isSampleBatch = useBatchStore((state) => state.metrics.isSampleBatch);
  const isShortcutsOpen = useBatchStore((state) => state.isShortcutsOpen);
  const undo = useBatchStore((state) => state.undo);
  const redo = useBatchStore((state) => state.redo);
  const setShortcutsOpen = useBatchStore((state) => state.setShortcutsOpen);
  const resetBatch = useBatchStore((state) => state.resetBatch);

  const [isNewBatchConfirmOpen, setNewBatchConfirmOpen] = useState(false);

  useEffect(() => {
    if (!isNewBatchConfirmOpen) return;
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setNewBatchConfirmOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isNewBatchConfirmOpen]);

  return (
    <header className="sticky top-0 z-30 shrink-0 border-b border-neutral-200 bg-white">
      <div className="border-b border-neutral-200 bg-amber-50 px-3 py-1.5 text-center text-[11px] font-medium text-amber-900 md:hidden">
        Best experienced on desktop/laptop for keyboard batch sorting (100–300 photos).
      </div>

      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-base font-bold tracking-tight text-neutral-900">PackSKU</span>
          <span className="rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
            100% Local · Photos Never Leave Your Device
          </span>
          {isSampleBatch && (
            <span className="rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
              Sample Demo Data
            </span>
          )}
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-2">
          <Stepper />

          {counters.photoCount > 0 && (
            <span className="text-xs font-medium tabular-nums text-neutral-600">
              {counters.photoCount} photos · {counters.itemCount} items ·{' '}
              {counters.markerCount} markers · {counters.discardedCount} discarded
            </span>
          )}

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              className={headerButtonClass}
              disabled={undoCount === 0}
              onClick={undo}
            >
              Undo
            </button>
            <button
              type="button"
              className={headerButtonClass}
              disabled={redoCount === 0}
              onClick={redo}
            >
              Redo
            </button>
            <button
              type="button"
              className={headerButtonClass}
              aria-expanded={isShortcutsOpen}
              onClick={() => setShortcutsOpen(!isShortcutsOpen)}
            >
              Shortcuts (?)
            </button>
            <button
              type="button"
              className="rounded-md border border-red-200 bg-white px-2.5 py-1 text-xs font-medium text-red-700 transition-colors hover:bg-red-50"
              onClick={() => setNewBatchConfirmOpen(true)}
            >
              New Batch
            </button>
          </div>
        </div>
      </div>

      {isNewBatchConfirmOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          role="presentation"
          onClick={() => setNewBatchConfirmOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="new-batch-title"
            aria-describedby="new-batch-description"
            className="w-full max-w-sm rounded-lg border border-neutral-200 bg-white p-5 shadow-xl"
            onClick={(event) => event.stopPropagation()}
          >
            <h2 id="new-batch-title" className="text-base font-semibold text-neutral-900">
              Start a new batch?
            </h2>
            <p id="new-batch-description" className="mt-2 text-sm text-neutral-600">
              This clears the current photos, groups, and saved session. This cannot be undone.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                className={headerButtonClass}
                onClick={() => setNewBatchConfirmOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-neutral-700"
                onClick={() => {
                  setNewBatchConfirmOpen(false);
                  resetBatch();
                }}
              >
                Start New Batch
              </button>
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
