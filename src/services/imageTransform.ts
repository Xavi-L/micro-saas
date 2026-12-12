/**
 * On-demand single-photo HD transform for export (see docs/goal1-demo/03 section 4.4).
 *
 * Two paths are supported:
 * - Fast passthrough: raw original bytes are copied verbatim with zero canvas work,
 *   zero decoding and zero re-encoding loss when the effective preset is `original`
 *   and no manual rotation is applied.
 * - Transform: decode, rotate and/or pad to `1:1` / `3:4` on a white canvas, then
 *   encode as JPEG. The `ImageBitmap` and canvas backing store are always released in
 *   `finally` blocks so a failed export never leaks GPU/native memory.
 */
import { calculateTransformGeometry, shouldPassthrough } from '../core/aspectMath';
import { APP_CONFIG } from '../core/config';
import type {
  AspectPreset,
  MaxEdgeOption,
  RotationDeg,
  TransformGeometry,
} from '../core/types';

export interface TransformPhotoInput {
  blob: Blob;
  rotation: RotationDeg;
  effectivePreset: AspectPreset;
  maxEdgePx: MaxEdgeOption;
  jpegQuality?: number;
  padBackgroundHex?: string;
}

export interface TransformPhotoOutput {
  bytes: Uint8Array;
  passthrough: boolean;
  width: number | null;
  height: number | null;
}

type Canvas2DContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Decodes with EXIF orientation applied, falling back when the option is unsupported. */
async function decodeBitmap(blob: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    return await createImageBitmap(blob);
  }
}

/** Fills the canvas, then rotates and centers the source image without any cropping. */
function drawTransformedBitmap(
  context: Canvas2DContext,
  bitmap: ImageBitmap,
  geometry: TransformGeometry,
  rotation: RotationDeg,
  padBackgroundHex: string,
): void {
  context.fillStyle = padBackgroundHex;
  context.fillRect(0, 0, geometry.canvasW, geometry.canvasH);

  context.imageSmoothingEnabled = true;
  if ('imageSmoothingQuality' in context) {
    context.imageSmoothingQuality = 'high';
  }

  context.save();
  context.translate(geometry.canvasW / 2, geometry.canvasH / 2);
  context.rotate((rotation * Math.PI) / 180);

  // The geometry draw box is expressed in rotated space, so a quarter turn swaps
  // the pre-rotation width and height fed to `drawImage`.
  const isQuarterTurn = rotation === 90 || rotation === 270;
  const preRotationWidth = isQuarterTurn ? geometry.drawH : geometry.drawW;
  const preRotationHeight = isQuarterTurn ? geometry.drawW : geometry.drawH;
  context.drawImage(
    bitmap,
    -preRotationWidth / 2,
    -preRotationHeight / 2,
    preRotationWidth,
    preRotationHeight,
  );
  context.restore();
}

/** Renders the transformed bitmap to a JPEG blob, zeroing the canvas in `finally`. */
async function renderTransformedJpeg(
  bitmap: ImageBitmap,
  geometry: TransformGeometry,
  rotation: RotationDeg,
  padBackgroundHex: string,
  quality: number,
): Promise<Blob> {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(geometry.canvasW, geometry.canvasH);
    try {
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Canvas 2D context is unavailable.');
      drawTransformedBitmap(context, bitmap, geometry, rotation, padBackgroundHex);
      return await canvas.convertToBlob({ type: 'image/jpeg', quality });
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  if (typeof document === 'undefined') {
    throw new Error('Canvas rendering is unavailable in this environment.');
  }

  const canvas = document.createElement('canvas');
  canvas.width = geometry.canvasW;
  canvas.height = geometry.canvasH;
  try {
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas 2D context is unavailable.');
    drawTransformedBitmap(context, bitmap, geometry, rotation, padBackgroundHex);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (encoded) => {
          if (encoded) resolve(encoded);
          else reject(new Error('JPEG encoding failed.'));
        },
        'image/jpeg',
        quality,
      );
    });
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Transforms exactly one photo for export. Passthrough returns the raw original
 * bytes untouched; otherwise the image is decoded, rotated, zero-crop padded and
 * re-encoded as JPEG.
 */
export async function transformPhotoForExport(
  input: TransformPhotoInput,
): Promise<TransformPhotoOutput> {
  if (shouldPassthrough(input.effectivePreset, input.rotation)) {
    const bytes = new Uint8Array(await input.blob.arrayBuffer());
    return { bytes, passthrough: true, width: null, height: null };
  }

  const bitmap = await decodeBitmap(input.blob);
  try {
    const geometry = calculateTransformGeometry({
      rawW: bitmap.width,
      rawH: bitmap.height,
      rotation: input.rotation,
      effectivePreset: input.effectivePreset,
      maxEdge: input.maxEdgePx,
      maxPixels: APP_CONFIG.SAFARI_SAFE_MAX_PIXELS,
    });

    const quality = input.jpegQuality ?? APP_CONFIG.EXPORT_JPEG_QUALITY;
    const padBackgroundHex = input.padBackgroundHex ?? '#FFFFFF';
    const encoded = await renderTransformedJpeg(
      bitmap,
      geometry,
      input.rotation,
      padBackgroundHex,
      quality,
    );

    return {
      bytes: new Uint8Array(await encoded.arrayBuffer()),
      passthrough: false,
      width: geometry.canvasW,
      height: geometry.canvasH,
    };
  } finally {
    bitmap.close();
  }
}
