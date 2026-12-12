import { useEffect } from 'react';

import { useBatchStore } from '../../store/useBatchStore';
import { Dropzone } from './Dropzone';
import { ImportSummary } from './ImportSummary';
import { RecoveryBanner } from './RecoveryBanner';
import { SkuListPanel } from './SkuListPanel';
import { SortToggle } from './SortToggle';

const GUIDE_STEPS = [
  {
    title: 'Import',
    description: 'Drop a camera/Drive folder or try the 240-photo sample',
  },
  {
    title: 'Split & Mark',
    description: 'Press M on each mailer-bag marker photo',
  },
  {
    title: 'Review SKUs',
    description: 'Type SKUs while viewing each marker; pick Cover & 3:4 pad',
  },
  {
    title: 'Export ZIP',
    description: 'Zero-error SKU folders + manifest & mapping CSVs',
  },
] as const;

/**
 * Step 1 workspace: import JPG/PNG photos, validate the selection, pick a sort
 * order and optionally preload the SKU list before moving to Split & Mark
 * (spec 02 §2 Step 1).
 */
export function ImportStep() {
  const photoCount = useBatchStore((state) => Object.keys(state.photosById).length);
  const setActiveStep = useBatchStore((state) => state.setActiveStep);
  const checkPendingRecovery = useBatchStore((state) => state.checkPendingRecovery);

  useEffect(() => {
    checkPendingRecovery();
  }, [checkPendingRecovery]);

  const canContinue = photoCount > 0;

  return (
    <div className="mx-auto w-full max-w-[1400px] px-4 py-6 pb-16">
      <div className="mb-6 empty:hidden">
        <RecoveryBanner />
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <section className="flex min-w-0 flex-col gap-5">
          <header>
            <h1 className="text-lg font-bold tracking-tight text-neutral-900">
              Import &amp; Sort
            </h1>
            <p className="mt-1 text-sm text-neutral-500">
              Add your photos, confirm the capture order, and optionally preload a SKU
              list.
            </p>
          </header>

          <Dropzone />

          {photoCount === 0 && (
            <section
              aria-label="Quick start guide"
              className="rounded-xl border border-neutral-200 bg-white p-4"
            >
              <p className="mb-3 text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
                How it works
              </p>
              <ol className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {GUIDE_STEPS.map((step, index) => (
                  <li key={step.title} className="flex min-w-0 gap-2.5">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-neutral-900 text-[11px] font-bold text-white">
                      {index + 1}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-neutral-900">
                        {step.title}
                      </p>
                      <p className="mt-0.5 text-xs leading-snug text-neutral-500">
                        {step.description}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            </section>
          )}

          <ImportSummary />
          <SortToggle />

          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-neutral-200 pt-4">
            <p className="mr-auto text-xs text-neutral-500">
              {canContinue
                ? 'Ready to split and mark your items.'
                : 'Import at least one supported JPG or PNG photo to continue.'}
            </p>
            <button
              type="button"
              disabled={!canContinue}
              onClick={() => setActiveStep('split')}
              className="inline-flex items-center gap-2 rounded-md bg-neutral-900 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Continue to Split &amp; Mark →
            </button>
          </div>
        </section>

        <div className="min-w-0">
          <SkuListPanel />
        </div>
      </div>
    </div>
  );
}
