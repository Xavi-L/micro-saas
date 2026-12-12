/**
 * Unit tests for the M2 workflow store (`useBatchStore`) and its selectors.
 *
 * These tests exercise the store actions directly (no React) against the pure
 * `src/core/*` grouping engine, and assert the global grouping invariants after
 * every mutation plus the undo/redo history contract.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { APP_CONFIG } from '../../src/core/config';
import { verifyGroupingInvariants } from '../../src/core/grouping';
import type {
  DefaultSortDecision,
  GroupingState,
  ItemGroup,
  PhotoAsset,
  SkippedFileRecord,
  SplitMode,
} from '../../src/core/types';
import { clearPhotoBlobs, getPhotoBlob } from '../../src/services/blobRegistry';
import type { IngestResult } from '../../src/services/fileIngest';
import { cancelScheduledMetadataSave } from '../../src/services/sessionDb';
import {
  createInitialBatchData,
  selectBatchCounters,
  useBatchStore,
} from '../../src/store/useBatchStore';

/* -------------------------------------------------------------------------- */
/* Fixtures & helpers                                                         */
/* -------------------------------------------------------------------------- */

/** Builds a realistic PhotoAsset without leaning on the ingestion pipeline. */
function makePhoto(id: string, overrides: Partial<PhotoAsset> = {}): PhotoAsset {
  return {
    id,
    originalName: `${id}.jpg`,
    relativePath: `${id}.jpg`,
    mimeType: 'image/jpeg',
    sizeBytes: 1024,
    lastModifiedMs: 0,
    exifCapturedAtMs: null,
    exifOrientation: 1,
    naturalWidth: null,
    naturalHeight: null,
    role: 'active',
    rotation: 0,
    ...overrides,
  };
}

/** A blob-shaped File stand-in; the registry only ever holds Blob references. */
function makeBlob(photoId: string): File {
  return new Blob([photoId], { type: 'image/jpeg' }) as unknown as File;
}

function defaultDecision(assets: ReadonlyArray<PhotoAsset>): DefaultSortDecision {
  const totalCount = assets.length;
  const exifCount = assets.filter((asset) => asset.exifCapturedAtMs !== null).length;
  return {
    sortMode: 'name-natural-asc',
    exifCount,
    totalCount,
    exifRatio: totalCount === 0 ? 0 : exifCount / totalCount,
  };
}

function makeIngest(
  assets: PhotoAsset[],
  overrides: Partial<Omit<IngestResult, 'assets'>> = {},
): IngestResult {
  const blobs = new Map<string, File>(assets.map((asset) => [asset.id, makeBlob(asset.id)]));
  return {
    assets,
    blobs,
    skippedFiles: [],
    sortDecision: defaultDecision(assets),
    totalSizeBytes: assets.reduce((sum, asset) => sum + asset.sizeBytes, 0),
    ...overrides,
  };
}

function makeGroup(
  id: string,
  photosById: Record<string, PhotoAsset>,
  photoIds: string[],
  markerPhotoId: string | null = null,
  sku = '',
): ItemGroup {
  const coverPhotoId =
    photoIds.find((photoId) => photosById[photoId]?.role === 'active') ?? null;
  return {
    id,
    sku,
    photoIds: [...photoIds],
    markerPhotoId,
    coverPhotoId,
    aspectOverride: null,
    aspectScopeOverride: null,
  };
}

function seedBatch(
  photos: PhotoAsset[],
  groups: ItemGroup[],
  splitMode: SplitMode = 'marker-ends-item',
): void {
  const photosById: Record<string, PhotoAsset> = {};
  for (const photo of photos) photosById[photo.id] = photo;
  useBatchStore.setState({
    photosById,
    groups,
    splitMode,
    activeStep: 'split',
    focusedPhotoId: photos[0]?.id ?? null,
    selectedGroupId: groups[0]?.id ?? null,
    toastMessage: null,
    past: [],
    future: [],
  });
}

/**
 * A three-group fixture that exercises every grouping mutation:
 * g0 [A, B] + marker M1, g1 [C] + marker M2, g2 [] + marker M3.
 */
function seedBoundaryBatch(): void {
  const photos = [
    makePhoto('A'),
    makePhoto('B'),
    makePhoto('C'),
    makePhoto('M1', { role: 'marker' }),
    makePhoto('M2', { role: 'marker' }),
    makePhoto('M3', { role: 'marker' }),
  ];
  const photosById: Record<string, PhotoAsset> = {};
  for (const photo of photos) photosById[photo.id] = photo;
  const groups = [
    makeGroup('g0', photosById, ['A', 'B'], 'M1'),
    makeGroup('g1', photosById, ['C'], 'M2'),
    makeGroup('g2', photosById, [], 'M3'),
  ];
  seedBatch(photos, groups, 'marker-ends-item');
}

function currentGrouping(): GroupingState {
  const state = useBatchStore.getState();
  return {
    photosById: state.photosById,
    groups: state.groups,
    splitMode: state.splitMode,
  };
}

/** Asserts the three global invariants hold for the current store state. */
function expectValidGrouping(): void {
  expect(verifyGroupingInvariants(currentGrouping())).toEqual([]);
}

/* -------------------------------------------------------------------------- */
/* Lifecycle                                                                  */
/* -------------------------------------------------------------------------- */

beforeEach(() => {
  useBatchStore.setState(createInitialBatchData());
  clearPhotoBlobs();
});

afterEach(() => {
  cancelScheduledMetadataSave();
  clearPhotoBlobs();
});

/* -------------------------------------------------------------------------- */
/* importBatch                                                                */
/* -------------------------------------------------------------------------- */

describe('importBatch', () => {
  it('initializes photos, canonical groups and the blob registry', () => {
    const assets = [makePhoto('a'), makePhoto('b'), makePhoto('c')];
    const result = makeIngest(assets);

    useBatchStore.getState().importBatch(result);
    const state = useBatchStore.getState();

    expect(Object.keys(state.photosById).sort()).toEqual(['a', 'b', 'c']);
    expect(state.groups).toHaveLength(1);
    expect(state.groups[0].photoIds).toEqual(['a', 'b', 'c']);
    expect(state.groups[0].coverPhotoId).toBe('a');
    expectValidGrouping();

    for (const asset of assets) {
      expect(getPhotoBlob(asset.id)).toBe(result.blobs.get(asset.id));
    }
  });

  it('sets sortMode and a fallback reason when EXIF coverage is below 80%', () => {
    const assets = [
      makePhoto('a', { exifCapturedAtMs: 1_000 }),
      makePhoto('b'),
      makePhoto('c'),
      makePhoto('d'),
    ];
    const result = makeIngest(assets, {
      sortDecision: {
        sortMode: 'name-natural-asc',
        exifCount: 1,
        totalCount: 4,
        exifRatio: 0.25,
      },
    });

    useBatchStore.getState().importBatch(result);
    const state = useBatchStore.getState();

    expect(state.sortMode).toBe('name-natural-asc');
    expect(state.exifCoverageRatio).toBeCloseTo(0.25);
    expect(state.sortFallbackReason).not.toBeNull();
    expect(state.sortFallbackReason).toContain('EXIF');
  });

  it('keeps EXIF sort without a fallback reason when coverage is high', () => {
    const assets = [
      makePhoto('a', { exifCapturedAtMs: 1_000 }),
      makePhoto('b', { exifCapturedAtMs: 2_000 }),
    ];
    const result = makeIngest(assets, {
      sortDecision: {
        sortMode: 'exif-asc',
        exifCount: 2,
        totalCount: 2,
        exifRatio: 1,
      },
    });

    useBatchStore.getState().importBatch(result);
    const state = useBatchStore.getState();

    expect(state.sortMode).toBe('exif-asc');
    expect(state.sortFallbackReason).toBeNull();
  });

  it('advances to the split step by default and honors stayOnImport', () => {
    useBatchStore.getState().importBatch(makeIngest([makePhoto('a')]));
    expect(useBatchStore.getState().activeStep).toBe('split');

    useBatchStore
      .getState()
      .importBatch(makeIngest([makePhoto('b')]), { stayOnImport: true });
    expect(useBatchStore.getState().activeStep).toBe('import');
  });

  it('clears blobs from the previous batch before registering the new ones', () => {
    useBatchStore.getState().importBatch(makeIngest([makePhoto('old')]));
    expect(getPhotoBlob('old')).toBeDefined();

    useBatchStore.getState().importBatch(makeIngest([makePhoto('new')]));
    expect(getPhotoBlob('old')).toBeUndefined();
    expect(getPhotoBlob('new')).toBeDefined();
  });

  it('records an empty selection through setSkippedFilesNotice without wiping the batch', () => {
    useBatchStore
      .getState()
      .importBatch(makeIngest([makePhoto('a'), makePhoto('b')]));
    const before = useBatchStore.getState();
    const photoIdsBefore = Object.keys(before.photosById);
    const groupIdsBefore = before.groups.map((group) => group.id);

    const skipped: SkippedFileRecord[] = [
      { name: 'notes.txt', reason: 'unsupported-format', extension: '.txt' },
    ];
    useBatchStore.getState().setSkippedFilesNotice(skipped);
    const after = useBatchStore.getState();

    expect(Object.keys(after.photosById)).toEqual(photoIdsBefore);
    expect(after.groups.map((group) => group.id)).toEqual(groupIdsBefore);
    expect(after.skippedFiles).toEqual(skipped);
    expect(after.toastMessage).not.toBeNull();
    expectValidGrouping();
  });
});

/* -------------------------------------------------------------------------- */
/* changeSortMode                                                             */
/* -------------------------------------------------------------------------- */

describe('changeSortMode', () => {
  it('canonicalizes manual splits, re-sorts, and is undoable', () => {
    const assets = [
      makePhoto('b', { originalName: 'b.jpg', relativePath: 'b.jpg' }),
      makePhoto('a', { originalName: 'a.jpg', relativePath: 'a.jpg' }),
      makePhoto('c', { originalName: 'c.jpg', relativePath: 'c.jpg' }),
    ];
    const result = makeIngest(assets, {
      sortDecision: {
        sortMode: 'exif-asc',
        exifCount: 3,
        totalCount: 3,
        exifRatio: 1,
      },
    });
    useBatchStore.getState().importBatch(result);

    // Create a manual marker split so the reset behavior is observable.
    useBatchStore.getState().toggleMarker('a');
    expect(useBatchStore.getState().groups).toHaveLength(2);
    const splitGroupCount = useBatchStore.getState().groups.length;
    const historyBefore = useBatchStore.getState().past.length;

    useBatchStore.getState().changeSortMode('name-natural-asc');
    let state = useBatchStore.getState();

    expect(state.sortMode).toBe('name-natural-asc');
    expect(state.groups).toHaveLength(1);
    expect(state.groups[0].photoIds).toEqual(['a', 'b', 'c']);
    expect(state.photosById.a.role).toBe('active');
    expect(state.hasManualSplitOrOrderChanges).toBe(false);
    expect(state.past.length).toBe(historyBefore + 1);
    expectValidGrouping();

    useBatchStore.getState().undo();
    state = useBatchStore.getState();

    expect(state.sortMode).toBe('exif-asc');
    expect(state.groups).toHaveLength(splitGroupCount);
    expect(state.photosById.a.role).toBe('marker');
    expectValidGrouping();
  });

  it('is a no-op when the sort mode is unchanged', () => {
    useBatchStore.getState().importBatch(makeIngest([makePhoto('a')]));
    const historyBefore = useBatchStore.getState().past.length;

    useBatchStore.getState().changeSortMode('name-natural-asc');

    expect(useBatchStore.getState().past.length).toBe(historyBefore);
  });
});

/* -------------------------------------------------------------------------- */
/* Grouping mutations keep invariants                                         */
/* -------------------------------------------------------------------------- */

describe('grouping mutations preserve invariants', () => {
  beforeEach(() => {
    seedBoundaryBatch();
  });

  it('toggleMarker splits the group and stays valid', () => {
    useBatchStore.getState().toggleMarker('A');
    expect(useBatchStore.getState().photosById.A.role).toBe('marker');
    expectValidGrouping();
  });

  it('toggleManualBreak splits without dropping photos and stays valid', () => {
    useBatchStore.getState().toggleManualBreak('B');
    expect(useBatchStore.getState().groups.length).toBe(4);
    expectValidGrouping();
  });

  it('toggleDiscard flips the role and stays valid', () => {
    useBatchStore.getState().toggleDiscard('A');
    expect(useBatchStore.getState().photosById.A.role).toBe('discarded');
    expect(useBatchStore.getState().groups[0].coverPhotoId).toBe('B');
    expectValidGrouping();
  });

  it('rotatePhoto rotates one photo and stays valid', () => {
    useBatchStore.getState().rotatePhoto('A', 90);
    expect(useBatchStore.getState().photosById.A.rotation).toBe(90);
    expectValidGrouping();
  });

  it('rotateGroupPhotos rotates only active photos and stays valid', () => {
    useBatchStore.getState().rotateGroupPhotos('g0', 90);
    const state = useBatchStore.getState();
    expect(state.photosById.A.rotation).toBe(90);
    expect(state.photosById.B.rotation).toBe(90);
    expect(state.photosById.C.rotation).toBe(0);
    expectValidGrouping();
  });

  it('setCoverPhoto reorders within the group and stays valid', () => {
    useBatchStore.getState().setCoverPhoto('g0', 'B');
    const group = useBatchStore.getState().groups.find((item) => item.id === 'g0');
    expect(group?.photoIds).toEqual(['B', 'A']);
    expect(group?.coverPhotoId).toBe('B');
    expectValidGrouping();
  });

  it('reorderGroupPhotos syncs the cover and stays valid', () => {
    useBatchStore.getState().reorderGroupPhotos('g0', 0, 1);
    const group = useBatchStore.getState().groups.find((item) => item.id === 'g0');
    expect(group?.photoIds).toEqual(['B', 'A']);
    expect(group?.coverPhotoId).toBe('B');
    expectValidGrouping();
  });

  it('moveBoundaryPhotoToPrev moves one photo and stays valid', () => {
    useBatchStore.getState().moveBoundaryPhotoToPrev('g1');
    const state = useBatchStore.getState();
    expect(state.groups[0].photoIds).toEqual(['A', 'B', 'C']);
    expect(state.groups[1].photoIds).toEqual([]);
    expectValidGrouping();
  });

  it('moveBoundaryPhotoToNext moves one photo and stays valid', () => {
    useBatchStore.getState().moveBoundaryPhotoToNext('g0');
    const state = useBatchStore.getState();
    expect(state.groups[0].photoIds).toEqual(['A']);
    expect(state.groups[1].photoIds).toEqual(['B', 'C']);
    expectValidGrouping();
  });

  it('mergeWithPreviousGroup demotes an extra marker and toasts', () => {
    useBatchStore.getState().mergeWithPreviousGroup('g1');
    const state = useBatchStore.getState();

    expect(state.groups).toHaveLength(2);
    expect(state.photosById.M2.role).toBe('discarded');
    expect(state.groups[0].photoIds).toEqual(['A', 'B', 'C', 'M2']);
    expect(state.groups[0].markerPhotoId).toBe('M1');
    expect(state.toastMessage).not.toBeNull();
    expect(state.toastMessage).toContain('Merged');
    expectValidGrouping();
  });

  it('splitGroupBeforePhoto splits in place and stays valid', () => {
    useBatchStore.getState().splitGroupBeforePhoto('g0', 'B');
    const state = useBatchStore.getState();
    expect(state.groups.length).toBe(4);
    expect(state.groups[0].photoIds).toEqual(['A']);
    expect(state.groups[1].photoIds).toEqual(['B']);
    expect(state.groups[1].markerPhotoId).toBe('M1');
    expectValidGrouping();
  });

  it('removeEmptyGroup migrates the orphan marker and stays valid', () => {
    useBatchStore.getState().removeEmptyGroup('g2');
    const state = useBatchStore.getState();

    expect(state.groups).toHaveLength(2);
    expect(state.photosById.M3.role).toBe('discarded');
    expect(state.groups[1].photoIds).toEqual(['C', 'M3']);
    expect(state.groups[1].markerPhotoId).toBe('M2');
    expectValidGrouping();
  });

  it('switchSplitMode rebuilds groups and stays valid', () => {
    useBatchStore.getState().switchSplitMode('marker-starts-item');
    expect(useBatchStore.getState().splitMode).toBe('marker-starts-item');
    expectValidGrouping();
  });
});

/* -------------------------------------------------------------------------- */
/* Undo / redo history cap                                                    */
/* -------------------------------------------------------------------------- */

describe('undo/redo history', () => {
  beforeEach(() => {
    const photos = [makePhoto('A')];
    const photosById = { A: photos[0] };
    seedBatch(photos, [makeGroup('g0', photosById, ['A'])]);
  });

  it('caps history at UNDO_HISTORY_LIMIT and supports undo/redo semantics', () => {
    for (let step = 0; step < 55; step += 1) {
      useBatchStore.getState().rotatePhoto('A', 90);
    }

    expect(useBatchStore.getState().past.length).toBe(APP_CONFIG.UNDO_HISTORY_LIMIT);
    expect(useBatchStore.getState().photosById.A.rotation).toBe(270);

    useBatchStore.getState().undo();
    let state = useBatchStore.getState();
    expect(state.photosById.A.rotation).toBe(180);
    expect(state.past.length).toBe(APP_CONFIG.UNDO_HISTORY_LIMIT - 1);
    expect(state.future.length).toBe(1);

    useBatchStore.getState().redo();
    state = useBatchStore.getState();
    expect(state.photosById.A.rotation).toBe(270);
    expect(state.past.length).toBe(APP_CONFIG.UNDO_HISTORY_LIMIT);
    expect(state.future.length).toBe(0);

    // A fresh mutation after undo must invalidate the redo stack.
    useBatchStore.getState().undo();
    expect(useBatchStore.getState().future.length).toBe(1);

    useBatchStore.getState().rotatePhoto('A', 90);
    state = useBatchStore.getState();
    expect(state.photosById.A.rotation).toBe(270);
    expect(state.future.length).toBe(0);
    expect(state.past.length).toBe(APP_CONFIG.UNDO_HISTORY_LIMIT);
  });
});

/* -------------------------------------------------------------------------- */
/* setActiveStep SKU prefill                                                  */
/* -------------------------------------------------------------------------- */

describe('setActiveStep review prefills SKUs', () => {
  function seedSkuBatch(secondSku: string): void {
    const a = makePhoto('A');
    const b = makePhoto('B');
    const photosById = { A: a, B: b };
    const groups = [
      makeGroup('g0', photosById, ['A']),
      makeGroup('g1', photosById, ['B'], null, secondSku),
    ];
    useBatchStore.setState({
      photosById,
      groups,
      importedSkuList: ['SKU-1', 'SKU-2'],
      activeStep: 'split',
      focusedPhotoId: 'A',
      selectedGroupId: 'g0',
      past: [],
      future: [],
    });
  }

  it('fills empty group SKUs from the imported SKU list in order', () => {
    seedSkuBatch('');

    useBatchStore.getState().setActiveStep('review');
    const state = useBatchStore.getState();

    expect(state.activeStep).toBe('review');
    expect(state.groups.map((group) => group.sku)).toEqual(['SKU-1', 'SKU-2']);
  });

  it('does not overwrite existing SKUs when any group already has one', () => {
    seedSkuBatch('EXISTING');

    useBatchStore.getState().setActiveStep('review');
    const state = useBatchStore.getState();

    expect(state.groups.map((group) => group.sku)).toEqual(['', 'EXISTING']);
  });
});

/* -------------------------------------------------------------------------- */
/* selectBatchCounters                                                        */
/* -------------------------------------------------------------------------- */

describe('selectBatchCounters', () => {
  it('returns exact photo, item, active, marker and discarded counts', () => {
    const photosById: Record<string, PhotoAsset> = {
      a1: makePhoto('a1'),
      a2: makePhoto('a2'),
      a3: makePhoto('a3'),
      m1: makePhoto('m1', { role: 'marker' }),
      m2: makePhoto('m2', { role: 'marker' }),
      d1: makePhoto('d1', { role: 'discarded' }),
    };
    const groups = [
      makeGroup('g0', photosById, ['a1', 'a2', 'm1']),
      makeGroup('g1', photosById, ['a3', 'd1']),
    ];

    expect(selectBatchCounters({ photosById, groups })).toEqual({
      photoCount: 6,
      itemCount: 2,
      activeCount: 3,
      markerCount: 2,
      discardedCount: 1,
    });
  });
});

/* -------------------------------------------------------------------------- */
/* resetBatch                                                                 */
/* -------------------------------------------------------------------------- */

describe('resetBatch', () => {
  it('restores the clean initial state and clears the blob registry', () => {
    useBatchStore.getState().importBatch(makeIngest([makePhoto('a'), makePhoto('b')]));
    useBatchStore.getState().rotatePhoto('a', 90);
    expect(getPhotoBlob('a')).toBeDefined();

    useBatchStore.getState().resetBatch();
    const state = useBatchStore.getState();

    expect(state.photosById).toEqual({});
    expect(state.groups).toEqual([]);
    expect(state.activeStep).toBe('import');
    expect(state.sortMode).toBe('name-natural-asc');
    expect(state.sortFallbackReason).toBeNull();
    expect(state.past).toEqual([]);
    expect(state.future).toEqual([]);
    expect(getPhotoBlob('a')).toBeUndefined();
    expect(getPhotoBlob('b')).toBeUndefined();
  });
});
