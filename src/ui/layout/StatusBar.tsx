import { useEffect, useState } from 'react';

import type { WorkflowStep } from '../../core/types';
import { useBatchStore } from '../../store/useBatchStore';

const STEP_HINTS: Record<WorkflowStep, string> = {
  import: 'Import · Drag & drop JPG/PNG files or a folder to begin',
  split: 'Split & Mark · M marker · B break · X discard · R rotate · Z zoom · Arrows move focus',
  review:
    'Review SKUs · Enter next SKU · J/K item · C cover · [ ] reorder · R rotate · X discard',
  export: 'Export · Review the integrity audit, then export your ZIP pack',
};

const dismissButtonClass =
  'ml-1 rounded px-1 text-sm leading-none text-current opacity-70 hover:opacity-100';

/** Footer bar: step hint, keyboard help, dismissible notices and privacy badge. */
export function StatusBar() {
  const activeStep = useBatchStore((state) => state.activeStep);
  const toastMessage = useBatchStore((state) => state.toastMessage);
  const clearToast = useBatchStore((state) => state.clearToast);
  const storageWarning = useBatchStore((state) => state.storageWarning);

  // UI-only dismissal, keyed by message so a new warning re-appears.
  const [dismissedWarning, setDismissedWarning] = useState<string | null>(null);

  useEffect(() => {
    if (storageWarning === null) setDismissedWarning(null);
  }, [storageWarning]);

  const showWarning = storageWarning !== null && storageWarning !== dismissedWarning;

  return (
    <footer className="shrink-0 border-t border-neutral-200 bg-neutral-50">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-4 gap-y-1 px-4 py-1.5 text-xs">
        <span className="font-medium text-neutral-700">{STEP_HINTS[activeStep]}</span>

        <div
          className="ml-auto flex flex-wrap items-center gap-2"
          aria-live="polite"
          aria-atomic="false"
        >
          {showWarning && (
            <span
              role="alert"
              className="flex items-center rounded border border-amber-300 bg-amber-100 px-2 py-0.5 font-medium text-amber-900"
            >
              {storageWarning}
              <button
                type="button"
                aria-label="Dismiss storage warning"
                className={dismissButtonClass}
                onClick={() => setDismissedWarning(storageWarning)}
              >
                ×
              </button>
            </span>
          )}

          {toastMessage && (
            <span
              role="status"
              className="flex items-center rounded border border-neutral-300 bg-white px-2 py-0.5 font-medium text-neutral-800"
            >
              {toastMessage}
              <button
                type="button"
                aria-label="Dismiss notification"
                className={dismissButtonClass}
                onClick={clearToast}
              >
                ×
              </button>
            </span>
          )}
        </div>

        <span className="rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-800">
          100% Local
        </span>
      </div>
    </footer>
  );
}
