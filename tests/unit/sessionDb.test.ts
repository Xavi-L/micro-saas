/**
 * Unit tests for IndexedDB session persistence.
 *
 * `idb` is replaced with a small in-memory database that faithfully reproduces
 * the two WebKit 27.2 (macOS) failure modes observed during E2E runs:
 *  - `objectStore.put(blob, key)` rejecting with `UnknownError`, which must
 *    trigger the `{ buffer, type }` ArrayBuffer fallback, and
 *  - `transaction.done` rejecting eagerly with `AbortError` whenever a request
 *    rejects. Because `idb` builds `done` up front, that rejection must be
 *    observed by the same settlement group or it escapes as an unhandled
 *    promise rejection.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PhotoAsset } from '../../src/core/types';
import type { SavedSessionRecord } from '../../src/services/sessionDb';

const { openDbMock } = vi.hoisted(() => ({ openDbMock: vi.fn() }));

vi.mock('idb', () => ({ openDB: openDbMock }));

type SessionDbModule = typeof import('../../src/services/sessionDb');
type StoreName = 'sessions' | 'blobs';

interface Counters {
  blobPuts: number;
  recordPuts: number;
  recordChunkSizes: number[];
  clearCalls: number;
}

interface FakeDbOptions {
  sessions?: Map<string, unknown>;
  blobs?: Map<string, unknown>;
  /** Return an error to reject a `blobs`-store put. */
  decideBlobPut?: (value: unknown, key: string) => DOMException | null;
  /** Return an error to reject a store `clear()`. */
  decideClear?: (storeName: StoreName) => DOMException | null;
  counters: Counters;
}

type FakeDbSetup = Omit<FakeDbOptions, 'counters'>;

interface FakeObjectStore {
  put(value: unknown, key: string): Promise<unknown>;
  clear(): Promise<void>;
}

interface FakeTransaction {
  objectStore(name: StoreName): FakeObjectStore;
  done: Promise<void>;
}

interface FakeDb {
  data: Record<StoreName, Map<string, unknown>>;
  get(storeName: StoreName, key: string): Promise<unknown>;
  transaction(names: StoreName | StoreName[], mode: string): FakeTransaction;
}

const makeUnknownError = () =>
  new DOMException(
    'Error preparing Blob/File data to be stored in object store',
    'UnknownError',
  );

const makeQuotaError = () =>
  new DOMException('The quota has been exceeded.', 'QuotaExceededError');

const makeAbortError = () => new DOMException('AbortError', 'AbortError');

/**
 * Builds an in-memory stand-in for `idb`'s DB. Each transaction creates its
 * `done` promise eagerly; a rejected request rejects the caller's request
 * promise first, then aborts `done` with `AbortError` on the next microtask
 * (matching the real event order).
 */
function createFakeDb(options: FakeDbOptions): FakeDb {
  const data: Record<StoreName, Map<string, unknown>> = {
    sessions: options.sessions ?? new Map(),
    blobs: options.blobs ?? new Map(),
  };

  function transaction(names: StoreName | StoreName[], _mode: string): FakeTransaction {
    const storeNames = new Set<StoreName>(Array.isArray(names) ? names : [names]);
    let pending = 0;
    let aborted = false;
    let recordPutsInTransaction = 0;
    let resolveDone!: () => void;
    let rejectDone!: (reason: unknown) => void;

    const done = new Promise<void>((resolve, reject) => {
      resolveDone = resolve;
      rejectDone = reject;
    });

    const runRequest = (run: () => DOMException | null): Promise<void> => {
      pending += 1;
      return new Promise<void>((resolve, reject) => {
        queueMicrotask(() => {
          const error = run();
          pending -= 1;
          if (error) {
            const alreadyAborted = aborted;
            aborted = true;
            // The request rejects with its own error...
            reject(error);
            if (!alreadyAborted) {
              // ...then the transaction aborts, asynchronously, with AbortError.
              queueMicrotask(() => rejectDone(makeAbortError()));
            }
            return;
          }
          resolve();
          if (pending === 0 && !aborted) {
            if (recordPutsInTransaction > 0) {
              options.counters.recordChunkSizes.push(recordPutsInTransaction);
            }
            resolveDone();
          }
        });
      });
    };

    const objectStore = (name: StoreName): FakeObjectStore => {
      if (!storeNames.has(name)) {
        throw new Error(`Store "${name}" is not part of this transaction`);
      }
      return {
        put(value: unknown, key: string): Promise<unknown> {
          if (name === 'blobs') {
            if (value instanceof Blob) {
              options.counters.blobPuts += 1;
            } else {
              options.counters.recordPuts += 1;
              recordPutsInTransaction += 1;
            }
          }
          return runRequest(() => {
            const error =
              name === 'blobs' ? options.decideBlobPut?.(value, key) ?? null : null;
            if (!error) data[name].set(key, value);
            return error;
          });
        },
        clear(): Promise<void> {
          options.counters.clearCalls += 1;
          return runRequest(() => {
            const error = options.decideClear?.(name) ?? null;
            if (!error) data[name].clear();
            return error;
          });
        },
      };
    };

    return { objectStore, done };
  }

  return {
    data,
    get(storeName: StoreName, key: string): Promise<unknown> {
      return Promise.resolve(data[storeName].get(key));
    },
    transaction,
  };
}

function makePhoto(id: string): PhotoAsset {
  return {
    id,
    originalName: `${id}.jpg`,
    relativePath: `${id}.jpg`,
    mimeType: 'image/jpeg',
    sizeBytes: 1,
    lastModifiedMs: 0,
    exifCapturedAtMs: null,
    exifOrientation: 1,
    naturalWidth: null,
    naturalHeight: null,
    role: 'active',
    rotation: 0,
  };
}

function makeSession(photoIds: string[]): SavedSessionRecord {
  const photosById: Record<string, PhotoAsset> = {};
  for (const id of photoIds) photosById[id] = makePhoto(id);
  return {
    id: 'current',
    snapshot: {
      sortMode: 'name-natural-asc',
      splitMode: 'marker-ends-item',
      photosById,
      groups: [],
      exportConfig: {
        defaultAspect: 'original',
        defaultAspectScope: 'all',
        maxEdgePx: 2048,
        jpegQuality: 0.9,
        padBackgroundHex: '#FFFFFF',
      },
      importedSkuList: [],
    },
    metrics: { batchStartedAtMs: null, lastExportedAtMs: null, isSampleBatch: false },
    skippedFiles: [],
    totalImportedBytes: 0,
    activeStep: 'import',
    updatedAtMs: 1_700_000_000_000,
  };
}

let counters: Counters;
let unhandledRejections: unknown[];

const onUnhandledRejection = (reason: unknown): void => {
  unhandledRejections.push(reason);
};

async function loadModule(
  setup: FakeDbSetup = {},
): Promise<{ module: SessionDbModule; db: FakeDb }> {
  const db = createFakeDb({ ...setup, counters });
  openDbMock.mockReturnValue(Promise.resolve(db));
  vi.resetModules();
  const module = await import('../../src/services/sessionDb');
  return { module, db };
}

/** Lets Node surface any `unhandledRejection` before asserting none occurred. */
async function flushUnhandledRejections(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
  counters = { blobPuts: 0, recordPuts: 0, recordChunkSizes: [], clearCalls: 0 };
  unhandledRejections = [];
  process.on('unhandledRejection', onUnhandledRejection);
  openDbMock.mockReset();
  vi.stubGlobal('indexedDB', {});
});

afterEach(() => {
  process.off('unhandledRejection', onUnhandledRejection);
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('savePhotoBlobsBatch', () => {
  it('saves native Blob chunks and reloads them unchanged', async () => {
    const bytesA = new Uint8Array([1, 2, 3, 4]);
    const bytesB = new Uint8Array([9, 8, 7]);
    const { module } = await loadModule({
      sessions: new Map([['current', makeSession(['a', 'b'])]]),
    });

    const entries: Array<[string, Blob]> = [
      ['a', new Blob([bytesA], { type: 'image/jpeg' })],
      ['b', new Blob([bytesB], { type: 'image/png' })],
    ];

    const result = await module.savePhotoBlobsBatch(entries);

    expect(result).toEqual({ ok: true, quotaExceeded: false, savedCount: 2 });
    expect(counters.blobPuts).toBe(2);
    expect(counters.recordPuts).toBe(0);

    const loaded = await module.loadSavedSessionWithBlobs();
    expect(loaded).not.toBeNull();

    const blobA = loaded!.blobs.get('a');
    const blobB = loaded!.blobs.get('b');
    expect(blobA).toBeInstanceOf(Blob);
    expect(blobB).toBeInstanceOf(Blob);
    expect(blobA!.type).toBe('image/jpeg');
    expect(blobB!.type).toBe('image/png');
    expect(new Uint8Array(await blobA!.arrayBuffer())).toEqual(bytesA);
    expect(new Uint8Array(await blobB!.arrayBuffer())).toEqual(bytesB);
    expect(loaded!.missingBlobIds).toEqual([]);

    await flushUnhandledRejections();
    expect(unhandledRejections).toEqual([]);
  });

  it('falls back to { buffer, type } sub-chunks when Blob puts fail with UnknownError', async () => {
    const payloads = Array.from(
      { length: 6 },
      (_, index) => new Uint8Array([index, index + 1, index + 2]),
    );
    const ids = payloads.map((_, index) => `p${index}`);
    const { module } = await loadModule({
      sessions: new Map([['current', makeSession(ids)]]),
      decideBlobPut: (value) => (value instanceof Blob ? makeUnknownError() : null),
    });

    const entries: Array<[string, Blob]> = ids.map((id, index) => [
      id,
      new Blob([payloads[index]], {
        type: index % 2 === 0 ? 'image/jpeg' : 'image/png',
      }),
    ]);

    const result = await module.savePhotoBlobsBatch(entries);

    expect(result).toEqual({ ok: true, quotaExceeded: false, savedCount: 6 });
    expect(counters.blobPuts).toBe(6);
    expect(counters.recordPuts).toBe(6);
    // 6 records are retried in ARRAY_BUFFER_CHUNK_SIZE (4) sub-chunks.
    expect(counters.recordChunkSizes).toEqual([4, 2]);

    const loaded = await module.loadSavedSessionWithBlobs();
    expect(loaded).not.toBeNull();
    for (let index = 0; index < ids.length; index += 1) {
      const blob = loaded!.blobs.get(ids[index]);
      expect(blob).toBeInstanceOf(Blob);
      expect(blob!.type).toBe(index % 2 === 0 ? 'image/jpeg' : 'image/png');
      expect(new Uint8Array(await blob!.arrayBuffer())).toEqual(payloads[index]);
    }
    expect(loaded!.missingBlobIds).toEqual([]);

    await flushUnhandledRejections();
    expect(unhandledRejections).toEqual([]);
  });

  it('does not retry with ArrayBuffer when Blob puts exhaust the quota', async () => {
    const ids = ['q0', 'q1', 'q2', 'q3', 'q4'];
    const { module } = await loadModule({
      sessions: new Map([['current', makeSession(ids)]]),
      decideBlobPut: (value) => (value instanceof Blob ? makeQuotaError() : null),
    });

    const entries: Array<[string, Blob]> = ids.map((id) => [
      id,
      new Blob(['payload'], { type: 'image/jpeg' }),
    ]);

    const result = await module.savePhotoBlobsBatch(entries);

    expect(result.ok).toBe(false);
    expect(result.quotaExceeded).toBe(true);
    expect(result.savedCount).toBe(0);
    expect(result.errorMessage).toMatch(/quota/i);
    expect(counters.recordPuts).toBe(0);

    await flushUnhandledRejections();
    expect(unhandledRejections).toEqual([]);
  });
});

describe('clearSavedSession', () => {
  it('resolves cleanly when clear() rejects and the transaction aborts', async () => {
    const { module } = await loadModule({
      decideClear: (storeName) =>
        storeName === 'blobs' ? makeAbortError() : null,
    });

    await expect(module.clearSavedSession()).resolves.toBeUndefined();
    expect(counters.clearCalls).toBe(2);

    await flushUnhandledRejections();
    expect(unhandledRejections).toEqual([]);
  });

  it('aborts fallback writes when the session is cleared during arrayBuffer()', async () => {
    const ids = Array.from({ length: 8 }, (_, index) => `e${index}`);
    const { module, db } = await loadModule({
      sessions: new Map([['current', makeSession(ids)]]),
      decideBlobPut: (value) => (value instanceof Blob ? makeUnknownError() : null),
    });

    const entries: Array<[string, Blob]> = ids.map((id, index) => [
      id,
      new Blob([new Uint8Array([index])], { type: 'image/jpeg' }),
    ]);

    // Trigger a "New Batch" clear while the fallback is converting the first
    // blob; the epoch bump must abort every remaining write.
    const firstBlob = entries[0][1];
    const originalArrayBuffer = firstBlob.arrayBuffer.bind(firstBlob);
    let triggered = false;
    Object.defineProperty(firstBlob, 'arrayBuffer', {
      configurable: true,
      value: async (): Promise<ArrayBuffer> => {
        if (!triggered) {
          triggered = true;
          await module.clearSavedSession();
        }
        return originalArrayBuffer();
      },
    });

    const result = await module.savePhotoBlobsBatch(entries);

    expect(result).toEqual({ ok: false, quotaExceeded: false, savedCount: 0 });
    expect(counters.recordPuts).toBe(0);
    expect(db.data.blobs.size).toBe(0);

    await flushUnhandledRejections();
    expect(unhandledRejections).toEqual([]);
  });
});
