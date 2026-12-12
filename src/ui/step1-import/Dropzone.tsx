import {
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type InputHTMLAttributes,
} from 'react';
import {
  FolderOpen,
  Image,
  LoaderCircle,
  ScanLine,
  Sparkles,
  Upload,
} from 'lucide-react';

import {
  ingestDataTransfer,
  ingestFiles,
  type IngestProgress,
  type IngestResult,
} from '../../services/fileIngest';
import {
  generateSampleBatch,
  SAMPLE_TOTAL_PHOTOS,
} from '../../services/sampleGenerator';
import { useBatchStore } from '../../store/useBatchStore';

/**
 * File-system input attributes that React's DOM typings do not declare. Spreading a
 * typed object keeps `<input webkitdirectory>` strictly typed without `any`.
 */
const folderInputAttributes = {
  webkitdirectory: '',
  directory: '',
} as InputHTMLAttributes<HTMLInputElement>;

/**
 * Step 1 upload area: drag-and-drop (files or recursive folders), the two explicit
 * photo/folder pickers, and an inline EXIF-scan progress indicator.
 */
export function Dropzone() {
  const importBatch = useBatchStore((state) => state.importBatch);
  const setSkippedFilesNotice = useBatchStore((state) => state.setSkippedFilesNotice);
  const setToast = useBatchStore((state) => state.setToast);

  const photoInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);

  const [isDragOver, setDragOver] = useState(false);
  const [isScanning, setScanning] = useState(false);
  const [progress, setProgress] = useState<IngestProgress | null>(null);
  const [isGeneratingSample, setGeneratingSample] = useState(false);
  const [sampleProgress, setSampleProgress] = useState<{
    generated: number;
    total: number;
  } | null>(null);

  const isBusy = isScanning || isGeneratingSample;

  const handleResult = (result: IngestResult): void => {
    if (result.assets.length > 0) {
      // Stay on Step 1 so the user can review the summary, sort mode and SKU list.
      importBatch(result, { stayOnImport: true });
      return;
    }
    if (result.skippedFiles.length > 0) {
      // Never wipe an existing batch just because the new selection was unsupported.
      setSkippedFilesNotice(result.skippedFiles);
    }
  };

  const runIngest = async (
    initialTotal: number,
    task: () => Promise<IngestResult>,
  ): Promise<void> => {
    setScanning(true);
    setProgress({ scanned: 0, total: initialTotal });
    try {
      const result = await task();
      handleResult(result);
    } catch {
      setToast('Could not read the selected files. Please try again.');
    } finally {
      setScanning(false);
      setProgress(null);
    }
  };

  const handleLoadSample = async (): Promise<void> => {
    if (isBusy) return;
    setGeneratingSample(true);
    setSampleProgress({ generated: 0, total: SAMPLE_TOTAL_PHOTOS });
    try {
      const result = await generateSampleBatch((next) => setSampleProgress(next));
      // Land directly in Step 2 with the amber Sample Demo Data badge visible.
      importBatch(result, { isSampleBatch: true, stayOnImport: false });
    } catch {
      setToast('Could not generate the sample batch. Please try again.');
    } finally {
      setGeneratingSample(false);
      setSampleProgress(null);
    }
  };

  const handleInputChange = (event: ChangeEvent<HTMLInputElement>): void => {
    // Copy the FileList first: resetting the input immediately empties `files`.
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (files.length === 0 || isBusy) return;
    void runIngest(files.length, () => ingestFiles(files, setProgress));
  };

  const handleDragEnter = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    dragDepthRef.current += 1;
    setDragOver(true);
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragOver(false);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    dragDepthRef.current = 0;
    setDragOver(false);
    if (isBusy) return;

    const dataTransfer = event.dataTransfer;
    const droppedFileCount = dataTransfer.files?.length ?? 0;

    setScanning(true);
    setProgress({ scanned: 0, total: droppedFileCount });
    void (async () => {
      try {
        // Called synchronously inside the handler tick so webkitGetAsEntry() works.
        const result = await ingestDataTransfer(dataTransfer, setProgress);
        handleResult(result);
      } catch {
        setToast('Could not read the dropped files. Please try again.');
      } finally {
        setScanning(false);
        setProgress(null);
      }
    })();
  };

  const total = progress?.total ?? 0;
  const scanned = progress?.scanned ?? 0;
  const progressPercent =
    total > 0 ? Math.min(100, Math.round((scanned / total) * 100)) : 0;
  const progressLabel =
    total > 0
      ? `Scanning photos & EXIF headers (${scanned} / ${total})...`
      : 'Scanning photos & EXIF headers...';

  const sampleTotal = sampleProgress?.total ?? SAMPLE_TOTAL_PHOTOS;
  const sampleGenerated = sampleProgress?.generated ?? 0;
  const samplePercent =
    sampleTotal > 0
      ? Math.min(100, Math.round((sampleGenerated / sampleTotal) * 100))
      : 0;

  return (
    <section
      aria-label="Photo import dropzone"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors ${
        isDragOver
          ? 'border-blue-500 bg-blue-50/70'
          : 'border-neutral-300 bg-neutral-50 hover:border-neutral-400'
      }`}
    >
      <input
        ref={photoInputRef}
        type="file"
        multiple
        accept=".jpg,.jpeg,.png,image/jpeg,image/png"
        className="hidden"
        onChange={handleInputChange}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={handleInputChange}
        {...folderInputAttributes}
      />

      {isGeneratingSample ? (
        <div className="mx-auto flex max-w-md flex-col items-center gap-3" aria-live="polite">
          <LoaderCircle className="h-8 w-8 animate-spin text-amber-600" aria-hidden="true" />
          <p className="text-sm font-medium text-neutral-800">
            Generating sample demo batch ({sampleGenerated} / {sampleTotal})...
          </p>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-neutral-200">
            <div
              className="h-full rounded-full bg-amber-500 transition-[width] duration-150"
              style={{ width: `${samplePercent}%` }}
            />
          </div>
          <p className="text-xs text-neutral-500">
            Rendering synthetic photos locally. Nothing is uploaded.
          </p>
        </div>
      ) : isScanning ? (
        <div className="mx-auto flex max-w-md flex-col items-center gap-3" aria-live="polite">
          <LoaderCircle className="h-8 w-8 animate-spin text-blue-600" aria-hidden="true" />
          <p className="text-sm font-medium text-neutral-800">{progressLabel}</p>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-neutral-200">
            <div
              className="h-full rounded-full bg-blue-600 transition-[width] duration-150"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
          <p className="text-xs text-neutral-500">
            Only image headers are read locally. Nothing is uploaded.
          </p>
        </div>
      ) : (
        <>
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-neutral-200 bg-white text-neutral-500">
            <ScanLine className="h-7 w-7" aria-hidden="true" />
          </div>
          <h2 className="mt-4 text-base font-semibold text-neutral-900">
            Drag &amp; drop photos or a folder here
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-neutral-500">
            JPG &amp; PNG only. Dropped folders are scanned recursively, including
            subfolders.
          </p>

          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => photoInputRef.current?.click()}
              className="inline-flex items-center gap-2 rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-700"
            >
              <Image className="h-4 w-4" aria-hidden="true" />
              Select Photos
            </button>
            <button
              type="button"
              onClick={() => folderInputRef.current?.click()}
              className="inline-flex items-center gap-2 rounded-md border border-neutral-300 bg-white px-4 py-2 text-sm font-medium text-neutral-700 transition-colors hover:bg-neutral-100"
            >
              <FolderOpen className="h-4 w-4" aria-hidden="true" />
              Select Folder
            </button>
          </div>

          <div className="mt-3">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleLoadSample()}
              className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 transition-colors hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              Load Sample Batch (20 SKUs · 240 Photos)
            </button>
          </div>

          <p className="mt-4 inline-flex items-center gap-1.5 text-xs text-neutral-400">
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            100% local · EXIF capture time is read on this device
          </p>
        </>
      )}
    </section>
  );
}
