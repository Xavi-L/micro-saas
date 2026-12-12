import { useEffect } from 'react';

import { thumbnailPool } from './services/thumbnailPool';
import { useBatchStore } from './store/useBatchStore';
import { ShortcutModal } from './ui/layout/ShortcutModal';
import { StatusBar } from './ui/layout/StatusBar';
import { TopBar } from './ui/layout/TopBar';
import { ExportStep } from './ui/step4-export/ExportStep';
import { ImportStep } from './ui/step1-import/ImportStep';
import { SplitStep } from './ui/step2-split/SplitStep';
import { ReviewStep } from './ui/step3-review/ReviewStep';

export default function App() {
  const activeStep = useBatchStore((state) => state.activeStep);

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

        {activeStep === 'export' && <ExportStep />}
      </main>

      <StatusBar />
      <ShortcutModal />
    </div>
  );
}
