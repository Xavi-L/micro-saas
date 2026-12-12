/**
 * Import filtering and deterministic sorting (see docs/goal1-demo/04 §1).
 * Pure TypeScript — no DOM or React imports.
 */
import { EXIF_AUTO_SELECT_MIN_RATIO } from './config';
import type {
  ClassifiedImportFile,
  DefaultSortDecision,
  ImportFileDescriptor,
  PhotoAsset,
  SortMode,
} from './types';

const SUPPORTED_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png']);

const naturalCollator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

export type NaturalSortable = { originalName: string; relativePath?: string };
export type ExifSortable = NaturalSortable & {
  exifCapturedAtMs: number | null;
  lastModifiedMs: number;
};

/** Returns the final path segment of a `/` or `\` separated path. */
function baseName(path: string): string {
  const slash = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return slash >= 0 ? path.slice(slash + 1) : path;
}

/** Extracts a clean lower-case extension including the dot. '.DS_Store' => '.ds_store'. */
function extractExtension(fileName: string): string {
  const base = baseName(fileName);
  const dot = base.lastIndexOf('.');
  if (dot < 0) return '';
  if (dot === 0) return base.toLowerCase();
  return base.slice(dot).toLowerCase();
}

function isHiddenOrSystemFile(base: string): boolean {
  return base.startsWith('.') || base.toLowerCase() === 'thumbs.db';
}

function mimeTypeForExtension(extension: string): 'image/jpeg' | 'image/png' | null {
  if (extension === '.png') return 'image/png';
  if (extension === '.jpg' || extension === '.jpeg') return 'image/jpeg';
  return null;
}

/**
 * Classifies one imported file descriptor: accepted only when it has a supported
 * extension, is not hidden/system, and is non-empty.
 */
export function classifyImportFile(descriptor: ImportFileDescriptor): ClassifiedImportFile {
  const base = baseName(descriptor.name);
  const extension = extractExtension(descriptor.name);
  const hiddenOrSystem = isHiddenOrSystemFile(base);
  const supportedExtension = SUPPORTED_EXTENSIONS.has(extension);
  const fallbackMime = mimeTypeForExtension(extension);

  let accepted = false;
  let reason: ClassifiedImportFile['reason'] = null;

  if (hiddenOrSystem || !supportedExtension) {
    reason = 'unsupported-format';
  } else if (descriptor.size <= 0) {
    reason = 'empty-file';
  } else {
    accepted = true;
  }

  const declared = descriptor.type?.trim().toLowerCase();
  const declaredMime =
    declared === 'image/png' ? 'image/png' : declared === 'image/jpeg' ? 'image/jpeg' : null;
  const mimeType = accepted ? declaredMime ?? fallbackMime : fallbackMime;

  return {
    accepted,
    reason,
    extension,
    name: base,
    mimeType,
    descriptor,
  };
}

/** Returns only the accepted classifications for the given descriptors. */
export function filterSupportedFiles(
  descriptors: ReadonlyArray<ImportFileDescriptor>,
): ClassifiedImportFile[] {
  return descriptors.map(classifyImportFile).filter((file) => file.accepted);
}

/**
 * Natural, case-insensitive comparison (`IMG_2.jpg < IMG_10.jpg < IMG_100.jpg`)
 * with a case-sensitive tie-breaker for deterministic total ordering.
 */
export function compareNaturalStrings(a: string, b: string): number {
  const primary = naturalCollator.compare(a, b);
  if (primary !== 0) return primary;
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** Compares by relativePath (preferred) or originalName using natural ordering. */
export function compareByNaturalName(a: NaturalSortable, b: NaturalSortable): number {
  const aKey = a.relativePath || a.originalName;
  const bKey = b.relativePath || b.originalName;
  const primary = compareNaturalStrings(aKey, bKey);
  if (primary !== 0) return primary;
  return compareNaturalStrings(a.originalName, b.originalName);
}

/**
 * Ascending capture-time comparison. Uses `exifCapturedAtMs ?? lastModifiedMs`
 * as the effective timestamp and falls back to natural file ordering on ties,
 * yielding a transitive strict weak ordering.
 */
export function compareByExifAsc(a: ExifSortable, b: ExifSortable): number {
  const aTime = a.exifCapturedAtMs ?? a.lastModifiedMs;
  const bTime = b.exifCapturedAtMs ?? b.lastModifiedMs;
  if (aTime !== bTime) return aTime - bTime;
  return compareByNaturalName(a, b);
}

/**
 * Chooses the default import sort mode: EXIF ascending when at least 80% of
 * photos carry a capture timestamp, otherwise natural file-name ascending.
 */
export function determineDefaultSortMode(
  photos: ReadonlyArray<Pick<PhotoAsset, 'exifCapturedAtMs'>>,
): DefaultSortDecision {
  const totalCount = photos.length;
  const exifCount = photos.reduce(
    (count, photo) => (photo.exifCapturedAtMs !== null ? count + 1 : count),
    0,
  );
  const exifRatio = totalCount === 0 ? 0 : exifCount / totalCount;
  const hasEnoughExif =
    totalCount > 0 && exifCount * 5 >= totalCount * 4 && exifRatio >= EXIF_AUTO_SELECT_MIN_RATIO;
  return {
    sortMode: hasEnoughExif ? 'exif-asc' : 'name-natural-asc',
    exifCount,
    totalCount,
    exifRatio,
  };
}

/** Returns a new sorted array; never mutates the input. */
export function sortPhotos<T extends ExifSortable>(
  photos: ReadonlyArray<T>,
  mode: SortMode,
): T[] {
  const copy = [...photos];
  copy.sort(mode === 'exif-asc' ? compareByExifAsc : compareByNaturalName);
  return copy;
}
