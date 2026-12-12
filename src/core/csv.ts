/**
 * Deterministic export plan and RFC 4180 CSV generation (see docs/goal1-demo/04 §5).
 * Pure TypeScript — no DOM or React imports.
 */
import { getOutputExtension, resolveEffectivePreset, shouldPassthrough } from './aspectMath';
import { sanitizeSkuForPath } from './sku';
import type {
  BatchStateSnapshot,
  ExportPlan,
  ExportPlanItem,
  ExportPlanPhoto,
} from './types';

const LINE_ENDING = '\r\n';

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/** Root folder name in local time: packsku_YYYYMMDD_HHmm. */
export function formatExportRootFolder(date: Date): string {
  const year = date.getFullYear();
  const month = pad2(date.getMonth() + 1);
  const day = pad2(date.getDate());
  const hours = pad2(date.getHours());
  const minutes = pad2(date.getMinutes());
  return `packsku_${year}${month}${day}_${hours}${minutes}`;
}

/** RFC 4180 cell escaping: quote cells containing comma, quote, CR or LF. */
export function escapeCsvCell(value: string | number | boolean): string {
  const text = typeof value === 'string' ? value : String(value);
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export type ExportPlanState = Pick<
  BatchStateSnapshot,
  'photosById' | 'groups' | 'exportConfig'
>;

/** Builds a deterministic folder/file plan for the current export state. */
export function buildExportPlan(state: ExportPlanState, now: Date = new Date()): ExportPlan {
  const items: ExportPlanItem[] = state.groups.map((group, groupIndex) => {
    const sku = group.sku.trim();
    const skuFolder = sanitizeSkuForPath(sku);

    const activeIds = group.photoIds.filter(
      (id) => state.photosById[id]?.role === 'active',
    );

    let orderedIds = activeIds;
    if (group.coverPhotoId !== null && activeIds.includes(group.coverPhotoId)) {
      orderedIds = [
        group.coverPhotoId,
        ...activeIds.filter((id) => id !== group.coverPhotoId),
      ];
    }

    const padWidth = orderedIds.length >= 100 ? 3 : 2;
    const photos: ExportPlanPhoto[] = [];
    orderedIds.forEach((photoId, index) => {
      const photo = state.photosById[photoId];
      if (!photo) return;
      const position = index + 1;
      const aspectApplied = resolveEffectivePreset(group, photoId, state.exportConfig);
      const passthrough = shouldPassthrough(aspectApplied, photo.rotation);
      const extension = getOutputExtension(photo.mimeType, passthrough);
      const outputFileName = `${skuFolder}_${String(position).padStart(padWidth, '0')}.${extension}`;
      photos.push({
        photoId,
        originalName: photo.originalName,
        outputFileName,
        outputPath: `${skuFolder}/${outputFileName}`,
        position,
        isCover: position === 1,
        rotation: photo.rotation,
        aspectApplied,
        passthrough,
        extension,
      });
    });

    const markerOriginalName =
      group.markerPhotoId !== null
        ? state.photosById[group.markerPhotoId]?.originalName ?? null
        : null;

    const discardedOriginalNames: string[] = [];
    for (const id of group.photoIds) {
      const photo = state.photosById[id];
      if (photo?.role === 'discarded') discardedOriginalNames.push(photo.originalName);
    }

    const cover = photos[0];
    return {
      itemIndex: groupIndex + 1,
      sku,
      skuFolder,
      photos,
      coverFileName: cover?.outputFileName ?? '',
      coverPath: cover?.outputPath ?? '',
      markerOriginalName,
      discardedOriginalNames,
      aspectPreset: group.aspectOverride ?? state.exportConfig.defaultAspect,
      aspectScope: group.aspectScopeOverride ?? state.exportConfig.defaultAspectScope,
    };
  });

  return {
    rootFolder: formatExportRootFolder(now),
    generatedAtMs: now.getTime(),
    items,
  };
}

const MANIFEST_HEADER = [
  'item_index',
  'sku',
  'sku_folder',
  'photo_count',
  'cover_file',
  'ordered_files',
  'excluded_marker_file',
  'discarded_files',
  'aspect_preset',
  'aspect_scope',
] as const;

const PHOTO_MAPPING_HEADER = [
  'sku',
  'sku_folder',
  'position',
  'is_cover',
  'output_path',
  'original_filename',
  'rotation_deg',
  'aspect_applied',
  'passthrough',
] as const;

/** Generates manifest.csv with the frozen column order from 04 §5.3. */
export function generateManifestCsv(plan: ExportPlan): string {
  const rows: string[] = [MANIFEST_HEADER.map((cell) => escapeCsvCell(cell)).join(',')];

  for (const item of plan.items) {
    const orderedFiles = item.photos.map((photo) => photo.outputPath).join(' | ');
    const discardedFiles = item.discardedOriginalNames.join(' | ');
    const cells = [
      item.itemIndex,
      item.sku,
      item.skuFolder,
      item.photos.length,
      item.coverPath,
      orderedFiles,
      item.markerOriginalName ?? '',
      discardedFiles,
      item.aspectPreset,
      item.aspectScope,
    ];
    rows.push(cells.map((cell) => escapeCsvCell(cell)).join(','));
  }

  return rows.join(LINE_ENDING);
}

/** Generates photo_mapping.csv with the frozen column order from 04 §5.4. */
export function generatePhotoMappingCsv(plan: ExportPlan): string {
  const rows: string[] = [PHOTO_MAPPING_HEADER.map((cell) => escapeCsvCell(cell)).join(',')];

  for (const item of plan.items) {
    for (const photo of item.photos) {
      const cells = [
        item.sku,
        item.skuFolder,
        photo.position,
        photo.isCover,
        photo.outputPath,
        photo.originalName,
        photo.rotation,
        photo.aspectApplied,
        photo.passthrough,
      ];
      rows.push(cells.map((cell) => escapeCsvCell(cell)).join(','));
    }
  }

  return rows.join(LINE_ENDING);
}
