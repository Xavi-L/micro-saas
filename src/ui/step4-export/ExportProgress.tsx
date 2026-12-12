import { FileArchive, LoaderCircle, X } from 'lucide-react';

import type { ExportProgressInfo } from '../../services/zipExporter';

interface ExportProgressProps {
  progress: ExportProgressInfo;
  onCancel: () => void;
}

/** Describes the current pipeline phase in plain English. */
function describePhase(progress: ExportProgressInfo): string {
  if (progress.phase === 'csv') return 'Writing manifest & photo mapping CSVs...';
  if (progress.phase === 'finalizing') return 'Finalizing ZIP archive...';
  const sku = progress.currentSku === '' ? 'item' : progress.currentSku;
  return `Processing ${sku} (${progress.processedPhotos} / ${progress.totalPhotos} photos)...`;
}

/** Percentage of photos transformed; CSV/finalize phases count as complete. */
function computePercent(progress: ExportProgressInfo): number {
  if (progress.phase !== 'photos') return 100;
  if (progress.totalPhotos <= 0) return 0;
  return Math.max(
    0,
    Math.min(100, Math.round((progress.processedPhotos / progress.totalPhotos) * 100)),
  );
}

/** Step 4 live export progress with a prominent, always-enabled Cancel action. */
export function ExportProgress({ progress, onCancel }: ExportProgressProps) {
  const percent = computePercent(progress);

  return (
    <section className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm" aria-live="polite">
      <div className="flex flex-wrap items-center gap-2">
        <FileArchive className="h-4 w-4 text-neutral-600" aria-hidden="true" />
        <h2 className="text-sm font-semibold text-neutral-900">Building ZIP Pack</h2>
        <span className="ml-auto font-mono text-xs font-semibold tabular-nums text-neutral-700">
          {percent}%
        </span>
      </div>

      <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-neutral-200">
        <div
          className="h-full rounded-full bg-blue-600 transition-[width] duration-150"
          style={{ width: `${percent}%` }}
        />
      </div>

      <p className="mt-2 flex items-center gap-1.5 text-xs font-medium text-neutral-800">
        <LoaderCircle className="h-3.5 w-3.5 animate-spin text-blue-600" aria-hidden="true" />
        {describePhase(progress)}
      </p>

      {progress.currentOutputPath !== '' && (
        <p className="mt-1 truncate font-mono text-[11px] text-neutral-500">
          {progress.currentOutputPath}
        </p>
      )}

      <div className="mt-3 flex justify-end">
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex items-center gap-1.5 rounded-md border border-red-300 bg-white px-4 py-1.5 text-sm font-semibold text-red-700 transition-colors hover:bg-red-50"
        >
          <X className="h-4 w-4" aria-hidden="true" />
          Cancel
        </button>
      </div>
    </section>
  );
}
