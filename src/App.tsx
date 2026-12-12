import { useEffect } from 'react';

import { thumbnailPool } from './services/thumbnailPool';
import { useBatchStore } from './store/useBatchStore';
import { ShortcutModal } from './ui/layout/ShortcutModal';
import { StatusBar } from './ui/layout/StatusBar';
import { TopBar } from './ui/layout/TopBar';
import { ImportStep } from './ui/step1-import/ImportStep';
import { SplitStep } from './ui/step2-split/SplitStep';
import { ReviewStep } from './ui/step3-review/ReviewStep';

interface PlaceholderCardProps {
  stepLabel: string;
  summary: string | null;
  message: string;
  onBack: () => void;
}

function PlaceholderCard({ stepLabel, summary, message, onBack }: PlaceholderCardProps) {
  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-12">
      <div className="rounded-xl border border-neutral-200 bg-white p-6 shadow-sm">
        <h1 className="text-lg font-bold tracking-tight text-neutral-900">{stepLabel}</h1>
        {summary !== null && (
          <p className="mt-1 text-sm font-medium text-neutral-600">{summary}</p>
        )}
        <p className="mt-3 text-sm text-neutral-700">{message}</p>
        <button
          type="button"
          onClick={onBack}
          className="mt-5 inline-flex items-center gap-1.5 rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-sm font-semibold text-neutral-800 transition-colors hover:bg-neutral-100"
        >
          ← Back to Review SKUs
        </button>
      </div>
    </div>
  );
}

export default function App() {
  const activeStep = useBatchStore((state) => state.activeStep);
  const setActiveStep = useBatchStore((state) => state.setActiveStep);

  useEffect(() => {
    useBatchStore.getState().checkPendingRecovery();

    const handleBeforeUnload = (): void => {
      thumbnailPool.revokeAll();
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, []);

  const isViewportLocked = activeStep === 'split' || activeStep === 'review';

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-neutral-50 text-neutral-900">
      <TopBar />

      <main
        className={
          isViewportLocked
            ? 'flex min-h-0 flex-1 flex-col overflow-hidden'
            : 'min-h-0 flex-1 overflow-y-auto'
        }
      >
        {activeStep === 'import' && <ImportStep />}

        {activeStep === 'split' && <SplitStep />}

        {activeStep === 'review' && <ReviewStep />}

        {activeStep === 'export' && (
          <PlaceholderCard
            stepLabel="Export"
            summary={null}
            message="Step 4 (Integrity Audit & ZIP Export) is scheduled for Milestone M4."
            onBack={() => setActiveStep('review')}
          />
        )}
      </main>

      <StatusBar />
      <ShortcutModal />
    </div>
  );
}
