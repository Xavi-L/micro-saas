import { useEffect } from 'react';

import { useBatchStore } from '../../store/useBatchStore';
import { Dropzone } from './Dropzone';
import { ImportSummary } from './ImportSummary';
import { RecoveryBanner } from './RecoveryBanner';
import { SkuListPanel } from './SkuListPanel';
import { SortToggle } from './SortToggle';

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
