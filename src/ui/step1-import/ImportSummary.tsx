import { useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  CircleCheck,
  TriangleExclamationPoint,
} from 'lucide-react';

import { APP_CONFIG } from '../../core/config';
import type { SkippedFileRecord } from '../../core/types';
import { useBatchStore } from '../../store/useBatchStore';

/** Formats a byte count with one decimal for KB/MB/GB (e.g. `142.6 MB`). */
function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exponent = Math.min(
    units.length - 1,
    Math.floor(Math.log(bytes) / Math.log(1024)),
  );
  const value = bytes / 1024 ** exponent;
  return `${exponent === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[exponent]}`;
}

/** Builds the compact `2 .heic, 1 .ds_store` breakdown shown in the banner. */
function formatSkippedBreakdown(skippedFiles: ReadonlyArray<SkippedFileRecord>): string {
  const counts = new Map<string, number>();
  for (const record of skippedFiles) {
    const label =
      record.reason === 'empty-file'
        ? 'empty'
        : record.reason === 'read-error'
          ? 'unreadable'
          : record.extension || 'unknown type';
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([label, count]) => `${count} ${label}`)
    .join(', ');
}

/** Human-readable reason for the expandable skipped-file details list. */
function describeReason(record: SkippedFileRecord): string {
  if (record.reason === 'empty-file') return 'Empty file';
  if (record.reason === 'read-error') return 'Could not be read';
  return `Unsupported format${record.extension ? ` (${record.extension})` : ''}`;
}

/**
 * Accepted-batch summary, skipped-file notice and large-batch advisory
 * (spec 02 Step 1 item 3).
 */
export function ImportSummary() {
  const photoCount = useBatchStore((state) => Object.keys(state.photosById).length);
  const skippedFiles = useBatchStore((state) => state.skippedFiles);
  const totalImportedBytes = useBatchStore((state) => state.totalImportedBytes);
  const [showDetails, setShowDetails] = useState(false);

  if (photoCount === 0 && skippedFiles.length === 0) return null;

  const isLargeBatch = photoCount > APP_CONFIG.RECOMMENDED_MAX_PHOTOS;

  return (
    <div className="flex flex-col gap-3">
      {photoCount > 0 && (
        <div className="flex items-center gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3">
          <CircleCheck className="h-5 w-5 shrink-0 text-emerald-600" aria-hidden="true" />
          <p className="text-sm font-semibold text-neutral-900">
            {photoCount} supported JPG/PNG photos · {formatBytes(totalImportedBytes)}
          </p>
        </div>
      )}

      {skippedFiles.length > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3">
          <div className="flex items-start gap-3">
            <TriangleExclamationPoint
              className="mt-0.5 h-5 w-5 shrink-0 text-amber-600"
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-amber-900">
                Skipped {skippedFiles.length} unsupported file
                {skippedFiles.length === 1 ? '' : 's'} (
                {formatSkippedBreakdown(skippedFiles)}). Demo supports JPG &amp; PNG.
              </p>
              <button
                type="button"
                aria-expanded={showDetails}
                onClick={() => setShowDetails((value) => !value)}
                className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-amber-800 transition-colors hover:text-amber-950"
              >
                {showDetails ? 'Hide details' : 'Show details'}
                {showDetails ? (
                  <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </button>

              {showDetails && (
                <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto border-t border-amber-200 pt-2">
                  {skippedFiles.map((record, index) => (
                    <li
                      key={`${record.name}-${index}`}
                      className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-amber-900"
                    >
                      <span className="font-mono">{record.name}</span>
                      <span className="text-amber-700">{describeReason(record)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      {isLargeBatch && (
        <div className="flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3">
          <TriangleExclamationPoint
            className="mt-0.5 h-5 w-5 shrink-0 text-amber-600"
            aria-hidden="true"
          />
          <p className="text-sm font-medium text-amber-900">
            Large batch ({photoCount} photos). Recommended ≤{' '}
            {APP_CONFIG.RECOMMENDED_MAX_PHOTOS} photos per batch for optimal performance.
          </p>
        </div>
      )}
    </div>
  );
}
