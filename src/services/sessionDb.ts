/**
 * IndexedDB session persistence (see docs/goal1-demo/03 section 4.5).
 *
 * A tiny metadata record keeps the debounced workflow state, while source blobs are
 * stored out-of-line keyed by `photoId`. Every public function degrades gracefully:
 * when IndexedDB is missing or the disk quota is exhausted, it reports failure
 * instead of throwing, so the in-memory workflow is never blocked.
 */
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type {
  BatchStateSnapshot,
  SessionMetrics,
  SkippedFileRecord,
  WorkflowStep,
} from '../core/types';

export interface SavedSessionRecord {
  id: 'current';
  snapshot: BatchStateSnapshot;
  metrics: SessionMetrics;
  skippedFiles: SkippedFileRecord[];
  totalImportedBytes: number;
  activeStep: WorkflowStep;
  updatedAtMs: number;
}

export interface SavedSessionSummary {
  photoCount: number;
  itemCount: number;
  updatedAtMs: number;
  isSampleBatch: boolean;
}

export interface BlobSaveResult {
  ok: boolean;
  quotaExceeded: boolean;
  savedCount: number;
  errorMessage?: string;
}

/**
 * Portable blob encoding for WebKit private/ephemeral contexts, where storing a
 * native `Blob`/`File` can reject with `UnknownError`. Storing raw bytes always
 * works, so a failed native write falls back to this shape.
 */
interface StoredBlobRecord {
  buffer: ArrayBuffer;
  type: string;
}

interface PackSkuDB extends DBSchema {
  sessions: {
    key: string;
    value: SavedSessionRecord;
  };
  blobs: {
    key: string;
    value: Blob | StoredBlobRecord;
  };
}

const DB_NAME = 'packsku_db_v1';
const DB_VERSION = 1;
const CURRENT_SESSION_KEY = 'current';
const BLOB_CHUNK_SIZE = 16;
const ARRAY_BUFFER_CHUNK_SIZE = 4;
const DEFAULT_DEBOUNCE_MS = 400;

let dbPromise: Promise<IDBPDatabase<PackSkuDB>> | null = null;
let metadataTimer: ReturnType<typeof setTimeout> | null = null;
let pendingMetadata: Omit<SavedSessionRecord, 'id' | 'updatedAtMs'> | null = null;

/**
 * Bumped whenever the saved session is cleared. Long-running blob writes compare
 * against this value so a "New Batch" mid-write aborts instead of repopulating
 * the store that was just emptied.
 */
let sessionEpoch = 0;

/** Returns `true` when the IndexedDB API is usable in the current environment. */
function isIndexedDbAvailable(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}

/** Lazily opens (and caches) the database connection; `null` when unavailable. */
function getDatabase(): Promise<IDBPDatabase<PackSkuDB>> | null {
  if (!isIndexedDbAvailable()) return null;
  if (!dbPromise) {
    dbPromise = openDB<PackSkuDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('sessions')) {
          db.createObjectStore('sessions', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('blobs')) {
          db.createObjectStore('blobs');
        }
      },
    }).catch((error: unknown) => {
      // Allow a later call to retry opening the database.
      dbPromise = null;
      throw error;
    });
  }
  return dbPromise;
}

/** Detects an out-of-quota failure across browsers, including the Firefox code. */
function isQuotaExceededError(error: unknown): boolean {
  if (typeof DOMException !== 'undefined' && error instanceof DOMException) {
    return (
      error.name === 'QuotaExceededError' || error.name === 'NS_ERROR_DOM_QUOTA_REACHED'
    );
  }
  const name = (error as { name?: unknown } | null | undefined)?.name;
  return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED';
}

/** Best-effort message extraction that never throws. */
function describeError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return 'Unknown IndexedDB error.';
}

/**
 * Reconstructs a `Blob` from either a native blob (Chrome/standard stores) or a
 * portable `{ buffer, type }` record written by the WebKit fallback.
 */
function readStoredBlob(value: Blob | StoredBlobRecord): Blob {
  if (value instanceof Blob) return value;
  if (value.buffer instanceof ArrayBuffer || ArrayBuffer.isView(value.buffer)) {
    return new Blob([value.buffer], { type: value.type || 'application/octet-stream' });
  }
  return new Blob([], { type: value.type || 'application/octet-stream' });
}

/**
 * Awaits request promises together with the transaction's eagerly-created
 * `done` promise. If a request rejects and aborts the transaction first, an
 * `await Promise.all(requests)` followed by a separate `await transaction.done`
 * would leave `done`'s rejection unobserved. Grouping them in one `Promise.all`
 * (plus a defensive catch on `done`) guarantees zero unhandled rejections.
 */
async function awaitTransaction(
  requests: ReadonlyArray<Promise<unknown>>,
  done: Promise<unknown>,
): Promise<void> {
  done.catch(() => {});
  await Promise.all([...requests, done]);
}

/**
 * Returns a lightweight summary for the recovery banner, or `null` when there is no
 * saved session, it holds zero photos, or IndexedDB is unavailable.
 */
export async function loadSavedSessionSummary(): Promise<SavedSessionSummary | null> {
  try {
    const databasePromise = getDatabase();
    if (!databasePromise) return null;
    const db = await databasePromise;

    const session = await db.get('sessions', CURRENT_SESSION_KEY);
    if (!session) return null;

    const photoCount = Object.keys(session.snapshot.photosById).length;
    if (photoCount === 0) return null;

    return {
      photoCount,
      itemCount: session.snapshot.groups.length,
      updatedAtMs: session.updatedAtMs,
      isSampleBatch: session.metrics.isSampleBatch,
    };
  } catch {
    return null;
  }
}

/**
 * Loads the full saved session plus every stored blob, reporting photo ids whose
 * blob is missing (e.g. a partial quota-failed write).
 */
export async function loadSavedSessionWithBlobs(): Promise<{
  session: SavedSessionRecord;
  blobs: Map<string, Blob>;
  missingBlobIds: string[];
} | null> {
  try {
    const databasePromise = getDatabase();
    if (!databasePromise) return null;
    const db = await databasePromise;

    const session = await db.get('sessions', CURRENT_SESSION_KEY);
    if (!session) return null;

    const photoIds = Object.keys(session.snapshot.photosById);
    const storedBlobs = await Promise.all(
      photoIds.map(async (photoId) => [photoId, await db.get('blobs', photoId)] as const),
    );

    const blobs = new Map<string, Blob>();
    const missingBlobIds: string[] = [];
    for (const [photoId, stored] of storedBlobs) {
      if (stored) {
        blobs.set(photoId, readStoredBlob(stored));
      } else {
        missingBlobIds.push(photoId);
      }
    }

    return { session, blobs, missingBlobIds };
  } catch {
    return null;
  }
}

/** Writes the single `current` session record with a fresh `updatedAtMs`. */
export async function saveSessionMetadata(
  record: Omit<SavedSessionRecord, 'id' | 'updatedAtMs'>,
): Promise<{ ok: boolean; quotaExceeded: boolean }> {
  try {
    const databasePromise = getDatabase();
    if (!databasePromise) return { ok: false, quotaExceeded: false };
    const db = await databasePromise;

    const fullRecord: SavedSessionRecord = {
      id: CURRENT_SESSION_KEY,
      updatedAtMs: Date.now(),
      ...record,
    };
    await db.put('sessions', fullRecord);
    return { ok: true, quotaExceeded: false };
  } catch (error) {
    return { ok: false, quotaExceeded: isQuotaExceededError(error) };
  }
}

/**
 * Debounces metadata persistence (default 400 ms). Repeated calls within the window
 * replace the pending record so only the latest state is written.
 */
export function scheduleSessionMetadataSave(
  record: Omit<SavedSessionRecord, 'id' | 'updatedAtMs'>,
  delayMs: number = DEFAULT_DEBOUNCE_MS,
): void {
  pendingMetadata = record;
  if (metadataTimer !== null) clearTimeout(metadataTimer);
  metadataTimer = setTimeout(() => {
    metadataTimer = null;
    const recordToSave = pendingMetadata;
    pendingMetadata = null;
    if (recordToSave) {
      void saveSessionMetadata(recordToSave);
    }
  }, delayMs);
}

/** Cancels a pending debounced metadata save, if any. */
export function cancelScheduledMetadataSave(): void {
  if (metadataTimer !== null) {
    clearTimeout(metadataTimer);
    metadataTimer = null;
  }
  pendingMetadata = null;
}

type BufferWriteOutcome =
  | { status: 'ok' | 'aborted'; savedCount: number }
  | { status: 'error'; savedCount: number; error: unknown };

/**
 * WebKit fallback writer: persists blobs as portable `{ buffer, type }` records
 * in sub-chunks of 4 to bound peak memory. Each blob is converted via
 * `arrayBuffer()` *before* opening the transaction so the transaction cannot
 * auto-commit while we await conversion; the epoch is re-checked after each
 * conversion so a concurrent clear wins instead of resurrecting blobs.
 */
async function writeBlobsAsArrayBuffers(
  db: IDBPDatabase<PackSkuDB>,
  entries: ReadonlyArray<[string, Blob]>,
  epochAtStart: number,
  savedCountAtStart: number,
): Promise<BufferWriteOutcome> {
  let savedCount = savedCountAtStart;

  for (let start = 0; start < entries.length; start += ARRAY_BUFFER_CHUNK_SIZE) {
    if (sessionEpoch !== epochAtStart) {
      return { status: 'aborted', savedCount };
    }
    const chunk = entries.slice(start, start + ARRAY_BUFFER_CHUNK_SIZE);

    try {
      const records: Array<[string, StoredBlobRecord]> = [];
      for (const [photoId, blob] of chunk) {
        const buffer = await blob.arrayBuffer();
        // A clear during conversion must win: stop before resurrecting blobs.
        if (sessionEpoch !== epochAtStart) {
          return { status: 'aborted', savedCount };
        }
        records.push([photoId, { buffer, type: blob.type }]);
      }

      const transaction = db.transaction('blobs', 'readwrite');
      const store = transaction.objectStore('blobs');
      await awaitTransaction(
        records.map(([photoId, record]) => store.put(record, photoId)),
        transaction.done,
      );
      savedCount += records.length;
    } catch (error) {
      return { status: 'error', savedCount, error };
    }
  }

  return { status: 'ok', savedCount };
}

/**
 * Writes source blobs in transactional chunks of 16. Native `Blob` writes are
 * the fast path; if WebKit rejects them with a non-quota `UnknownError`, the
 * failed chunk and all following chunks are retried as `{ buffer, type }`
 * records. Quota exhaustion stops immediately (no ArrayBuffer retry). Reports
 * the committed count without throwing.
 */
export async function savePhotoBlobsBatch(
  entries: ReadonlyArray<[string, Blob]>,
): Promise<BlobSaveResult> {
  if (entries.length === 0) {
    return { ok: true, quotaExceeded: false, savedCount: 0 };
  }

  // Capture the epoch before any await so a clear during the DB open, not just
  // between chunks, is detected by the first loop iteration.
  const epochAtStart = sessionEpoch;

  const databasePromise = getDatabase();
  if (!databasePromise) {
    return {
      ok: false,
      quotaExceeded: false,
      savedCount: 0,
      errorMessage: 'IndexedDB is not available.',
    };
  }

  let db: IDBPDatabase<PackSkuDB>;
  try {
    db = await databasePromise;
  } catch (error) {
    return {
      ok: false,
      quotaExceeded: isQuotaExceededError(error),
      savedCount: 0,
      errorMessage: describeError(error),
    };
  }

  let savedCount = 0;
  // Flipped on the first non-quota native Blob failure (e.g. WebKit private
  // mode); stays on for the rest of the batch so we stop retrying Blob writes.
  let useArrayBufferFallback = false;

  for (let start = 0; start < entries.length; start += BLOB_CHUNK_SIZE) {
    // The session was cleared while this batch was running: stop writing so we
    // never resurrect blobs for a batch the user already discarded.
    if (sessionEpoch !== epochAtStart) {
      return { ok: false, quotaExceeded: false, savedCount };
    }
    const chunk = entries.slice(start, start + BLOB_CHUNK_SIZE);

    if (useArrayBufferFallback) {
      const outcome = await writeBlobsAsArrayBuffers(db, chunk, epochAtStart, savedCount);
      savedCount = outcome.savedCount;
      if (outcome.status === 'aborted') {
        return { ok: false, quotaExceeded: false, savedCount };
      }
      if (outcome.status === 'error') {
        return {
          ok: false,
          quotaExceeded: isQuotaExceededError(outcome.error),
          savedCount,
          errorMessage: describeError(outcome.error),
        };
      }
      continue;
    }

    try {
      const transaction = db.transaction('blobs', 'readwrite');
      const store = transaction.objectStore('blobs');
      await awaitTransaction(
        chunk.map(([photoId, blob]) => store.put(blob, photoId)),
        transaction.done,
      );
      savedCount += chunk.length;
    } catch (error) {
      if (isQuotaExceededError(error)) {
        // Out of space: an ArrayBuffer retry would fail the same way.
        return {
          ok: false,
          quotaExceeded: true,
          savedCount,
          errorMessage: describeError(error),
        };
      }
      // Non-quota native Blob rejection (WebKit private mode): retry this chunk
      // and every following chunk as portable ArrayBuffer records.
      useArrayBufferFallback = true;
      const outcome = await writeBlobsAsArrayBuffers(db, chunk, epochAtStart, savedCount);
      savedCount = outcome.savedCount;
      if (outcome.status === 'aborted') {
        return { ok: false, quotaExceeded: false, savedCount };
      }
      if (outcome.status === 'error') {
        return {
          ok: false,
          quotaExceeded: isQuotaExceededError(outcome.error),
          savedCount,
          errorMessage: describeError(outcome.error),
        };
      }
    }
  }

  return { ok: true, quotaExceeded: false, savedCount };
}

/** Cancels any pending save and clears both stores, never throwing. */
export async function clearSavedSession(): Promise<void> {
  sessionEpoch += 1;
  cancelScheduledMetadataSave();
  try {
    const databasePromise = getDatabase();
    if (!databasePromise) return;
    const db = await databasePromise;

    const transaction = db.transaction(['sessions', 'blobs'], 'readwrite');
    await awaitTransaction(
      [
        transaction.objectStore('sessions').clear(),
        transaction.objectStore('blobs').clear(),
      ],
      transaction.done,
    );
  } catch {
    // Clearing is best-effort; a failure must not interrupt "New Batch".
  }
}
