/**
 * PackSKU frozen core data model (see docs/goal1-demo/03-TECH-ARCH-AND-DATA-MODEL.md §3).
 *
 * This module is pure TypeScript: it must never import React, DOM or browser APIs.
 */

export type WorkflowStep = 'import' | 'split' | 'review' | 'export';

export type SortMode = 'exif-asc' | 'name-natural-asc';

export type SplitMode = 'marker-ends-item' | 'marker-starts-item';

export type PhotoRole = 'active' | 'marker' | 'discarded';

export type RotationDeg = 0 | 90 | 180 | 270;

export type AspectPreset = 'original' | '1:1' | '3:4';

export type AspectScope = 'all' | 'cover-only';

export type MaxEdgeOption = 2048 | 3000;

export interface PhotoAsset {
  /** Stable unique id (e.g. crypto.randomUUID() at the ingest boundary). */
  id: string;
  /** Original file name (e.g. IMG_0042.JPG). */
  originalName: string;
  /** Relative path when importing a folder; equals originalName for single files. */
  relativePath: string;
  mimeType: 'image/jpeg' | 'image/png';
  sizeBytes: number;
  lastModifiedMs: number;
  /** EXIF DateTimeOriginal in ms, or null when missing. */
  exifCapturedAtMs: number | null;
  /** 1..8; browser `createImageBitmap` already applies orientation. */
  exifOrientation: number;
  naturalWidth: number | null;
  naturalHeight: number | null;
  role: PhotoRole;
  /** Extra user-applied rotation on top of the EXIF orientation. */
  rotation: RotationDeg;
  /** Decode failure reason when the image cannot be read. */
  decodeError?: string;
}

export interface ItemGroup {
  id: string;
  /** Raw, uncleaned SKU entered by the user. */
  sku: string;
  /** Ordered non-marker photo ids (active and discarded, preserving spatial order). */
  photoIds: string[];
  markerPhotoId: string | null;
  coverPhotoId: string | null;
  /** null means inherit batchConfig.defaultAspect. */
  aspectOverride: AspectPreset | null;
  /** null means inherit batchConfig.defaultAspectScope. */
  aspectScopeOverride: AspectScope | null;
}

export interface BatchExportConfig {
  defaultAspect: AspectPreset;
  defaultAspectScope: AspectScope;
  maxEdgePx: MaxEdgeOption;
  jpegQuality: number;
  padBackgroundHex: '#FFFFFF';
}

export interface SkippedFileRecord {
  name: string;
  reason: 'unsupported-format' | 'empty-file' | 'read-error';
  extension: string;
}

export interface SessionMetrics {
  batchStartedAtMs: number | null;
  lastExportedAtMs: number | null;
  isSampleBatch: boolean;
}

export interface BatchStateSnapshot {
  sortMode: SortMode;
  splitMode: SplitMode;
  photosById: Record<string, PhotoAsset>;
  groups: ItemGroup[];
  exportConfig: BatchExportConfig;
  importedSkuList: string[];
}

/* -------------------------------------------------------------------------- */
/* Supporting pure-domain types                                               */
/* -------------------------------------------------------------------------- */

/** Minimal file descriptor handed to the pure sorting layer. */
export interface ImportFileDescriptor {
  name: string;
  relativePath?: string;
  size: number;
  type?: string;
}

/** Result of classifying a single imported file. */
export interface ClassifiedImportFile {
  accepted: boolean;
  reason: SkippedFileRecord['reason'] | null;
  /** Lower-case extension including the dot (e.g. '.jpg', '.DS_Store'); '' when none. */
  extension: string;
  name: string;
  mimeType: 'image/jpeg' | 'image/png' | null;
  descriptor: ImportFileDescriptor;
}

/** Default sort-mode decision plus EXIF coverage stats. */
export interface DefaultSortDecision {
  sortMode: SortMode;
  exifCount: number;
  totalCount: number;
  exifRatio: number;
}

/** Canonical grouping state; all grouping functions operate on this shape. */
export interface GroupingState {
  photosById: Record<string, PhotoAsset>;
  groups: ItemGroup[];
  splitMode: SplitMode;
}

/** One row in the Step 2 virtualized grid. */
export interface FlattenedGridPhoto {
  photoId: string;
  groupId: string;
  groupIndex: number;
  isMarker: boolean;
  /** Position among the group's non-marker photoIds, or -1 for a marker. */
  indexInGroup: number;
  /** 0-based index among the group's active photos, or null when not active. */
  activeIndexInGroup: number | null;
  /** True only on the first flattened row of a group whose leading boundary is a manual break. */
  isManualBreakBefore: boolean;
}

export type BlockingIssueCode =
  | 'CONSERVATION_MISMATCH'
  | 'NO_EXPORTABLE_ITEMS'
  | 'EMPTY_SKU'
  | 'DUPLICATE_SKU'
  | 'EMPTY_GROUP'
  | 'INVALID_COVER'
  | 'MARKER_LEAK_DETECTED';

export type WarningIssueCode = 'SINGLE_PHOTO_ITEM' | 'MISSING_MARKER' | 'SKU_SANITIZED';

export interface BlockingIssue {
  code: BlockingIssueCode;
  message: string;
  groupId?: string;
  groupIds?: string[];
}

export interface WarningIssue {
  code: WarningIssueCode;
  message: string;
  groupId?: string;
  skuSafe?: string;
}

export interface IntegrityReport {
  totalImported: number;
  exportedActiveCount: number;
  excludedMarkerCount: number;
  discardedCount: number;
  unassignedCount: number;
  duplicateRefCount: number;
  unknownRefCount: number;
  isConserved: boolean;
  blockingIssues: BlockingIssue[];
  warningIssues: WarningIssue[];
  canExport: boolean;
}

export interface SkuConflict {
  type: 'duplicate-raw' | 'duplicate-sanitized';
  /** Normalized comparison key (lower-case raw or lower-case safe folder). */
  key: string;
  groupIds: string[];
}

export interface TransformGeometry {
  rotation: RotationDeg;
  preset: AspectPreset;
  rotW: number;
  rotH: number;
  boxW: number;
  boxH: number;
  scale: number;
  canvasW: number;
  canvasH: number;
  drawW: number;
  drawH: number;
  offsetX: number;
  offsetY: number;
}

export interface ExportPlanPhoto {
  photoId: string;
  originalName: string;
  outputFileName: string;
  /** Path relative to the export root folder, e.g. "UK-101/UK-101_01.jpg". */
  outputPath: string;
  position: number;
  isCover: boolean;
  rotation: RotationDeg;
  aspectApplied: AspectPreset;
  passthrough: boolean;
  extension: 'jpg' | 'png';
}

export interface ExportPlanItem {
  itemIndex: number;
  sku: string;
  skuFolder: string;
  photos: ExportPlanPhoto[];
  coverFileName: string;
  coverPath: string;
  markerOriginalName: string | null;
  discardedOriginalNames: string[];
  aspectPreset: AspectPreset;
  aspectScope: AspectScope;
}

export interface ExportPlan {
  rootFolder: string;
  generatedAtMs: number;
  items: ExportPlanItem[];
}
