/**
 * Unit tests for the single-photo export transform.
 *
 * `createImageBitmap` and `OffscreenCanvas` are stubbed so the transform runs
 * deterministically in Node while still exercising the real geometry math and the
 * canvas draw/encode/cleanup flow.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { APP_CONFIG } from '../../src/core/config';
import { transformPhotoForExport } from '../../src/services/imageTransform';

interface BitmapMock {
  width: number;
  height: number;
  close: ReturnType<typeof vi.fn>;
}

type EncodeOptions = { type?: string; quality?: number };

class RecordingContext2D {
  fillStyle = '#000000';
  imageSmoothingEnabled = false;
  imageSmoothingQuality = 'low';
  fillRect = vi.fn();
  save = vi.fn();
  restore = vi.fn();
  translate = vi.fn();
  rotate = vi.fn();
  drawImage = vi.fn();
}

class MockOffscreenCanvas {
  static instances: MockOffscreenCanvas[] = [];

  width: number;
  height: number;
  initialWidth: number;
  initialHeight: number;
  context = new RecordingContext2D();
  convertToBlob = vi.fn((options?: EncodeOptions) => convertToBlobImpl(options));

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.initialWidth = width;
    this.initialHeight = height;
    MockOffscreenCanvas.instances.push(this);
  }

  getContext(_contextId: '2d'): RecordingContext2D {
    return this.context;
  }
}

let convertToBlobImpl: (options?: EncodeOptions) => Promise<Blob>;
let createImageBitmapMock: ReturnType<typeof vi.fn>;
let defaultBitmap: BitmapMock;

function makeBitmap(width = 4000, height = 3000): BitmapMock {
  return { width, height, close: vi.fn() };
}

beforeEach(() => {
  MockOffscreenCanvas.instances = [];
  convertToBlobImpl = async () =>
    new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' });
  defaultBitmap = makeBitmap();
  createImageBitmapMock = vi.fn(async () => defaultBitmap);

  vi.stubGlobal('createImageBitmap', createImageBitmapMock);
  vi.stubGlobal('OffscreenCanvas', MockOffscreenCanvas);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('transformPhotoForExport fast passthrough', () => {
  it('returns the exact original bytes without decoding or allocating a canvas', async () => {
    const bytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const blob = new Blob([bytes], { type: 'image/png' });

    const result = await transformPhotoForExport({
      blob,
      rotation: 0,
      effectivePreset: 'original',
      maxEdgePx: 2048,
    });

    expect(result.passthrough).toBe(true);
    expect(result.width).toBeNull();
    expect(result.height).toBeNull();
    expect(Array.from(result.bytes)).toEqual(Array.from(bytes));
    expect(createImageBitmapMock).not.toHaveBeenCalled();
    expect(MockOffscreenCanvas.instances).toHaveLength(0);
  });
});

describe('transformPhotoForExport zero-crop padding', () => {
  it('pads a landscape photo to 3:4 on a white 1536x2048 canvas without cropping', async () => {
    const bitmap = makeBitmap(4000, 3000);
    createImageBitmapMock.mockResolvedValue(bitmap);
    const blob = new Blob(['source'], { type: 'image/png' });

    const result = await transformPhotoForExport({
      blob,
      rotation: 0,
      effectivePreset: '3:4',
      maxEdgePx: 2048,
      jpegQuality: 0.8,
    });

    expect(MockOffscreenCanvas.instances).toHaveLength(1);
    const canvas = MockOffscreenCanvas.instances[0];
    const context = canvas.context;

    expect(canvas.initialWidth).toBe(1536);
    expect(canvas.initialHeight).toBe(2048);
    expect(context.fillStyle).toBe('#FFFFFF');
    expect(context.fillRect).toHaveBeenCalledWith(0, 0, 1536, 2048);
    expect(context.translate).toHaveBeenCalledWith(768, 1024);
    expect(context.rotate).toHaveBeenCalledWith(0);
    expect(context.drawImage).toHaveBeenCalledWith(bitmap, -768, -576, 1536, 1152);

    expect(result.passthrough).toBe(false);
    expect(result.width).toBe(1536);
    expect(result.height).toBe(2048);
    expect(bitmap.close).toHaveBeenCalledTimes(1);
    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);
    expect(canvas.convertToBlob).toHaveBeenCalledWith({ type: 'image/jpeg', quality: 0.8 });
  });
});

describe('transformPhotoForExport rotation', () => {
  it('rotates the canvas by 90 degrees and swaps the pre-rotation draw dimensions', async () => {
    const bitmap = makeBitmap(4000, 3000);
    createImageBitmapMock.mockResolvedValue(bitmap);
    const blob = new Blob(['source'], { type: 'image/jpeg' });

    const result = await transformPhotoForExport({
      blob,
      rotation: 90,
      effectivePreset: 'original',
      maxEdgePx: 2048,
    });

    const canvas = MockOffscreenCanvas.instances[0];
    const context = canvas.context;

    expect(canvas.initialWidth).toBe(1536);
    expect(canvas.initialHeight).toBe(2048);
    expect(context.rotate).toHaveBeenCalledWith(Math.PI / 2);
    // drawH and drawW swap into the pre-rotation draw width/height for a quarter turn.
    expect(context.drawImage).toHaveBeenCalledWith(bitmap, -1024, -768, 2048, 1536);
    expect(result.width).toBe(1536);
    expect(result.height).toBe(2048);
    expect(bitmap.close).toHaveBeenCalledTimes(1);
    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);
    expect(canvas.convertToBlob).toHaveBeenCalledWith({
      type: 'image/jpeg',
      quality: APP_CONFIG.EXPORT_JPEG_QUALITY,
    });
  });
});

describe('transformPhotoForExport cleanup on error', () => {
  it('closes the bitmap and zeroes the canvas when JPEG encoding throws', async () => {
    const bitmap = makeBitmap(4000, 3000);
    createImageBitmapMock.mockResolvedValue(bitmap);
    convertToBlobImpl = async () => {
      throw new Error('encode boom');
    };

    const blob = new Blob(['source'], { type: 'image/png' });

    await expect(
      transformPhotoForExport({
        blob,
        rotation: 0,
        effectivePreset: '1:1',
        maxEdgePx: 2048,
      }),
    ).rejects.toThrow('encode boom');

    expect(MockOffscreenCanvas.instances).toHaveLength(1);
    const canvas = MockOffscreenCanvas.instances[0];
    expect(bitmap.close).toHaveBeenCalledTimes(1);
    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);
  });
});
