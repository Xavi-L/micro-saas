/**
 * Unit tests for the bounded thumbnail generation pool and preview ObjectURL helper.
 *
 * The pool is browser-facing, so `createImageBitmap`, `OffscreenCanvas` and the
 * ObjectURL APIs are stubbed before each test to run deterministically in Node.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { APP_CONFIG } from '../../src/core/config';
import { clearPhotoBlobs, setPhotoBlob } from '../../src/services/blobRegistry';
import { ThumbnailPool, createPreviewObjectUrl } from '../../src/services/thumbnailPool';

interface MockBitmap {
  width: number;
  height: number;
  close: ReturnType<typeof vi.fn>;
}

/** Canvas stand-in; its encoder can be swapped per test to simulate failures. */
class MockOffscreenCanvas {
  width: number;
  height: number;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
  }

  getContext(): { drawImage: () => void } {
    return { drawImage: () => undefined };
  }

  convertToBlob(): Promise<Blob> {
    return convertToBlobImpl();
  }
}

let convertToBlobImpl: () => Promise<Blob>;
let objectUrlSeq: number;
let createImageBitmapMock: ReturnType<typeof vi.fn>;
let createObjectUrlMock: ReturnType<typeof vi.fn>;
let revokeObjectUrlMock: ReturnType<typeof vi.fn>;

function makeBitmap(width = 800, height = 600): MockBitmap {
  return { width, height, close: vi.fn() };
}

function registerBlob(photoId: string): Blob {
  const blob = new Blob([photoId], { type: 'image/jpeg' });
  setPhotoBlob(photoId, blob);
  return blob;
}

beforeEach(() => {
  objectUrlSeq = 0;
  convertToBlobImpl = async () => new Blob(['thumb'], { type: 'image/jpeg' });
  createImageBitmapMock = vi.fn(async () => makeBitmap());
  createObjectUrlMock = vi.fn(() => `blob:mock-${++objectUrlSeq}`);
  revokeObjectUrlMock = vi.fn();

  vi.stubGlobal('createImageBitmap', createImageBitmapMock);
  vi.stubGlobal('OffscreenCanvas', MockOffscreenCanvas);
  vi.spyOn(URL, 'createObjectURL').mockImplementation(createObjectUrlMock);
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(revokeObjectUrlMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  clearPhotoBlobs();
});

/* -------------------------------------------------------------------------- */
/* Concurrency & deduplication                                               */
/* -------------------------------------------------------------------------- */

describe('ThumbnailPool concurrency', () => {
  it('never exceeds THUMBNAIL_CONCURRENCY across 16 concurrent requests', async () => {
    const ids = Array.from({ length: 16 }, (_, index) => `photo-${index}`);
    for (const id of ids) registerBlob(id);

    let inFlight = 0;
    let maxInFlight = 0;
    let releaseGate!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });

    createImageBitmapMock.mockImplementation(async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await gate;
      inFlight -= 1;
      return makeBitmap();
    });

    const pool = new ThumbnailPool();
    const requests = ids.map((id) => pool.requestThumbnail(id));

    // The first wave starts synchronously, exactly at the configured cap.
    expect(inFlight).toBe(APP_CONFIG.THUMBNAIL_CONCURRENCY);
    expect(maxInFlight).toBeLessThanOrEqual(APP_CONFIG.THUMBNAIL_CONCURRENCY);

    releaseGate();
    const entries = await Promise.all(requests);

    expect(entries).toHaveLength(16);
    expect(maxInFlight).toBe(APP_CONFIG.THUMBNAIL_CONCURRENCY);
    expect(maxInFlight).toBeLessThanOrEqual(APP_CONFIG.THUMBNAIL_CONCURRENCY);
    expect(createImageBitmapMock).toHaveBeenCalledTimes(16);
  });

  it('deduplicates concurrent requests for the same photo and decodes once', async () => {
    registerBlob('dup');
    const pool = new ThumbnailPool();

    const entries = await Promise.all([
      pool.requestThumbnail('dup'),
      pool.requestThumbnail('dup'),
      pool.requestThumbnail('dup', 'high'),
    ]);

    expect(entries[0]).toBe(entries[1]);
    expect(entries[0]).toBe(entries[2]);
    expect(createImageBitmapMock).toHaveBeenCalledTimes(1);
    expect(pool.getCached('dup')).toBe(entries[0]);
  });

  it('serves cached entries immediately without decoding again', async () => {
    registerBlob('cached');
    const pool = new ThumbnailPool();

    const first = await pool.requestThumbnail('cached');
    const second = await pool.requestThumbnail('cached');

    expect(second).toBe(first);
    expect(createImageBitmapMock).toHaveBeenCalledTimes(1);
  });
});

/* -------------------------------------------------------------------------- */
/* Resource cleanup                                                          */
/* -------------------------------------------------------------------------- */

describe('ThumbnailPool resource cleanup', () => {
  it('always closes the bitmap even when canvas encoding throws', async () => {
    registerBlob('boom');
    const bitmap = makeBitmap();
    createImageBitmapMock.mockResolvedValue(bitmap);
    convertToBlobImpl = async () => {
      throw new Error('encode failed');
    };

    const pool = new ThumbnailPool();

    await expect(pool.requestThumbnail('boom')).rejects.toThrow('encode failed');
    expect(bitmap.close).toHaveBeenCalledTimes(1);
    expect(pool.getCached('boom')).toBeUndefined();
    expect(pool.getError('boom')).toBe('encode failed');
  });

  it('rejects a missing blob without leaking a stuck pending entry', async () => {
    const pool = new ThumbnailPool();

    await expect(pool.requestThumbnail('missing')).rejects.toThrow(/not available/);
    expect(pool.getError('missing')).toMatch(/not available/);

    // Registering the blob afterwards and retrying must actually run.
    registerBlob('missing');
    const entry = await pool.requestThumbnail('missing');

    expect(entry.url).toBe('blob:mock-1');
    expect(createImageBitmapMock).toHaveBeenCalledTimes(1);
    expect(pool.getCached('missing')).toBe(entry);
  });

  it('revokeAll revokes every cached ObjectURL and clears the cache', async () => {
    registerBlob('one');
    registerBlob('two');
    const pool = new ThumbnailPool();

    const first = await pool.requestThumbnail('one');
    const second = await pool.requestThumbnail('two');
    expect(revokeObjectUrlMock).not.toHaveBeenCalled();

    pool.revokeAll();

    expect(revokeObjectUrlMock).toHaveBeenCalledWith(first.url);
    expect(revokeObjectUrlMock).toHaveBeenCalledWith(second.url);
    expect(revokeObjectUrlMock).toHaveBeenCalledTimes(2);
    expect(pool.getCached('one')).toBeUndefined();
    expect(pool.getCached('two')).toBeUndefined();
  });

  it('revokeAll discards and revokes URLs from jobs still in flight', async () => {
    registerBlob('inflight');
    let releaseGate!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    createImageBitmapMock.mockImplementation(async () => {
      await gate;
      return makeBitmap();
    });

    const pool = new ThumbnailPool();
    const pending = pool.requestThumbnail('inflight');

    // The job has started but is blocked inside the decoder.
    pool.revokeAll();
    releaseGate();

    await expect(pending).rejects.toThrow(/cleared/);

    const producedUrl = createObjectUrlMock.mock.results[0].value as string;
    expect(producedUrl).toBe('blob:mock-1');
    expect(revokeObjectUrlMock).toHaveBeenCalledWith(producedUrl);
    expect(pool.getCached('inflight')).toBeUndefined();
  });
});

/* -------------------------------------------------------------------------- */
/* createPreviewObjectUrl                                                    */
/* -------------------------------------------------------------------------- */

describe('createPreviewObjectUrl', () => {
  it('creates a preview URL and revokes it idempotently', () => {
    registerBlob('preview');

    const preview = createPreviewObjectUrl('preview');
    expect(preview).not.toBeNull();
    expect(createObjectUrlMock).toHaveBeenCalledTimes(1);

    const url = preview!.url;
    preview!.revoke();
    preview!.revoke();

    expect(revokeObjectUrlMock).toHaveBeenCalledTimes(1);
    expect(revokeObjectUrlMock).toHaveBeenCalledWith(url);
  });

  it('returns null when no blob is registered', () => {
    expect(createPreviewObjectUrl('absent')).toBeNull();
  });
});
