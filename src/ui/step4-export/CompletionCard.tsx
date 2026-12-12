import { useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  FileArchive,
  FileText,
  Plus,
  TriangleAlert,
} from 'lucide-react';

import type { SessionMetrics } from '../../core/types';
import type { ZipExportResult } from '../../services/zipExporter';

interface CompletionCardProps {
  result: ZipExportResult;
  metrics: SessionMetrics;
  markerCount: number;
  discardedCount: number;
  onDownloadZipAgain: () => void;
  onDownloadManifestCsv: () => void;
  onBackToReview: () => void;
  onStartNewBatch: () => void;
}

interface SessionTiming {
  totalSeconds: number | null;
  durationLabel: string;
  secondsPerItem: number | null;
}

const secondaryButtonClass =
  'inline-flex items-center gap-1.5 rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-800 transition-colors hover:bg-neutral-100';

/** Formats bytes as KB/MB (with a B fallback for tiny archives). */
function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/** Derives wall-clock timing exclusively from the real session timestamps. */
function computeTiming(
  metrics: SessionMetrics,
  itemCount: number,
): SessionTiming {
  const { batchStartedAtMs, lastExportedAtMs } = metrics;
  if (batchStartedAtMs === null || lastExportedAtMs === null) {
    return { totalSeconds: null, durationLabel: 'Unavailable', secondsPerItem: null };
  }

  const totalSeconds = Math.max(
    0,
    Math.round((lastExportedAtMs - batchStartedAtMs) / 1000),
  );
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const durationLabel = `${String(minutes).padStart(2, '0')}m ${String(seconds).padStart(2, '0')}s`;
  const secondsPerItem = itemCount > 0 ? totalSeconds / itemCount : null;

  return { totalSeconds, durationLabel, secondsPerItem };
}

/** Writes text to the clipboard, falling back to a hidden textarea selection. */
async function copyTextToClipboard(text: string): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  document.execCommand('copy');
  document.body.removeChild(textarea);
}

/**
 * Step 4 success card with the objective workflow benchmark summary
 * (spec 02 §2 Step 4.4).
 */
export function CompletionCard({
  result,
  metrics,
  markerCount,
  discardedCount,
  onDownloadZipAgain,
  onDownloadManifestCsv,
  onBackToReview,
  onStartNewBatch,
}: CompletionCardProps) {
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [isConfirmingNewBatch, setConfirmingNewBatch] = useState(false);

  const timing = computeTiming(metrics, result.itemCount);
  const timingLine =
    timing.secondsPerItem !== null
      ? `Active Session Time: ${timing.durationLabel} (${timing.secondsPerItem.toFixed(1)}s / item)`
      : `Active Session Time: ${timing.durationLabel}`;

  const benchmarkLine = `Items: ${result.itemCount} · Exported Photos: ${result.exportedPhotoCount} · Markers Excluded: ${markerCount} · Discarded: ${discardedCount}`;

  const buildSummaryText = (): string => {
    const lines: string[] = ['PackSKU Export Summary'];
    if (metrics.isSampleBatch) {
      lines.push('[Sample Demo Data — not a real user benchmark]');
    }
    lines.push(
      `File: ${result.fileName} (${formatFileSize(result.totalBytes)})`,
      benchmarkLine,
      timingLine,
    );
    return lines.join('\n');
  };

  const handleCopySummary = async (): Promise<void> => {
    try {
      await copyTextToClipboard(buildSummaryText());
      setCopyFailed(false);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
      setCopyFailed(true);
      window.setTimeout(() => setCopyFailed(false), 1800);
    }
  };

  return (
    <section className="rounded-xl border border-emerald-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-emerald-300 bg-emerald-50 text-emerald-700">
          <FileArchive className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-neutral-900">ZIP Export Complete</h2>
          <p className="mt-0.5 break-all font-mono text-xs text-neutral-700">
            {result.fileName}
          </p>
          <p className="mt-0.5 text-xs text-neutral-500">
            {formatFileSize(result.totalBytes)} · {result.itemCount} SKUs ·{' '}
            {result.exportedPhotoCount} photos
          </p>
        </div>
      </div>

      {/* Workflow benchmark summary */}
      <div className="mt-3 rounded-lg border border-neutral-200 bg-neutral-50 p-3">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
          Workflow Benchmark Summary
        </p>

        {metrics.isSampleBatch && (
          <div className="mt-2 flex items-center gap-1.5 rounded-md border border-amber-300 bg-amber-100 px-3 py-2 text-xs font-bold text-amber-900">
            <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
            Sample Demo Data — not a real user benchmark
          </div>
        )}

        <div className="mt-2 space-y-1 font-mono text-[11px] tabular-nums text-neutral-700">
          <p>{benchmarkLine}</p>
          <p>{timingLine}</p>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void handleCopySummary()}
          className={secondaryButtonClass}
        >
          {copied ? (
            <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
          ) : (
            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {copied ? 'Copied ✓' : copyFailed ? 'Copy failed' : 'Copy Summary'}
        </button>
        <button type="button" onClick={onDownloadManifestCsv} className={secondaryButtonClass}>
          <FileText className="h-3.5 w-3.5" aria-hidden="true" />
          Download manifest.csv Separately
        </button>
        <button
          type="button"
          onClick={onDownloadZipAgain}
          className="inline-flex items-center gap-1.5 rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-neutral-800"
        >
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
          Download ZIP Again
        </button>
        <button type="button" onClick={onBackToReview} className={secondaryButtonClass}>
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to Review
        </button>
        <button
          type="button"
          onClick={() => setConfirmingNewBatch(true)}
          className="inline-flex items-center gap-1.5 rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-800 transition-colors hover:bg-neutral-100"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Start New Batch
        </button>
      </div>

      {isConfirmingNewBatch && (
        <div className="mt-3 rounded-lg border border-red-300 bg-red-50 p-3">
          <p className="text-xs font-semibold text-red-800">
            Start a new batch? This clears the current photos, groups and saved session. This
            cannot be undone.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onStartNewBatch}
              className="inline-flex items-center rounded-md bg-red-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-red-700"
            >
              Confirm Start New Batch
            </button>
            <button
              type="button"
              onClick={() => setConfirmingNewBatch(false)}
              className={secondaryButtonClass}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
