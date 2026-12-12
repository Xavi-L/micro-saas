/**
 * Local file / recursive folder ingestion and lightweight EXIF header extraction
 * (see docs/goal1-demo/03 section 4.1 and 4.2).
 *
 * Only file headers are parsed with `exifr` (never a full decode), so scanning a
 * 300-photo batch stays cheap. All browser-specific helpers are wrapped so that a
 * malformed image or unsupported PNG header can never reject the whole import.
 */
import { parse as parseExif } from 'exifr';
import { classifyImportFile, determineDefaultSortMode, sortPhotos } from '../core/sorting';
import type { DefaultSortDecision, PhotoAsset, SkippedFileRecord } from '../core/types';

export interface IngestResult {
  assets: PhotoAsset[];
  blobs: Map<string, File>;
  skippedFiles: SkippedFileRecord[];
  sortDecision: DefaultSortDecision;
  totalSizeBytes: number;
}

export interface IngestProgress {
  scanned: number;
  total: number;
}

interface IngestCandidate {
  file: File;
  relativePath: string;
}

interface AcceptedCandidate {
  asset: PhotoAsset;
  file: File;
}

interface TraversalOutput {
  candidates: IngestCandidate[];
  skipped: SkippedFileRecord[];
}

interface ExtractedExif {
  exifCapturedAtMs: number | null;
  exifOrientation: number;
}

/** Maximum number of simultaneous EXIF header reads. */
const EXIF_CONCURRENCY = 12;
const DEFAULT_ORIENTATION = 1;

let idSequence = 0;

/** Generates a stable unique id, falling back gracefully when `randomUUID` is absent. */
function createPhotoId(): string {
  const cryptoObject = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (cryptoObject && typeof cryptoObject.randomUUID === 'function') {
    try {
      return cryptoObject.randomUUID();
    } catch {
      // Fall through to the deterministic fallback below.
    }
  }
  idSequence += 1;
  const random = Math.random().toString(36).slice(2, 10);
  return `photo-${Date.now().toString(36)}-${idSequence.toString(36)}-${random}`;
}

/** Normalizes a path to forward slashes and removes any leading separators. */
function normalizeRelativePath(path: string): string {
  let normalized = path.replace(/\\/g, '/');
  while (normalized.startsWith('/')) {
    normalized = normalized.slice(1);
  }
  return normalized;
}

/** Joins two relative path segments with a single `/`. */
function joinPath(parent: string, child: string): string {
  return parent ? `${parent}/${child}` : child;
}

/** Lower-case extension including the dot, or `''` when there is none. */
function extensionOf(fileName: string): string {
  const slash = Math.max(fileName.lastIndexOf('/'), fileName.lastIndexOf('\\'));
  const base = slash >= 0 ? fileName.slice(slash + 1) : fileName;
  const dot = base.lastIndexOf('.');
  if (dot < 0) return '';
  if (dot === 0) return base.toLowerCase();
  return base.slice(dot).toLowerCase();
}

/** Wraps `FileSystemFileEntry.file()` in a promise. */
function readFileEntry(entry: FileSystemFileEntry): Promise<File> {
  return new Promise<File>((resolve, reject) => {
    entry.file(
      (file) => resolve(file),
      () => reject(new Error('Failed to read file entry.')),
    );
  });
}

/**
 * Wraps `FileSystemDirectoryReader.readEntries()` in a promise.
 * Chrome returns at most 100 entries per call, so callers must loop until empty.
 */
function readDirectoryBatch(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  return new Promise<FileSystemEntry[]>((resolve, reject) => {
    reader.readEntries(
      (entries) => resolve(entries),
      () => reject(new Error('Failed to read directory entries.')),
    );
  });
}

/** Recursively walks a dropped `FileSystemEntry`, collecting files and read errors. */
async function traverseEntry(
  entry: FileSystemEntry,
  parentPath: string,
  output: TraversalOutput,
): Promise<void> {
  if (entry.isFile) {
    try {
      const file = await readFileEntry(entry as FileSystemFileEntry);
      output.candidates.push({
        file,
        relativePath: normalizeRelativePath(joinPath(parentPath, file.name)),
      });
    } catch {
      output.skipped.push({
        name: entry.name,
        reason: 'read-error',
        extension: extensionOf(entry.name),
      });
    }
    return;
  }

  if (!entry.isDirectory) return;

  const directory = entry as FileSystemDirectoryEntry;
  const nextParent = joinPath(parentPath, directory.name);

  let reader: FileSystemDirectoryReader;
  try {
    reader = directory.createReader();
  } catch {
    output.skipped.push({
      name: directory.name,
      reason: 'read-error',
      extension: extensionOf(directory.name),
    });
    return;
  }

  // Loop until `readEntries()` returns an empty array (Chrome caps batches at 100).
  for (;;) {
    let entries: FileSystemEntry[];
    try {
      entries = await readDirectoryBatch(reader);
    } catch {
      output.skipped.push({
        name: directory.name,
        reason: 'read-error',
        extension: extensionOf(directory.name),
      });
      return;
    }
    if (entries.length === 0) break;
    for (const childEntry of entries) {
      await traverseEntry(childEntry, nextParent, output);
    }
  }
}

/** Runs `worker` over `items` with at most `concurrency` tasks in flight. */
async function runWithConcurrency<T>(
  items: ReadonlyArray<T>,
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  let nextIndex = 0;
  const workerCount = Math.min(Math.max(1, Math.floor(concurrency)), items.length);

  const runners = Array.from({ length: workerCount }, async () => {
    for (;;) {
      if (nextIndex >= items.length) return;
      const index = nextIndex;
      nextIndex += 1;
      await worker(items[index]);
    }
  });

  await Promise.all(runners);
}

const EXIF_DATE_PATTERN = /^(\d{4})[:\-](\d{2})[:\-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})/;

/** Normalizes a revived `Date`, numeric timestamp, or EXIF `YYYY:MM:DD HH:MM:SS` string. */
function normalizeExifDate(value: unknown): number | null {
  if (value instanceof Date) {
    const time = value.getTime();
    return Number.isNaN(time) ? null : time;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string') {
    const match = EXIF_DATE_PATTERN.exec(value.trim());
    if (!match) return null;
    const [, year, month, day, hour, minute, second] = match;
    const date = new Date(
      Number(year),
      Number(month) - 1,
      Number(day),
      Number(hour),
      Number(minute),
      Number(second),
    );
    const time = date.getTime();
    return Number.isNaN(time) ? null : time;
  }
  return null;
}

/** Accepts only integer EXIF orientations in `1..8`; otherwise defaults to 1. */
function normalizeOrientation(value: unknown): number {
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(numeric) || numeric < 1 || numeric > 8) return DEFAULT_ORIENTATION;
  return numeric;
}

/**
 * Reads just the EXIF header. Any failure (PNG without EXIF, truncated header,
 * unsupported codec) resolves to the neutral defaults instead of throwing.
 */
async function extractExif(file: File): Promise<ExtractedExif> {
  try {
    const parsed: unknown = await parseExif(file, {
      pick: ['DateTimeOriginal', 'Orientation'],
      reviveValues: true,
      tiff: true,
      exif: true,
      gps: false,
      xmp: false,
      icc: false,
      iptc: false,
      jfif: false,
      ihdr: false,
    });
    if (!parsed || typeof parsed !== 'object') {
      return { exifCapturedAtMs: null, exifOrientation: DEFAULT_ORIENTATION };
    }
    const record = parsed as Record<string, unknown>;
    return {
      exifCapturedAtMs: normalizeExifDate(record.DateTimeOriginal),
      exifOrientation: normalizeOrientation(record.Orientation),
    };
  } catch {
    return { exifCapturedAtMs: null, exifOrientation: DEFAULT_ORIENTATION };
  }
}

/** Classifies candidates, extracts EXIF headers with bounded concurrency, then sorts. */
async function finalizeIngest(
  candidates: ReadonlyArray<IngestCandidate>,
  preSkipped: ReadonlyArray<SkippedFileRecord>,
  onProgress?: (progress: IngestProgress) => void,
): Promise<IngestResult> {
  const total = candidates.length + preSkipped.length;
  const skippedFiles: SkippedFileRecord[] = [...preSkipped];
  const accepted: AcceptedCandidate[] = [];
  const blobs = new Map<string, File>();
  let totalSizeBytes = 0;

  for (const { file, relativePath } of candidates) {
    const classified = classifyImportFile({
      name: file.name,
      relativePath,
      size: file.size,
      type: file.type,
    });

    if (!classified.accepted) {
      skippedFiles.push({
        name: classified.name,
        reason: classified.reason ?? 'unsupported-format',
        extension: classified.extension,
      });
      continue;
    }

    const asset: PhotoAsset = {
      id: createPhotoId(),
      originalName: file.name,
      relativePath,
      mimeType: classified.mimeType ?? 'image/jpeg',
      sizeBytes: file.size,
      lastModifiedMs: file.lastModified,
      exifCapturedAtMs: null,
      exifOrientation: DEFAULT_ORIENTATION,
      naturalWidth: null,
      naturalHeight: null,
      role: 'active',
      rotation: 0,
    };

    accepted.push({ asset, file });
    blobs.set(asset.id, file);
    totalSizeBytes += file.size;
  }

  // Skipped files are already fully processed, so they count toward progress up front.
  let completed = skippedFiles.length;
  onProgress?.({ scanned: completed, total });

  await runWithConcurrency(accepted, EXIF_CONCURRENCY, async ({ asset, file }) => {
    const exif = await extractExif(file);
    asset.exifCapturedAtMs = exif.exifCapturedAtMs;
    asset.exifOrientation = exif.exifOrientation;
    completed += 1;
    onProgress?.({ scanned: completed, total });
  });

  const assets = accepted.map(({ asset }) => asset);
  const sortDecision = determineDefaultSortMode(assets);
  const sortedAssets = sortPhotos(assets, sortDecision.sortMode);

  return {
    assets: sortedAssets,
    blobs,
    skippedFiles,
    sortDecision,
    totalSizeBytes,
  };
}

/**
 * Ingests a flat list of files (e.g. a file input selection or `DataTransfer.files`).
 * Relative paths are taken from `webkitRelativePath` when available.
 */
export async function ingestFiles(
  files: FileList | ReadonlyArray<File>,
  onProgress?: (progress: IngestProgress) => void,
): Promise<IngestResult> {
  const list = Array.from(files as ArrayLike<File>);
  const candidates: IngestCandidate[] = list.map((file) => ({
    file,
    relativePath: normalizeRelativePath(file.webkitRelativePath || file.name),
  }));
  return finalizeIngest(candidates, [], onProgress);
}

/**
 * Ingests a dropped `DataTransfer`, recursively traversing dropped directories via
 * `webkitGetAsEntry()`. Falls back to `dataTransfer.files` when the File System
 * Entries API is unavailable or yields nothing.
 */
export async function ingestDataTransfer(
  dataTransfer: DataTransfer,
  onProgress?: (progress: IngestProgress) => void,
): Promise<IngestResult> {
  // `webkitGetAsEntry()` must be called synchronously, before the first await.
  const directEntries: FileSystemEntry[] = [];
  const items = dataTransfer.items ? Array.from(dataTransfer.items) : [];
  for (const item of items) {
    if (item.kind !== 'file') continue;
    const getter = (item as DataTransferItem & {
      webkitGetAsEntry?: () => FileSystemEntry | null;
    }).webkitGetAsEntry;
    if (typeof getter !== 'function') continue;
    let entry: FileSystemEntry | null = null;
    try {
      entry = getter.call(item);
    } catch {
      entry = null;
    }
    if (entry) directEntries.push(entry);
  }

  const output: TraversalOutput = { candidates: [], skipped: [] };
  if (directEntries.length > 0) {
    for (const entry of directEntries) {
      await traverseEntry(entry, '', output);
    }
  }

  const usedEntries = output.candidates.length > 0 || output.skipped.length > 0;
  if (directEntries.length === 0 || !usedEntries) {
    const files = dataTransfer.files ? Array.from(dataTransfer.files) : [];
    const candidates: IngestCandidate[] = files.map((file) => ({
      file,
      relativePath: normalizeRelativePath(file.webkitRelativePath || file.name),
    }));
    return finalizeIngest(candidates, [], onProgress);
  }

  return finalizeIngest(output.candidates, output.skipped, onProgress);
}
