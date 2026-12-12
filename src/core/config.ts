/**
 * Global, frozen application configuration (see docs/goal1-demo/03 §3).
 * Pure TypeScript — no DOM or React imports.
 */
import type { BatchExportConfig } from './types';

export const APP_CONFIG = {
  APP_NAME: 'PackSKU',
  RECOMMENDED_MAX_PHOTOS: 300,
  THUMBNAIL_MAX_EDGE_PX: 360,
  THUMBNAIL_JPEG_QUALITY: 0.75,
  THUMBNAIL_CONCURRENCY: 4,
  SAFARI_SAFE_MAX_PIXELS: 16_000_000, // strictly below Safari's 16.7MP canvas ceiling
  DEFAULT_MAX_EDGE_PX: 2048 as const,
  EXPORT_JPEG_QUALITY: 0.92,
  UNDO_HISTORY_LIMIT: 50,
  // Demo validation phase does not gate exports; commercial v1.1 may set this to 5.
  FREE_EXPORT_ITEM_LIMIT: null as number | null,
} as const;

export const DEFAULT_EXPORT_CONFIG: BatchExportConfig = {
  defaultAspect: 'original',
  defaultAspectScope: 'all',
  maxEdgePx: APP_CONFIG.DEFAULT_MAX_EDGE_PX,
  jpegQuality: APP_CONFIG.EXPORT_JPEG_QUALITY,
  padBackgroundHex: '#FFFFFF',
};

/** Minimum share of photos with EXIF capture time before defaulting to EXIF sort. */
export const EXIF_AUTO_SELECT_MIN_RATIO = 0.8;
