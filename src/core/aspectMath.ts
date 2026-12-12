/**
 * Rotation and zero-crop aspect padding math (see docs/goal1-demo/04 §3).
 * Pure TypeScript — no DOM or React imports.
 */
import { APP_CONFIG } from './config';
import type {
  AspectPreset,
  BatchExportConfig,
  ItemGroup,
  RotationDeg,
  TransformGeometry,
} from './types';

/** Returns the oriented dimensions after applying a manual rotation. */
export function getRotatedDimensions(
  rawW: number,
  rawH: number,
  rotation: RotationDeg,
): { width: number; height: number } {
  if (rotation === 90 || rotation === 270) {
    return { width: rawH, height: rawW };
  }
  return { width: rawW, height: rawH };
}

/** Resolves a photo's effective aspect preset, honoring cover-only scope. */
export function resolveEffectivePreset(
  group: ItemGroup,
  photoId: string,
  exportConfig: Pick<BatchExportConfig, 'defaultAspect' | 'defaultAspectScope'>,
): AspectPreset {
  const preset = group.aspectOverride ?? exportConfig.defaultAspect;
  const scope = group.aspectScopeOverride ?? exportConfig.defaultAspectScope;
  if (scope === 'cover-only' && photoId !== group.coverPhotoId) {
    return 'original';
  }
  return preset;
}

/** True when the file bytes can be copied verbatim (original preset, no rotation). */
export function shouldPassthrough(effectivePreset: AspectPreset, rotation: RotationDeg): boolean {
  return effectivePreset === 'original' && rotation === 0;
}

/** Fast passthrough keeps PNG, everything re-encoded is JPEG. */
export function getOutputExtension(
  mimeType: 'image/jpeg' | 'image/png',
  passthrough: boolean,
): 'jpg' | 'png' {
  if (passthrough) return mimeType === 'image/png' ? 'png' : 'jpg';
  return 'jpg';
}

export interface TransformGeometryInput {
  rawW: number;
  rawH: number;
  rotation: RotationDeg;
  effectivePreset: AspectPreset;
  maxEdge?: number;
  maxPixels?: number;
}

/**
 * Computes the padded canvas and centered draw rectangle. Guarantees zero
 * cropping (draw <= canvas), max(canvas) <= maxEdge and canvas area <= maxPixels.
 */
export function calculateTransformGeometry(input: TransformGeometryInput): TransformGeometry {
  const { rotation, effectivePreset } = input;
  const maxEdge = input.maxEdge ?? APP_CONFIG.DEFAULT_MAX_EDGE_PX;
  const maxPixels = input.maxPixels ?? APP_CONFIG.SAFARI_SAFE_MAX_PIXELS;

  const rawW = Math.max(1, Math.round(input.rawW));
  const rawH = Math.max(1, Math.round(input.rawH));
  const { width: rotW, height: rotH } = getRotatedDimensions(rawW, rawH, rotation);

  let boxW: number;
  let boxH: number;
  if (effectivePreset === 'original') {
    boxW = rotW;
    boxH = rotH;
  } else if (effectivePreset === '1:1') {
    const side = Math.max(rotW, rotH);
    boxW = side;
    boxH = side;
  } else {
    const targetRatio = 3 / 4;
    if (rotW / rotH > targetRatio) {
      boxW = rotW;
      boxH = Math.max(rotH, Math.round((rotW * 4) / 3));
    } else {
      boxH = rotH;
      boxW = Math.max(rotW, Math.round((rotH * 3) / 4));
    }
  }

  const scaleEdge = Math.min(1, maxEdge / Math.max(boxW, boxH));
  const scalePixels = Math.min(1, Math.sqrt(maxPixels / (boxW * boxH)));
  const scale = Math.min(scaleEdge, scalePixels);

  let canvasW = Math.max(1, Math.round(boxW * scale));
  let canvasH = Math.max(1, Math.round(boxH * scale));

  // Guard against Math.round overshoot of the pixel budget.
  if (canvasW * canvasH > maxPixels) {
    canvasW = Math.max(1, Math.floor(boxW * scale));
    canvasH = Math.max(1, Math.floor(boxH * scale));
  }

  // Zero-crop: the drawn image can never exceed the canvas.
  const drawW = Math.min(canvasW, Math.max(1, Math.round(rotW * scale)));
  const drawH = Math.min(canvasH, Math.max(1, Math.round(rotH * scale)));
  const offsetX = Math.max(0, Math.floor((canvasW - drawW) / 2));
  const offsetY = Math.max(0, Math.floor((canvasH - drawH) / 2));

  return {
    rotation,
    preset: effectivePreset,
    rotW,
    rotH,
    boxW,
    boxH,
    scale,
    canvasW,
    canvasH,
    drawW,
    drawH,
    offsetX,
    offsetY,
  };
}
