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

interface PackSkuDB extends DBSchema {
  sessions: {
    key: string;
    value: SavedSessionRecord;
  };
  blobs: {
    key: string;
    value: Blob;
  };
}

const DB_NAME = 'packsku_db_v1';
const DB_VERSION = 1;
const CURRENT_SESSION_KEY = 'current';
const BLOB_CHUNK_SIZE = 16;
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
    for (const [photoId, blob] of storedBlobs) {
      if (blob) {
        blobs.set(photoId, blob);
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

/**
 * Writes source blobs in transactional chunks of 16. On quota exhaustion it stops
 * and reports the committed count without throwing.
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
  for (let start = 0; start < entries.length; start += BLOB_CHUNK_SIZE) {
    // The session was cleared while this batch was running: stop writing so we
    // never resurrect blobs for a batch the user already discarded.
    if (sessionEpoch !== epochAtStart) {
      return { ok: false, quotaExceeded: false, savedCount };
    }
    const chunk = entries.slice(start, start + BLOB_CHUNK_SIZE);
    try {
      const transaction = db.transaction('blobs', 'readwrite');
      const store = transaction.objectStore('blobs');
      await Promise.all(chunk.map(([photoId, blob]) => store.put(blob, photoId)));
      await transaction.done;
      savedCount += chunk.length;
    } catch (error) {
      return {
        ok: false,
        quotaExceeded: isQuotaExceededError(error),
        savedCount,
        errorMessage: describeError(error),
      };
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
    await Promise.all([
      transaction.objectStore('sessions').clear(),
      transaction.objectStore('blobs').clear(),
    ]);
    await transaction.done;
  } catch {
    // Clearing is best-effort; a failure must not interrupt "New Batch".
  }
}
