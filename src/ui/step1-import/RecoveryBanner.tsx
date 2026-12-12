import { RotateCcw, Sparkles, Trash } from 'lucide-react';

import { useBatchStore } from '../../store/useBatchStore';

/** Formats a saved-session timestamp as a compact relative age. */
function formatSavedAgo(updatedAtMs: number): string {
  const elapsedMs = Math.max(0, Date.now() - updatedAtMs);
  const minutes = Math.floor(elapsedMs / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

/**
 * Non-blocking recovery strip shown above the Dropzone when IndexedDB still holds
 * an unfinished session and the live batch is empty (spec 02 Step 1 item 2).
 */
export function RecoveryBanner() {
  const pendingRecovery = useBatchStore((state) => state.pendingRecovery);
  const photoCount = useBatchStore((state) => Object.keys(state.photosById).length);
  const isHydratingSession = useBatchStore((state) => state.isHydratingSession);
  const resumeSavedSession = useBatchStore((state) => state.resumeSavedSession);
  const discardSavedSession = useBatchStore((state) => state.discardSavedSession);

  if (!pendingRecovery || photoCount > 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-blue-200 bg-white text-blue-600">
        <RotateCcw className="h-4 w-4" aria-hidden="true" />
      </span>

      <p className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-sm font-semibold text-neutral-900">
        <span>
          Resume previous batch ({pendingRecovery.photoCount} photos,{' '}
          {pendingRecovery.itemCount} items, saved{' '}
          {formatSavedAgo(pendingRecovery.updatedAtMs)})
        </span>
        {pendingRecovery.isSampleBatch && (
          <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
            <Sparkles className="h-3 w-3" aria-hidden="true" />
            Sample Demo Data
          </span>
        )}
      </p>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={isHydratingSession}
          onClick={() => void resumeSavedSession()}
          className="rounded-md bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isHydratingSession ? 'Resuming...' : 'Resume'}
        </button>
        <button
          type="button"
          disabled={isHydratingSession}
          onClick={() => void discardSavedSession()}
          className="inline-flex items-center gap-1.5 rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 transition-colors hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-60"
        >
          <Trash className="h-3.5 w-3.5" aria-hidden="true" />
          Discard &amp; Start Fresh
        </button>
      </div>
    </div>
  );
}
