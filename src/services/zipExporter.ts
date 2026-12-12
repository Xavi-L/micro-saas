/**
 * Sequential streaming ZIP export pipeline (see docs/goal1-demo/03 section 4.4 and
 * docs/goal1-demo/04 section 5).
 *
 * Photos are processed strictly one at a time (concurrency = 1) so peak pixel
 * memory never exceeds a single decoded image. Each transformed photo is pushed
 * into an `fflate` `Zip` stream through a `ZipPassThrough` entry, which stores the
 * already-compressed JPEG bytes verbatim (`level 0`) and skips pointless Deflate
 * work on them.
 */
import { strToU8, Zip, ZipPassThrough } from 'fflate';
import {
  buildExportPlan,
  generateManifestCsv,
  generatePhotoMappingCsv,
  type ExportPlanState,
} from '../core/csv';
import { auditBatchIntegrity } from '../core/integrity';
import type { ExportPlan } from '../core/types';
import { getPhotoBlob } from './blobRegistry';
import {
  transformPhotoForExport,
  type TransformPhotoInput,
  type TransformPhotoOutput,
} from './imageTransform';

/** Raised when the user cancels an in-flight export. */
export class ExportAbortError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExportAbortError';
  }
}

export interface ExportProgressInfo {
  processedPhotos: number;
  totalPhotos: number;
  currentSku: string;
  currentOutputPath: string;
  phase: 'photos' | 'csv' | 'finalizing';
}

export interface ZipExportOptions {
  state: ExportPlanState;
  getBlob?: (photoId: string) => Blob | undefined;
  transformPhoto?: (input: TransformPhotoInput) => Promise<TransformPhotoOutput>;
  signal?: AbortSignal;
  now?: Date;
  onProgress?: (info: ExportProgressInfo) => void;
}

export interface ZipExportResult {
  blob: Blob;
  fileName: string;
  rootFolder: string;
  totalBytes: number;
  exportedPhotoCount: number;
  itemCount: number;
  manifestCsv: string;
  photoMappingCsv: string;
  plan: ExportPlan;
}

/** Adds one in-memory text file to the ZIP root using STORE (no compression). */
function pushTextEntry(zip: Zip, path: string, content: string): void {
  const entry = new ZipPassThrough(path);
  zip.add(entry);
  entry.push(strToU8(content), true);
}

/** Yields to the event loop so progress UI and the Cancel button stay responsive. */
function yieldToUi(): Promise<void> {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

/**
 * Builds the complete ZIP in memory and returns it with the frozen CSV payloads and
 * plan. The export is refused when the integrity audit reports blocking issues, and
 * can be aborted between photos through `options.signal`.
 */
export async function exportBatchToZip(options: ZipExportOptions): Promise<ZipExportResult> {
  const { state, signal } = options;
  const resolveBlob = options.getBlob ?? getPhotoBlob;
  const transformPhoto = options.transformPhoto ?? transformPhotoForExport;

  const report = auditBatchIntegrity(state);
  if (!report.canExport) {
    const codes = [...new Set(report.blockingIssues.map((issue) => issue.code))];
    throw new Error(`Export blocked by integrity issues: ${codes.join(', ')}.`);
  }

  const plan = buildExportPlan(state, options.now ?? new Date());
  const totalPhotos = plan.items.reduce((sum, item) => sum + item.photos.length, 0);

  if (signal?.aborted) {
    throw new ExportAbortError('Export canceled by user.');
  }

  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let zipError: Error | null = null;
  let resolveDone: () => void = () => {};
  const done = new Promise<void>((resolve) => {
    resolveDone = resolve;
  });

  const zip = new Zip((error, data, final) => {
    if (error) {
      zipError = error;
      resolveDone();
      return;
    }
    // Copy the emitted chunk so later mutations inside fflate cannot corrupt the
    // buffered output, and so `BlobPart` typing stays clean.
    chunks.push(new Uint8Array(data));
    if (final) resolveDone();
  });

  try {
    let processedPhotos = 0;
    let lastSku = '';
    let lastOutputPath = '';

    for (const item of plan.items) {
      for (const photo of item.photos) {
        if (signal?.aborted) {
          chunks.length = 0;
          throw new ExportAbortError('Export canceled by user.');
        }

        const blob = resolveBlob(photo.photoId);
        if (!blob) {
          throw new Error(`Missing source photo data for "${photo.originalName}".`);
        }

        const transformed = await transformPhoto({
          blob,
          rotation: photo.rotation,
          effectivePreset: photo.aspectApplied,
          maxEdgePx: state.exportConfig.maxEdgePx,
          jpegQuality: state.exportConfig.jpegQuality,
          padBackgroundHex: state.exportConfig.padBackgroundHex,
        });

        if (signal?.aborted) {
          chunks.length = 0;
          throw new ExportAbortError('Export canceled by user.');
        }

        const entry = new ZipPassThrough(`${plan.rootFolder}/${photo.outputPath}`);
        zip.add(entry);
        entry.push(transformed.bytes, true);

        processedPhotos += 1;
        lastSku = item.sku;
        lastOutputPath = photo.outputPath;
        options.onProgress?.({
          processedPhotos,
          totalPhotos,
          currentSku: item.sku,
          currentOutputPath: photo.outputPath,
          phase: 'photos',
        });

        // Yield once per photo so the UI can paint progress and react to Cancel.
        await yieldToUi();
      }
    }

    if (signal?.aborted) {
      chunks.length = 0;
      throw new ExportAbortError('Export canceled by user.');
    }

    const manifestCsv = generateManifestCsv(plan);
    const photoMappingCsv = generatePhotoMappingCsv(plan);

    options.onProgress?.({
      processedPhotos,
      totalPhotos,
      currentSku: lastSku,
      currentOutputPath: lastOutputPath,
      phase: 'csv',
    });
    pushTextEntry(zip, `${plan.rootFolder}/manifest.csv`, manifestCsv);
    pushTextEntry(zip, `${plan.rootFolder}/photo_mapping.csv`, photoMappingCsv);

    options.onProgress?.({
      processedPhotos,
      totalPhotos,
      currentSku: lastSku,
      currentOutputPath: lastOutputPath,
      phase: 'finalizing',
    });

    zip.end();
    await done;

    if (zipError) {
      throw zipError;
    }

    const blob = new Blob(chunks, { type: 'application/zip' });
    return {
      blob,
      fileName: `${plan.rootFolder}.zip`,
      rootFolder: plan.rootFolder,
      totalBytes: blob.size,
      exportedPhotoCount: processedPhotos,
      itemCount: plan.items.length,
      manifestCsv,
      photoMappingCsv,
      plan,
    };
  } catch (error) {
    // Release every buffered chunk and stop the stream on any failure or cancel.
    chunks.length = 0;
    try {
      zip.terminate();
    } catch {
      // The stream may already be finished; terminating again is harmless.
    }
    throw error;
  }
}

/** Creates an ObjectURL, triggers a browser download, then revokes the URL. */
export function triggerFileDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Downloads a small text payload (CSV by default) as a file. */
export function downloadTextFile(
  content: string,
  fileName: string,
  mimeType: string = 'text/csv;charset=utf-8',
): void {
  const blob = new Blob([content], { type: mimeType });
  triggerFileDownload(blob, fileName);
}
