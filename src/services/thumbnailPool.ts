/**
 * Bounded thumbnail generation pool (see docs/goal1-demo/03 section 4.2 and 4.3).
 *
 * Decoding is the expensive part of a 300-photo import, so generation is capped at
 * `APP_CONFIG.THUMBNAIL_CONCURRENCY` simultaneous jobs. `ImageBitmap`, canvas backing
 * stores and `ObjectURL`s are released as soon as they are no longer needed.
 */
import { APP_CONFIG } from '../core/config';
import { getPhotoBlob } from './blobRegistry';

export interface ThumbnailEntry {
  url: string;
  naturalWidth: number;
  naturalHeight: number;
}

type ThumbnailPriority = 'high' | 'normal';

interface QueueTask {
  photoId: string;
  priority: ThumbnailPriority;
  resolve: (entry: ThumbnailEntry) => void;
  reject: (error: Error) => void;
}

/** Decodes a blob with EXIF orientation applied, falling back when unsupported. */
async function decodeBitmap(blob: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    return await createImageBitmap(blob);
  }
}

/** Draws and encodes a scaled thumbnail, releasing canvas memory in `finally`. */
async function encodeThumbnail(
  bitmap: ImageBitmap,
  width: number,
  height: number,
): Promise<Blob> {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    try {
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Canvas 2D context is unavailable.');
      context.drawImage(bitmap, 0, 0, width, height);
      return await canvas.convertToBlob({
        type: 'image/jpeg',
        quality: APP_CONFIG.THUMBNAIL_JPEG_QUALITY,
      });
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  try {
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas 2D context is unavailable.');
    context.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, 'image/jpeg', APP_CONFIG.THUMBNAIL_JPEG_QUALITY);
    });
    if (!blob) throw new Error('Thumbnail encoding failed.');
    return blob;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Priority-ordered, deduplicated thumbnail generator with an in-memory result cache.
 * High-priority requests jump the queue so the currently visible viewport renders
 * before off-screen photos while scrolling.
 */
export class ThumbnailPool {
  private readonly cache = new Map<string, ThumbnailEntry>();
  private readonly errors = new Map<string, string>();
  private readonly pending = new Map<string, Promise<ThumbnailEntry>>();
  private readonly queue: QueueTask[] = [];
  private activeCount = 0;
  /** Bumped by `revokeAll()` so in-flight jobs can discard stale results. */
  private epoch = 0;

  /** Returns a cached thumbnail without scheduling any work. */
  getCached(photoId: string): ThumbnailEntry | undefined {
    return this.cache.get(photoId);
  }

  /** Returns the last generation error for a photo id, if any. */
  getError(photoId: string): string | undefined {
    return this.errors.get(photoId);
  }

  /**
   * Requests a thumbnail. Concurrent requests for the same photo share one promise;
   * `priority: 'high'` promotes the job (or an already-queued job) to the front.
   */
  requestThumbnail(
    photoId: string,
    priority: ThumbnailPriority = 'normal',
  ): Promise<ThumbnailEntry> {
    const cached = this.cache.get(photoId);
    if (cached) return Promise.resolve(cached);

    const existing = this.pending.get(photoId);
    if (existing) {
      if (priority === 'high') this.promote(photoId);
      return existing;
    }

    const promise = new Promise<ThumbnailEntry>((resolve, reject) => {
      const task: QueueTask = { photoId, priority, resolve, reject };
      if (priority === 'high') {
        this.queue.unshift(task);
      } else {
        this.queue.push(task);
      }
    });

    // Register the promise before draining. Otherwise a task that fails
    // synchronously in `runTask` (e.g. a missing source blob) would clear its
    // own pending entry before it exists, leaving a stale rejected promise
    // stuck in the map forever.
    this.pending.set(photoId, promise);
    this.drain();
    return promise;
  }

  /** Cancels a still-queued request; in-flight jobs cannot be interrupted. */
  cancelPending(photoId: string): void {
    const index = this.queue.findIndex((task) => task.photoId === photoId);
    if (index < 0) return;
    const [task] = this.queue.splice(index, 1);
    this.pending.delete(photoId);
    task.reject(new Error('Thumbnail request was canceled.'));
  }

  /** Aborts the queue, drops every cache entry and revokes all cached URLs. */
  revokeAll(): void {
    this.epoch += 1;

    const queued = this.queue.splice(0, this.queue.length);
    for (const task of queued) {
      task.reject(new Error('Thumbnail pool was cleared.'));
    }

    for (const entry of this.cache.values()) {
      URL.revokeObjectURL(entry.url);
    }
    this.cache.clear();
    this.pending.clear();
    this.errors.clear();
  }

  /** Moves an already-queued job to the front of the queue. */
  private promote(photoId: string): void {
    const index = this.queue.findIndex((task) => task.photoId === photoId);
    if (index <= 0) return; // Missing or already at the front.
    const [task] = this.queue.splice(index, 1);
    task.priority = 'high';
    this.queue.unshift(task);
  }

  /** Starts queued jobs while capacity remains. */
  private drain(): void {
    while (
      this.activeCount < APP_CONFIG.THUMBNAIL_CONCURRENCY &&
      this.queue.length > 0
    ) {
      const task = this.queue.shift();
      if (!task) return;
      this.activeCount += 1;
      void this.runTask(task).finally(() => {
        this.activeCount -= 1;
        this.drain();
      });
    }
  }

  private async runTask(task: QueueTask): Promise<void> {
    const epochAtStart = this.epoch;
    try {
      const blob = getPhotoBlob(task.photoId);
      if (!blob) throw new Error('Photo blob is not available.');

      const entry = await this.generate(blob);
      if (epochAtStart !== this.epoch) {
        // Cleared while this job was running: release the URL instead of caching it.
        URL.revokeObjectURL(entry.url);
        throw new Error('Thumbnail pool was cleared.');
      }

      this.cache.set(task.photoId, entry);
      this.errors.delete(task.photoId);
      this.pending.delete(task.photoId);
      task.resolve(entry);
    } catch (caught) {
      const error = caught instanceof Error ? caught : new Error(String(caught));
      if (epochAtStart === this.epoch) {
        this.errors.set(task.photoId, error.message);
        this.pending.delete(task.photoId);
      }
      task.reject(error);
    }
  }

  /** Decodes, scales, encodes and wraps the result in an `ObjectURL`. */
  private async generate(blob: Blob): Promise<ThumbnailEntry> {
    const bitmap = await decodeBitmap(blob);
    try {
      const naturalWidth = bitmap.width;
      const naturalHeight = bitmap.height;
      const maxSourceEdge = Math.max(naturalWidth, naturalHeight, 1);
      const scale = Math.min(1, APP_CONFIG.THUMBNAIL_MAX_EDGE_PX / maxSourceEdge);
      const width = Math.max(1, Math.round(naturalWidth * scale));
      const height = Math.max(1, Math.round(naturalHeight * scale));

      const thumbnailBlob = await encodeThumbnail(bitmap, width, height);
      return {
        url: URL.createObjectURL(thumbnailBlob),
        naturalWidth,
        naturalHeight,
      };
    } finally {
      bitmap.close();
    }
  }
}

export const thumbnailPool = new ThumbnailPool();

/**
 * Creates a temporary full-resolution `ObjectURL` for the Lightbox (03 section 4.3).
 * The caller must invoke `revoke()` when the preview closes or switches photos.
 */
export function createPreviewObjectUrl(
  photoId: string,
): { url: string; revoke: () => void } | null {
  const blob = getPhotoBlob(photoId);
  if (!blob) return null;

  const url = URL.createObjectURL(blob);
  let revoked = false;
  return {
    url,
    revoke: () => {
      if (revoked) return;
      revoked = true;
      URL.revokeObjectURL(url);
    },
  };
}
