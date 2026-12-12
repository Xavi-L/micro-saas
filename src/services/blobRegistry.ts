/**
 * In-memory registry of raw source blobs (see docs/goal1-demo/03 section 4.1).
 *
 * This module intentionally lives outside Zustand/Immer state. Only `Blob`/`File`
 * references are held here - the browser keeps the payload on disk and reads it
 * lazily, so 300 large originals never consume JS heap or get converted to Base64.
 *
 * Note: the registry is mutable module-level state, which is why it is kept out of
 * the serializable store. It must never be persisted or snapshotted.
 */

const photoBlobs = new Map<string, Blob>();

/** Registers or replaces the raw blob associated with a photo id. */
export function setPhotoBlob(photoId: string, blob: Blob): void {
  photoBlobs.set(photoId, blob);
}

/** Registers many raw blobs at once. */
export function setPhotoBlobs(entries: Iterable<[string, Blob]>): void {
  for (const [photoId, blob] of entries) {
    photoBlobs.set(photoId, blob);
  }
}

/** Returns the raw blob for a photo id, or `undefined` when not registered. */
export function getPhotoBlob(photoId: string): Blob | undefined {
  return photoBlobs.get(photoId);
}

/** Returns `true` when a raw blob is registered for the photo id. */
export function hasPhotoBlob(photoId: string): boolean {
  return photoBlobs.has(photoId);
}

/** Removes the raw blob for a single photo id. */
export function deletePhotoBlob(photoId: string): void {
  photoBlobs.delete(photoId);
}

/** Snapshot of all registered `[photoId, blob]` pairs. */
export function getAllPhotoBlobEntries(): Array<[string, Blob]> {
  return Array.from(photoBlobs.entries());
}

/** Removes every registered raw blob reference. */
export function clearPhotoBlobs(): void {
  photoBlobs.clear();
}
