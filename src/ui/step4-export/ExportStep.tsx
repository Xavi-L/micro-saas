import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, ShieldAlert, ShieldCheck } from 'lucide-react';

import { buildExportPlan } from '../../core/csv';
import { auditBatchIntegrity } from '../../core/integrity';
import type { MaxEdgeOption } from '../../core/types';
import { useBatchStore } from '../../store/useBatchStore';
import {
  downloadTextFile,
  exportBatchToZip,
  ExportAbortError,
  triggerFileDownload,
  type ExportProgressInfo,
  type ZipExportResult,
} from '../../services/zipExporter';
import { CompletionCard } from './CompletionCard';
import { ExportProgress } from './ExportProgress';
import { ExportSettings } from './ExportSettings';
import { IntegrityAuditCard } from './IntegrityAuditCard';

/**
 * Step 4 workspace: pre-export conservation audit, export options, the streaming
 * ZIP export with cancellable progress and the completion benchmark summary
 * (spec 02 §2 Step 4).
 */
export function ExportStep() {
  const photosById = useBatchStore((state) => state.photosById);
  const groups = useBatchStore((state) => state.groups);
  const exportConfig = useBatchStore((state) => state.exportConfig);
  const metrics = useBatchStore((state) => state.metrics);

  const setBatchExportConfig = useBatchStore((state) => state.setBatchExportConfig);
  const removeEmptyGroup = useBatchStore((state) => state.removeEmptyGroup);
  const jumpToGroupInReview = useBatchStore((state) => state.jumpToGroupInReview);
  const recordExportCompleted = useBatchStore((state) => state.recordExportCompleted);
  const setActiveStep = useBatchStore((state) => state.setActiveStep);
  const setToast = useBatchStore((state) => state.setToast);
  const resetBatch = useBatchStore((state) => state.resetBatch);

  const [isExporting, setExporting] = useState(false);
  const [progress, setProgress] = useState<ExportProgressInfo | null>(null);
  const [result, setResult] = useState<ZipExportResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  const report = useMemo(
    () => auditBatchIntegrity({ photosById, groups, exportConfig }),
    [photosById, groups, exportConfig],
  );

  const plan = useMemo(
    () => buildExportPlan({ photosById, groups, exportConfig }),
    [photosById, groups, exportConfig],
  );

  const exportableItemCount = useMemo(
    () => plan.items.filter((item) => item.photos.length > 0).length,
    [plan],
  );

  // Abort any in-flight export cleanly when the step unmounts (e.g. New Batch).
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  // Clear a stale completion card as soon as the output settings or batch state
  // change, so the Export ZIP Pack button reappears without a reload.
  useEffect(() => {
    setResult(null);
  }, [photosById, groups, exportConfig]);

  const handleExport = async (): Promise<void> => {
    if (!report.canExport || isExporting) return;

    setErrorMessage(null);
    setResult(null);
    setProgress({
      processedPhotos: 0,
      totalPhotos: report.exportedActiveCount,
      currentSku: '',
      currentOutputPath: '',
      phase: 'photos',
    });

    const controller = new AbortController();
    abortRef.current = controller;
    setExporting(true);

    try {
      const exportResult = await exportBatchToZip({
        state: { photosById, groups, exportConfig },
        signal: controller.signal,
        onProgress: setProgress,
      });

      triggerFileDownload(exportResult.blob, exportResult.fileName);
      recordExportCompleted(Date.now());
      setResult(exportResult);
    } catch (error) {
      if (error instanceof ExportAbortError) {
        setToast('Export canceled.');
      } else {
        setErrorMessage(
          error instanceof Error
            ? error.message
            : 'The ZIP export failed. Please try again.',
        );
      }
    } finally {
      setExporting(false);
      setProgress(null);
      abortRef.current = null;
    }
  };

  const handleCancel = (): void => {
    abortRef.current?.abort();
  };

  const handleChangeMaxEdge = (maxEdgePx: MaxEdgeOption): void => {
    setBatchExportConfig({ maxEdgePx });
  };

  const handleDownloadManifestCsv = (): void => {
    if (!result) return;
    downloadTextFile(result.manifestCsv, 'manifest.csv');
  };

  const handleDownloadZipAgain = (): void => {
    if (!result) return;
    triggerFileDownload(result.blob, result.fileName);
  };

  return (
    <div className="mx-auto w-full max-w-[1100px] px-4 py-6">
      <header className="mb-4 flex flex-wrap items-start gap-x-3 gap-y-1">
        <div className="min-w-0">
          <h1 className="text-lg font-bold tracking-tight text-neutral-900">
            Verify &amp; Export
          </h1>
          <p className="mt-1 text-sm text-neutral-500">
            Prove the batch is conserved, confirm output options, then build your ZIP pack.
          </p>
        </div>
        <span
          className={`ml-auto inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
            report.canExport
              ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
              : 'border-red-300 bg-red-50 text-red-800'
          }`}
        >
          {report.canExport ? (
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {report.canExport ? 'Ready to Export' : 'Export Blocked'}
        </span>
      </header>

      <div className="space-y-4">
        <IntegrityAuditCard
          report={report}
          groups={groups}
          onJumpToGroup={jumpToGroupInReview}
          onDeleteEmptyGroup={removeEmptyGroup}
        />

        <ExportSettings
          exportConfig={exportConfig}
          groups={groups}
          plan={plan}
          onChangeMaxEdge={handleChangeMaxEdge}
          onBackToReview={() => setActiveStep('review')}
        />

        {errorMessage !== null && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800"
          >
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              <span className="font-semibold">Export failed.</span> {errorMessage}
            </span>
          </div>
        )}

        {!result && (
          <section className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-neutral-900">Export ZIP Pack</h2>
                <p className="mt-0.5 text-xs text-neutral-500">
                  Creates a local ZIP with one folder per SKU plus manifest.csv and
                  photo_mapping.csv. Nothing is uploaded.
                </p>
              </div>
              <button
                type="button"
                disabled={!report.canExport || isExporting}
                onClick={() => void handleExport()}
                className="ml-auto inline-flex items-center gap-2 rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                Export ZIP Pack ({exportableItemCount} SKUs ·{' '}
                {report.exportedActiveCount} Photos)
              </button>
            </div>
            {!report.canExport && (
              <p className="mt-2 text-xs font-medium text-red-700">
                Resolve the {report.blockingIssues.length} blocking issue
                {report.blockingIssues.length === 1 ? '' : 's'} above to enable export.
              </p>
            )}
          </section>
        )}

        {isExporting && progress !== null && (
          <ExportProgress progress={progress} onCancel={handleCancel} />
        )}

        {result !== null && (
          <CompletionCard
            result={result}
            metrics={metrics}
            markerCount={report.excludedMarkerCount}
            discardedCount={report.discardedCount}
            onDownloadZipAgain={handleDownloadZipAgain}
            onDownloadManifestCsv={handleDownloadManifestCsv}
            onBackToReview={() => setActiveStep('review')}
            onStartNewBatch={resetBatch}
          />
        )}
      </div>
    </div>
  );
}
