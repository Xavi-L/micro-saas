import { describe, expect, it } from 'vitest';
import {
  createInitialGroupingState,
  flattenGroupsForGrid,
  getActivePhotoIds,
  mergeWithPreviousGroup,
  moveBoundaryPhotoToNext,
  moveBoundaryPhotoToPrev,
  removeEmptyGroup,
  reorderGroupPhotos,
  rotateGroupPhotos,
  rotatePhoto,
  setCoverPhoto,
  splitGroupBeforePhoto,
  switchSplitMode,
  toggleDiscard,
  toggleManualBreak,
  toggleMarker,
  verifyGroupingInvariants,
} from '../../src/core/grouping';
import type {
  AspectPreset,
  AspectScope,
  GroupingState,
  PhotoAsset,
  PhotoRole,
  SplitMode,
} from '../../src/core/types';

/* -------------------------------------------------------------------------- */
/* Test helpers                                                               */
/* -------------------------------------------------------------------------- */

const MODES: SplitMode[] = ['marker-ends-item', 'marker-starts-item'];
const ENDS: SplitMode = 'marker-ends-item';
const STARTS: SplitMode = 'marker-starts-item';

function photo(id: string, overrides: Partial<PhotoAsset> = {}): PhotoAsset {
  return {
    id,
    originalName: `${id}.jpg`,
    relativePath: `${id}.jpg`,
    mimeType: 'image/jpeg',
    sizeBytes: 1024,
    lastModifiedMs: 0,
    exifCapturedAtMs: null,
    exifOrientation: 1,
    naturalWidth: 800,
    naturalHeight: 600,
    role: 'active',
    rotation: 0,
    ...overrides,
  };
}

/** Deterministic id generator so group ids are reproducible per test. */
function idGen(): () => string {
  let counter = 0;
  return () => `g_${++counter}`;
}

/** Builds an initial state; ids listed in `markerIds` start out as markers. */
function newState(
  ids: string[],
  mode: SplitMode = ENDS,
  markerIds: string[] = [],
): GroupingState {
  const markerSet = new Set(markerIds);
  return createInitialGroupingState(
    ids.map((id) => photo(id, markerSet.has(id) ? { role: 'marker' } : {})),
    mode,
    idGen(),
  );
}

interface GroupSpec {
  id: string;
  photoIds: string[];
  markerPhotoId?: string | null;
  sku?: string;
  aspectOverride?: AspectPreset | null;
  aspectScopeOverride?: AspectScope | null;
}

/** Builds an arbitrary (already valid) canonical state for focused edge cases. */
function manualState(
  mode: SplitMode,
  photos: PhotoAsset[],
  specs: GroupSpec[],
): GroupingState {
  const photosById: Record<string, PhotoAsset> = {};
  for (const item of photos) photosById[item.id] = item;

  const groups = specs.map((spec) => {
    const firstActive =
      spec.photoIds.find((id) => photosById[id]?.role === 'active') ?? null;
    return {
      id: spec.id,
      sku: spec.sku ?? '',
      photoIds: [...spec.photoIds],
      markerPhotoId: spec.markerPhotoId ?? null,
      coverPhotoId: firstActive,
      aspectOverride: spec.aspectOverride ?? null,
      aspectScopeOverride: spec.aspectScopeOverride ?? null,
    };
  });

  return { photosById, groups, splitMode: mode };
}

/** Asserts the three global invariants and returns the state for chaining. */
function valid(state: GroupingState): GroupingState {
  expect(verifyGroupingInvariants(state)).toEqual([]);
  return state;
}

function groupSummary(state: GroupingState) {
  return state.groups.map((group) => ({
    id: group.id,
    sku: group.sku,
    photoIds: [...group.photoIds],
    markerPhotoId: group.markerPhotoId,
    coverPhotoId: group.coverPhotoId,
    aspectOverride: group.aspectOverride,
    aspectScopeOverride: group.aspectScopeOverride,
  }));
}

function canonicalGroups(state: GroupingState) {
  return state.groups.map((group) => ({
    photoIds: [...group.photoIds],
    markerPhotoId: group.markerPhotoId,
  }));
}

function rolesOf(state: GroupingState): Record<string, PhotoRole> {
  const result: Record<string, PhotoRole> = {};
  for (const id of Object.keys(state.photosById)) result[id] = state.photosById[id].role;
  return result;
}

function groupIdsInFrozenOrder(state: GroupingState): string[] | null {
  // Returns the ids of roles held by each photo across all group slots; used to
  // assert 100% conservation independently from the invariant checker.
  const seen = new Set<string>();
  for (const group of state.groups) {
    for (const id of group.photoIds) {
      if (seen.has(id)) return null;
      seen.add(id);
    }
    if (group.markerPhotoId !== null) {
      if (seen.has(group.markerPhotoId)) return null;
      seen.add(group.markerPhotoId);
    }
  }
  const allIds = Object.keys(state.photosById);
  if (seen.size !== allIds.length) return null;
  return [...seen].sort();
}

/* -------------------------------------------------------------------------- */
/* 1. Initialization & flattening                                             */
/* -------------------------------------------------------------------------- */

describe('createInitialGroupingState', () => {
  it('returns an empty canonical state for an empty batch', () => {
    const state = valid(createInitialGroupingState([], ENDS, idGen()));
    expect(state.groups).toEqual([]);
    expect(state.photosById).toEqual({});
    expect(state.splitMode).toBe(ENDS);
    expect(flattenGroupsForGrid(state)).toEqual([]);
  });

  it('builds one group of plain active photos in marker-ends-item', () => {
    const state = valid(newState(['A', 'B', 'C'], ENDS));
    expect(state.groups).toHaveLength(1);
    expect(state.groups[0].photoIds).toEqual(['A', 'B', 'C']);
    expect(state.groups[0].markerPhotoId).toBeNull();
    expect(state.groups[0].coverPhotoId).toBe('A');
  });

  it('builds one group of plain active photos in marker-starts-item', () => {
    const state = valid(newState(['A', 'B', 'C'], STARTS));
    expect(state.groups).toHaveLength(1);
    expect(state.groups[0].photoIds).toEqual(['A', 'B', 'C']);
    expect(state.groups[0].markerPhotoId).toBeNull();
    expect(state.groups[0].coverPhotoId).toBe('A');
  });

  it('splits pre-marked photos in marker-ends-item', () => {
    const state = valid(newState(['A', 'M', 'B'], ENDS, ['M']));
    expect(canonicalGroups(state)).toEqual([
      { photoIds: ['A'], markerPhotoId: 'M' },
      { photoIds: ['B'], markerPhotoId: null },
    ]);
    expect(state.photosById.M.role).toBe('marker');
  });

  it('splits pre-marked photos in marker-starts-item', () => {
    const state = valid(newState(['A', 'M', 'B'], STARTS, ['M']));
    expect(canonicalGroups(state)).toEqual([
      { photoIds: ['A'], markerPhotoId: null },
      { photoIds: ['B'], markerPhotoId: 'M' },
    ]);
    expect(state.photosById.M.role).toBe('marker');
  });

  it('keeps a leading marker as an empty item in marker-ends-item', () => {
    const state = valid(newState(['M', 'A'], ENDS, ['M']));
    expect(groupSummary(state).map(({ photoIds, markerPhotoId, coverPhotoId }) => ({
      photoIds,
      markerPhotoId,
      coverPhotoId,
    }))).toEqual([
      { photoIds: [], markerPhotoId: 'M', coverPhotoId: null },
      { photoIds: ['A'], markerPhotoId: null, coverPhotoId: 'A' },
    ]);
  });

  it('keeps a trailing marker as an empty item in marker-starts-item', () => {
    const state = valid(newState(['A', 'M'], STARTS, ['M']));
    expect(canonicalGroups(state)).toEqual([
      { photoIds: ['A'], markerPhotoId: null },
      { photoIds: [], markerPhotoId: 'M' },
    ]);
  });
});

describe('flattenGroupsForGrid', () => {
  it('outputs photos then marker in marker-ends-item with correct flags', () => {
    const state = valid(newState(['A', 'B', 'M', 'C', 'D'], ENDS, ['M']));
    const rows = flattenGroupsForGrid(state);

    expect(rows.map((row) => row.photoId)).toEqual(['A', 'B', 'M', 'C', 'D']);
    expect(rows.map((row) => row.isMarker)).toEqual([false, false, true, false, false]);
    expect(rows.map((row) => row.groupIndex)).toEqual([0, 0, 0, 1, 1]);
    expect(rows.map((row) => row.indexInGroup)).toEqual([0, 1, -1, 0, 1]);
    expect(rows.map((row) => row.activeIndexInGroup)).toEqual([0, 1, null, 0, 1]);
    expect(rows.map((row) => row.isManualBreakBefore)).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
    expect(rows[2]).toMatchObject({
      photoId: 'M',
      isMarker: true,
      indexInGroup: -1,
      activeIndexInGroup: null,
    });
  });

  it('outputs marker then photos in marker-starts-item with correct flags', () => {
    const state = valid(newState(['M', 'A', 'B', 'N', 'C'], STARTS, ['M', 'N']));
    const rows = flattenGroupsForGrid(state);

    expect(rows.map((row) => row.photoId)).toEqual(['M', 'A', 'B', 'N', 'C']);
    expect(rows.map((row) => row.isMarker)).toEqual([true, false, false, true, false]);
    expect(rows.map((row) => row.groupIndex)).toEqual([0, 0, 0, 1, 1]);
    expect(rows.map((row) => row.indexInGroup)).toEqual([-1, 0, 1, -1, 0]);
    expect(rows.map((row) => row.activeIndexInGroup)).toEqual([null, 0, 1, null, 0]);
    expect(rows.map((row) => row.isManualBreakBefore)).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
  });

  it('reports null activeIndexInGroup for discarded photos', () => {
    const state = valid(toggleDiscard(newState(['A', 'B', 'C']), 'B'));
    const rows = flattenGroupsForGrid(state);

    expect(rows.find((row) => row.photoId === 'A')?.activeIndexInGroup).toBe(0);
    expect(rows.find((row) => row.photoId === 'B')?.activeIndexInGroup).toBeNull();
    expect(rows.find((row) => row.photoId === 'C')?.activeIndexInGroup).toBe(1);
  });

  it('flags the first row of a manual break in marker-ends-item', () => {
    const split = valid(toggleManualBreak(newState(['A', 'B', 'C']), 'B', idGen()));
    const rows = flattenGroupsForGrid(split);

    expect(rows.map((row) => row.photoId)).toEqual(['A', 'B', 'C']);
    expect(rows.map((row) => row.isManualBreakBefore)).toEqual([false, true, false]);
  });

  it('flags the first row of a manual break in marker-starts-item', () => {
    const split = valid(
      toggleManualBreak(newState(['A', 'B', 'C'], STARTS), 'B', idGen()),
    );
    const rows = flattenGroupsForGrid(split);

    expect(rows.map((row) => row.photoId)).toEqual(['A', 'B', 'C']);
    expect(rows.map((row) => row.isManualBreakBefore)).toEqual([false, true, false]);
  });

  it('does not flag marker-separated boundaries as manual breaks', () => {
    for (const mode of MODES) {
      const state = valid(newState(['A', 'M', 'B'], mode, ['M']));
      const rows = flattenGroupsForGrid(state);
      expect(rows.some((row) => row.isManualBreakBefore)).toBe(false);
    }
  });
});

/* -------------------------------------------------------------------------- */
/* 2. toggleMarker                                                            */
/* -------------------------------------------------------------------------- */

describe('toggleMarker — symmetric modes', () => {
  it('mirrors marker attachment for a middle marker', () => {
    const ends = valid(toggleMarker(newState(['A', 'B', 'C', 'D']), 'C', idGen()));
    const starts = valid(
      toggleMarker(newState(['A', 'B', 'C', 'D'], STARTS), 'C', idGen()),
    );

    expect(canonicalGroups(ends)).toEqual([
      { photoIds: ['A', 'B'], markerPhotoId: 'C' },
      { photoIds: ['D'], markerPhotoId: null },
    ]);
    expect(canonicalGroups(starts)).toEqual([
      { photoIds: ['A', 'B'], markerPhotoId: null },
      { photoIds: ['D'], markerPhotoId: 'C' },
    ]);
    expect(rolesOf(ends)).toEqual(rolesOf(starts));
    expect(ends.photosById.C.role).toBe('marker');
    expect(starts.photosById.C.role).toBe('marker');
  });
});

describe.each(MODES)('toggleMarker double-toggle (%s)', (mode) => {
  const targets: Array<[string, string]> = [
    ['first', 'A'],
    ['middle', 'C'],
    ['last', 'E'],
  ];

  it.each(targets)('strictly restores the %s photo', (_label, target) => {
    const base = valid(newState(['A', 'B', 'C', 'D', 'E'], mode));
    const before = groupSummary(base);
    const beforeRoles = rolesOf(base);

    const marked = valid(toggleMarker(base, target, idGen()));
    expect(marked.photosById[target].role).toBe('marker');

    const restored = valid(toggleMarker(marked, target, idGen()));
    expect(groupSummary(restored)).toEqual(before);
    expect(rolesOf(restored)).toEqual(beforeRoles);
  });

  it('strictly restores a single-photo batch', () => {
    const base = valid(newState(['A'], mode));
    const before = groupSummary(base);

    const marked = valid(toggleMarker(base, 'A', idGen()));
    expect(marked.photosById.A.role).toBe('marker');

    const restored = valid(toggleMarker(marked, 'A', idGen()));
    expect(groupSummary(restored)).toEqual(before);
    expect(restored.photosById.A.role).toBe('active');
  });

  it('strictly restores a photo in a group that already has a marker', () => {
    const base =
      mode === ENDS
        ? valid(newState(['A', 'B', 'M'], ENDS, ['M']))
        : valid(newState(['M', 'A', 'B'], STARTS, ['M']));
    const before = groupSummary(base);

    for (const target of ['A', 'B']) {
      const marked = valid(toggleMarker(base, target, idGen()));
      const restored = valid(toggleMarker(marked, target, idGen()));
      expect(groupSummary(restored)).toEqual(before);
    }
  });
});

describe.each(MODES)('toggleMarker order independence (%s)', (mode) => {
  const orders: string[][] = [
    ['B', 'E', 'G'],
    ['G', 'E', 'B'],
    ['E', 'B', 'G'],
    ['G', 'B', 'E'],
  ];

  it('produces identical groups and marker assignments for any marking order', () => {
    const base = valid(newState(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'], mode));

    const results = orders.map((order) => {
      const generator = idGen();
      let state = base;
      for (const id of order) state = valid(toggleMarker(state, id, generator));
      return state;
    });

    const first = results[0];
    for (const result of results.slice(1)) {
      expect(canonicalGroups(result)).toEqual(canonicalGroups(first));
      expect(rolesOf(result)).toEqual(rolesOf(first));
    }
  });
});

describe('toggleMarker — edge positions', () => {
  it('seals the last photo in place in marker-ends-item (no empty trailing group)', () => {
    const state = valid(toggleMarker(newState(['A', 'B', 'C']), 'C', idGen()));

    expect(state.groups).toHaveLength(1);
    expect(state.groups[0].photoIds).toEqual(['A', 'B']);
    expect(state.groups[0].markerPhotoId).toBe('C');
    expect(state.groups[0].coverPhotoId).toBe('A');
    expect(rolesOf(state).C).toBe('marker');
  });

  it('seals the first photo in place in marker-starts-item (no empty leading group)', () => {
    const state = valid(toggleMarker(newState(['A', 'B', 'C'], STARTS), 'A', idGen()));

    expect(state.groups).toHaveLength(1);
    expect(state.groups[0].photoIds).toEqual(['B', 'C']);
    expect(state.groups[0].markerPhotoId).toBe('A');
    expect(state.groups[0].coverPhotoId).toBe('B');
    expect(rolesOf(state).A).toBe('marker');
  });

  it('handles the first photo in marker-ends-item and reverses cleanly', () => {
    const base = valid(newState(['A', 'B', 'C']));
    const marked = valid(toggleMarker(base, 'A', idGen()));

    expect(canonicalGroups(marked)).toEqual([
      { photoIds: [], markerPhotoId: 'A' },
      { photoIds: ['B', 'C'], markerPhotoId: null },
    ]);

    const restored = valid(toggleMarker(marked, 'A', idGen()));
    expect(groupSummary(restored)).toEqual(groupSummary(base));
  });

  it('handles the last photo in marker-starts-item and reverses cleanly', () => {
    const base = valid(newState(['A', 'B', 'C'], STARTS));
    const marked = valid(toggleMarker(base, 'C', idGen()));

    expect(canonicalGroups(marked)).toEqual([
      { photoIds: ['A', 'B'], markerPhotoId: null },
      { photoIds: [], markerPhotoId: 'C' },
    ]);

    const restored = valid(toggleMarker(marked, 'C', idGen()));
    expect(groupSummary(restored)).toEqual(groupSummary(base));
  });
});

describe.each(MODES)('toggleMarker — consecutive markers (%s)', (mode) => {
  function markAll(ids: string[]): GroupingState {
    const generator = idGen();
    let state = valid(newState(['A', 'B', 'C', 'D'], mode));
    for (const id of ids) state = valid(toggleMarker(state, id, generator));
    return state;
  }

  it('produces identical canonical structure forward vs reverse', () => {
    const forward = markAll(['B', 'C']);
    const reverse = markAll(['C', 'B']);

    expect(canonicalGroups(forward)).toEqual(canonicalGroups(reverse));
    expect(rolesOf(forward)).toEqual(rolesOf(reverse));
    expect(forward.groups.every((group) => group.photoIds.every((id) => id !== 'B' && id !== 'C'))).toBe(
      true,
    );
  });

  it('is cleanly reversible by unmarking in reverse order', () => {
    const base = valid(newState(['A', 'B', 'C', 'D'], mode));

    const forward = markAll(['B', 'C']);
    let fromForward = forward;
    for (const id of ['C', 'B']) fromForward = valid(toggleMarker(fromForward, id, idGen()));
    expect(groupSummary(fromForward)).toEqual(groupSummary(base));

    const reverse = markAll(['C', 'B']);
    let fromReverse = reverse;
    for (const id of ['B', 'C']) fromReverse = valid(toggleMarker(fromReverse, id, idGen()));
    expect(groupSummary(fromReverse)).toEqual(groupSummary(base));
  });
});

describe.each(MODES)('toggleMarker — discarded photos (%s)', (mode) => {
  it('promotes a discarded photo to marker and keeps invariants', () => {
    const discarded = valid(toggleDiscard(newState(['A', 'B', 'C'], mode), 'B'));
    expect(discarded.photosById.B.role).toBe('discarded');

    const promoted = valid(toggleMarker(discarded, 'B', idGen()));
    expect(promoted.photosById.B.role).toBe('marker');
    expect(promoted.groups.some((group) => group.markerPhotoId === 'B')).toBe(true);
    expect(promoted.groups.every((group) => !group.photoIds.includes('B'))).toBe(true);
  });
});

/* -------------------------------------------------------------------------- */
/* 3. toggleManualBreak                                                       */
/* -------------------------------------------------------------------------- */

describe('toggleManualBreak — marker-ends-item', () => {
  it('splits at k > 0 without dropping photos and keeps the marker on the right', () => {
    const state = valid(newState(['A', 'B', 'M'], ENDS, ['M']));
    const split = valid(toggleManualBreak(state, 'B', idGen()));

    expect(canonicalGroups(split)).toEqual([
      { photoIds: ['A'], markerPhotoId: null },
      { photoIds: ['B'], markerPhotoId: 'M' },
    ]);
    expect([...split.groups[0].photoIds, ...split.groups[1].photoIds]).toEqual(['A', 'B']);
    expect(split.groups[1].coverPhotoId).toBe('B');
  });

  it('merges back when re-toggled on photoIds[0] and no marker separates', () => {
    const base = valid(newState(['A', 'B', 'C']));
    const split = valid(toggleManualBreak(base, 'B', idGen()));
    expect(split.groups).toHaveLength(2);

    const merged = valid(toggleManualBreak(split, 'B', idGen()));
    expect(groupSummary(merged)).toEqual(groupSummary(base));
  });

  it('does not merge across an existing marker boundary', () => {
    const state = valid(newState(['A', 'M', 'B', 'C'], ENDS, ['M']));
    // groups: [A] with marker M, [B, C] without marker.
    const result = valid(toggleManualBreak(state, 'B', idGen()));
    expect(result).toBe(state);
  });

  it('is a no-op on the first photo of the first group', () => {
    const state = valid(newState(['A', 'B', 'C']));
    expect(valid(toggleManualBreak(state, 'A', idGen()))).toBe(state);
  });

  it('is a no-op on a marker photo', () => {
    const state = valid(newState(['A', 'M'], ENDS, ['M']));
    expect(valid(toggleManualBreak(state, 'M', idGen()))).toBe(state);
  });
});

describe('toggleManualBreak — marker-starts-item', () => {
  it('splits at k > 0 without dropping photos and keeps the marker on the left', () => {
    const state = valid(newState(['M', 'A', 'B'], STARTS, ['M']));
    const split = valid(toggleManualBreak(state, 'B', idGen()));

    expect(canonicalGroups(split)).toEqual([
      { photoIds: ['A'], markerPhotoId: 'M' },
      { photoIds: ['B'], markerPhotoId: null },
    ]);
    expect([...split.groups[0].photoIds, ...split.groups[1].photoIds]).toEqual(['A', 'B']);
  });

  it('merges back when re-toggled on photoIds[0] and no marker separates', () => {
    const base = valid(newState(['A', 'B', 'C'], STARTS));
    const split = valid(toggleManualBreak(base, 'B', idGen()));
    expect(split.groups).toHaveLength(2);

    const merged = valid(toggleManualBreak(split, 'B', idGen()));
    expect(groupSummary(merged)).toEqual(groupSummary(base));
  });

  it('does not merge across an existing marker boundary', () => {
    const state = valid(newState(['A', 'M', 'B', 'C'], STARTS, ['M']));
    // groups: [A] without marker, [B, C] with marker M.
    const result = valid(toggleManualBreak(state, 'B', idGen()));
    expect(result).toBe(state);
  });

  it('is a no-op on the first photo of the first group', () => {
    const state = valid(newState(['A', 'B', 'C'], STARTS));
    expect(valid(toggleManualBreak(state, 'A', idGen()))).toBe(state);
  });
});

/* -------------------------------------------------------------------------- */
/* 4. toggleDiscard, rotatePhoto, rotateGroupPhotos                            */
/* -------------------------------------------------------------------------- */

describe('toggleDiscard', () => {
  it('falls back the cover to the next active photo and restores it', () => {
    const base = valid(newState(['A', 'B', 'C']));

    const d1 = valid(toggleDiscard(base, 'A'));
    expect(d1.photosById.A.role).toBe('discarded');
    expect(d1.groups[0].coverPhotoId).toBe('B');

    const d2 = valid(toggleDiscard(d1, 'B'));
    expect(d2.groups[0].coverPhotoId).toBe('C');

    const d3 = valid(toggleDiscard(d2, 'C'));
    expect(getActivePhotoIds(d3.groups[0], d3.photosById)).toEqual([]);
    expect(d3.groups[0].coverPhotoId).toBeNull();

    const r1 = valid(toggleDiscard(d3, 'C'));
    expect(r1.groups[0].coverPhotoId).toBe('C');

    const r2 = valid(toggleDiscard(r1, 'B'));
    expect(r2.groups[0].coverPhotoId).toBe('B');

    const r3 = valid(toggleDiscard(r2, 'A'));
    expect(r3.groups[0].coverPhotoId).toBe('A');
    expect(groupSummary(r3)).toEqual(groupSummary(base));
  });

  it.each(MODES)('unmarks before discarding a marker (%s)', (mode) => {
    const base =
      mode === ENDS
        ? valid(newState(['A', 'B', 'M'], ENDS, ['M']))
        : valid(newState(['M', 'A', 'B'], STARTS, ['M']));

    const result = valid(toggleDiscard(base, 'M'));

    expect(result.photosById.M.role).toBe('discarded');
    expect(result.groups).toHaveLength(1);
    expect(result.groups[0].markerPhotoId).toBeNull();
    expect(result.groups[0].photoIds).toEqual(mode === ENDS ? ['A', 'B', 'M'] : ['M', 'A', 'B']);
    expect(result.groups[0].coverPhotoId).toBe('A');
  });

  it('is a no-op for an unknown photo', () => {
    const state = valid(newState(['A']));
    expect(valid(toggleDiscard(state, 'Z'))).toBe(state);
  });
});

describe('rotatePhoto', () => {
  it('wraps clockwise 0 -> 90 -> 180 -> 270 -> 0', () => {
    let state = valid(newState(['A']));
    expect(state.photosById.A.rotation).toBe(0);

    for (const expected of [90, 180, 270, 0] as const) {
      state = valid(rotatePhoto(state, 'A', 90));
      expect(state.photosById.A.rotation).toBe(expected);
    }
  });

  it('wraps counter-clockwise 0 -> 270 -> 180 -> 90 -> 0', () => {
    let state = valid(newState(['A']));
    for (const expected of [270, 180, 90, 0] as const) {
      state = valid(rotatePhoto(state, 'A', -90));
      expect(state.photosById.A.rotation).toBe(expected);
    }
  });

  it('is a no-op for an unknown photo', () => {
    const state = valid(newState(['A']));
    expect(valid(rotatePhoto(state, 'Z', 90))).toBe(state);
  });
});

describe('rotateGroupPhotos', () => {
  it('rotates only active photos, leaving discarded and marker photos untouched', () => {
    const base = valid(newState(['A', 'B', 'C', 'M'], ENDS, ['M']));
    const discarded = valid(toggleDiscard(base, 'B'));
    const groupId = discarded.groups[0].id;

    const rotated = valid(rotateGroupPhotos(discarded, groupId, 90));

    expect(rotated.photosById.A.rotation).toBe(90);
    expect(rotated.photosById.C.rotation).toBe(90);
    expect(rotated.photosById.B.rotation).toBe(0);
    expect(rotated.photosById.M.rotation).toBe(0);
  });

  it('is a no-op for an unknown group', () => {
    const state = valid(newState(['A']));
    expect(valid(rotateGroupPhotos(state, 'missing', 90))).toBe(state);
  });
});

/* -------------------------------------------------------------------------- */
/* 5. Step 3 reordering & cover                                               */
/* -------------------------------------------------------------------------- */

describe('setCoverPhoto', () => {
  it('moves the chosen active photo to index 0 and preserves relative order', () => {
    const base = valid(newState(['A', 'B', 'C', 'D']));
    const result = valid(setCoverPhoto(base, base.groups[0].id, 'C'));

    expect(result.groups[0].photoIds).toEqual(['C', 'A', 'B', 'D']);
    expect(result.groups[0].coverPhotoId).toBe('C');
  });

  it('moves an active photo ahead of a leading discarded photo', () => {
    const base = valid(newState(['X', 'A', 'B']));
    const discarded = valid(toggleDiscard(base, 'X'));
    expect(discarded.groups[0].photoIds).toEqual(['X', 'A', 'B']);

    const result = valid(setCoverPhoto(discarded, discarded.groups[0].id, 'B'));
    expect(result.groups[0].photoIds).toEqual(['B', 'X', 'A']);
    expect(result.groups[0].coverPhotoId).toBe('B');
  });

  it('is a no-op for discarded, marker, unknown photos and unknown groups', () => {
    const base = valid(newState(['A', 'B', 'M'], ENDS, ['M']));
    const discarded = valid(toggleDiscard(base, 'B'));
    const groupId = discarded.groups[0].id;

    expect(valid(setCoverPhoto(discarded, groupId, 'B'))).toBe(discarded);
    expect(valid(setCoverPhoto(discarded, groupId, 'M'))).toBe(discarded);
    expect(valid(setCoverPhoto(discarded, groupId, 'Z'))).toBe(discarded);
    expect(valid(setCoverPhoto(discarded, 'missing', 'A'))).toBe(discarded);
  });
});

describe('reorderGroupPhotos', () => {
  it('syncs the cover when another photo is moved to index 0', () => {
    const base = valid(newState(['A', 'B', 'C']));
    const result = valid(reorderGroupPhotos(base, base.groups[0].id, 2, 0));

    expect(result.groups[0].photoIds).toEqual(['C', 'A', 'B']);
    expect(result.groups[0].coverPhotoId).toBe('C');
  });

  it('syncs the cover when the current cover is moved away from index 0', () => {
    const base = valid(newState(['A', 'B', 'C']));
    const result = valid(reorderGroupPhotos(base, base.groups[0].id, 0, 2));

    expect(result.groups[0].photoIds).toEqual(['B', 'C', 'A']);
    expect(result.groups[0].coverPhotoId).toBe('B');
  });

  it('keeps the cover on the first active photo when a discarded photo lands at index 0', () => {
    const state = valid(toggleDiscard(newState(['A', 'B', 'C']), 'C'));
    const result = valid(reorderGroupPhotos(state, state.groups[0].id, 2, 0));

    expect(result.groups[0].photoIds).toEqual(['C', 'A', 'B']);
    expect(result.groups[0].coverPhotoId).toBe('A');
  });

  it('is a no-op for invalid indices or unknown groups', () => {
    const base = valid(newState(['A', 'B', 'C']));
    const groupId = base.groups[0].id;

    expect(valid(reorderGroupPhotos(base, groupId, -1, 0))).toBe(base);
    expect(valid(reorderGroupPhotos(base, groupId, 0, 3))).toBe(base);
    expect(valid(reorderGroupPhotos(base, groupId, 1, 1))).toBe(base);
    expect(valid(reorderGroupPhotos(base, 'missing', 0, 1))).toBe(base);
  });
});

/* -------------------------------------------------------------------------- */
/* 6. Boundary moves, merge, split, remove empty group                        */
/* -------------------------------------------------------------------------- */

function boundaryState(): GroupingState {
  return valid(
    manualState(
      ENDS,
      [photo('A'), photo('B'), photo('C'), photo('D'), photo('M1', { role: 'marker' }), photo('M2', { role: 'marker' })],
      [
        { id: 'g0', photoIds: ['A', 'B'], markerPhotoId: 'M1' },
        { id: 'g1', photoIds: ['C', 'D'], markerPhotoId: 'M2' },
      ],
    ),
  );
}

describe('moveBoundaryPhotoToPrev', () => {
  it('moves only the first boundary photo and keeps both markers intact', () => {
    const base = boundaryState();
    const result = valid(moveBoundaryPhotoToPrev(base, 'g1'));

    expect(result.groups[0]).toMatchObject({
      photoIds: ['A', 'B', 'C'],
      markerPhotoId: 'M1',
      coverPhotoId: 'A',
    });
    expect(result.groups[1]).toMatchObject({
      photoIds: ['D'],
      markerPhotoId: 'M2',
      coverPhotoId: 'D',
    });
  });

  it('is a no-op at the start of the batch and for an empty group', () => {
    const base = boundaryState();
    expect(valid(moveBoundaryPhotoToPrev(base, 'g0'))).toBe(base);

    const withEmpty = valid(
      manualState(
        ENDS,
        [photo('A'), photo('B'), photo('M1', { role: 'marker' }), photo('M2', { role: 'marker' })],
        [
          { id: 'g0', photoIds: ['A'], markerPhotoId: 'M1' },
          { id: 'g1', photoIds: [], markerPhotoId: 'M2' },
          { id: 'g2', photoIds: ['B'], markerPhotoId: null },
        ],
      ),
    );
    expect(getActivePhotoIds(withEmpty.groups[1], withEmpty.photosById)).toEqual([]);
    expect(valid(moveBoundaryPhotoToPrev(withEmpty, 'g1'))).toBe(withEmpty);
  });
});

describe('moveBoundaryPhotoToNext', () => {
  it('moves only the last boundary photo and keeps both markers intact', () => {
    const base = boundaryState();
    const result = valid(moveBoundaryPhotoToNext(base, 'g0'));

    expect(result.groups[0]).toMatchObject({
      photoIds: ['A'],
      markerPhotoId: 'M1',
      coverPhotoId: 'A',
    });
    expect(result.groups[1]).toMatchObject({
      photoIds: ['B', 'C', 'D'],
      markerPhotoId: 'M2',
      coverPhotoId: 'B',
    });
  });

  it('is a no-op at the end of the batch and for an empty group', () => {
    const base = boundaryState();
    expect(valid(moveBoundaryPhotoToNext(base, 'g1'))).toBe(base);

    const withEmpty = valid(
      manualState(
        ENDS,
        [photo('A'), photo('B'), photo('M1', { role: 'marker' }), photo('M2', { role: 'marker' })],
        [
          { id: 'g0', photoIds: ['A'], markerPhotoId: 'M1' },
          { id: 'g1', photoIds: [], markerPhotoId: 'M2' },
          { id: 'g2', photoIds: ['B'], markerPhotoId: null },
        ],
      ),
    );
    expect(valid(moveBoundaryPhotoToNext(withEmpty, 'g1'))).toBe(withEmpty);
  });
});

describe('mergeWithPreviousGroup', () => {
  it('inherits the current marker when the previous group has none', () => {
    const base = valid(
      manualState(
        ENDS,
        [photo('A'), photo('B'), photo('C'), photo('M', { role: 'marker' })],
        [
          { id: 'g0', photoIds: ['A', 'B'], markerPhotoId: null, sku: 'PREV' },
          { id: 'g1', photoIds: ['C'], markerPhotoId: 'M', sku: 'CURR' },
        ],
      ),
    );

    const { state, demotedMarkerPhotoId } = mergeWithPreviousGroup(base, 'g1');
    valid(state);

    expect(demotedMarkerPhotoId).toBeNull();
    expect(state.groups).toHaveLength(1);
    expect(state.groups[0].photoIds).toEqual(['A', 'B', 'C']);
    expect(state.groups[0].markerPhotoId).toBe('M');
    expect(state.groups[0].sku).toBe('PREV');
    expect(state.photosById.M.role).toBe('marker');
  });

  it('keeps the previous marker and demotes the current marker with 100% conservation', () => {
    const base = valid(
      manualState(
        ENDS,
        [photo('A'), photo('B'), photo('M1', { role: 'marker' }), photo('M2', { role: 'marker' })],
        [
          { id: 'g0', photoIds: ['A'], markerPhotoId: 'M1', sku: 'PREV' },
          { id: 'g1', photoIds: ['B'], markerPhotoId: 'M2', sku: 'CURR' },
        ],
      ),
    );

    const { state, demotedMarkerPhotoId } = mergeWithPreviousGroup(base, 'g1');
    valid(state);

    expect(demotedMarkerPhotoId).toBe('M2');
    expect(state.groups).toHaveLength(1);
    expect(state.groups[0].photoIds).toEqual(['A', 'B', 'M2']);
    expect(state.groups[0].markerPhotoId).toBe('M1');
    expect(state.groups[0].sku).toBe('PREV');
    expect(state.photosById.M1.role).toBe('marker');
    expect(state.photosById.M2.role).toBe('discarded');
    expect(groupIdsInFrozenOrder(state)).toEqual(['A', 'B', 'M1', 'M2']);
  });

  it('keeps the previous marker when the current group has none', () => {
    const base = valid(
      manualState(
        ENDS,
        [photo('A'), photo('B'), photo('M1', { role: 'marker' })],
        [
          { id: 'g0', photoIds: ['A'], markerPhotoId: 'M1' },
          { id: 'g1', photoIds: ['B'], markerPhotoId: null },
        ],
      ),
    );

    const { state, demotedMarkerPhotoId } = mergeWithPreviousGroup(base, 'g1');
    valid(state);

    expect(demotedMarkerPhotoId).toBeNull();
    expect(state.groups[0].photoIds).toEqual(['A', 'B']);
    expect(state.groups[0].markerPhotoId).toBe('M1');
  });

  it('is a no-op for the first group', () => {
    const base = boundaryState();
    const result = mergeWithPreviousGroup(base, 'g0');
    valid(result.state);
    expect(result.state).toBe(base);
    expect(result.demotedMarkerPhotoId).toBeNull();
  });
});

describe('splitGroupBeforePhoto', () => {
  it('splits before a non-first photo and keeps the marker on the right in marker-ends-item', () => {
    const base = valid(
      manualState(
        ENDS,
        [photo('A'), photo('B'), photo('M', { role: 'marker' })],
        [{ id: 'g0', photoIds: ['A', 'B'], markerPhotoId: 'M' }],
      ),
    );

    const split = valid(splitGroupBeforePhoto(base, 'g0', 'B', idGen()));
    expect(canonicalGroups(split)).toEqual([
      { photoIds: ['A'], markerPhotoId: null },
      { photoIds: ['B'], markerPhotoId: 'M' },
    ]);
  });

  it('splits before a non-first photo and keeps the marker on the left in marker-starts-item', () => {
    const base = valid(
      manualState(
        STARTS,
        [photo('A'), photo('B'), photo('M', { role: 'marker' })],
        [{ id: 'g0', photoIds: ['A', 'B'], markerPhotoId: 'M' }],
      ),
    );

    const split = valid(splitGroupBeforePhoto(base, 'g0', 'B', idGen()));
    expect(canonicalGroups(split)).toEqual([
      { photoIds: ['A'], markerPhotoId: 'M' },
      { photoIds: ['B'], markerPhotoId: null },
    ]);
  });

  it('is a no-op at k === 0 and must not merge with the previous group', () => {
    const state = valid(
      manualState(
        ENDS,
        [photo('A'), photo('B'), photo('C'), photo('D')],
        [
          { id: 'g0', photoIds: ['A', 'B'], markerPhotoId: null },
          { id: 'g1', photoIds: ['C', 'D'], markerPhotoId: null },
        ],
      ),
    );

    const result = valid(splitGroupBeforePhoto(state, 'g1', 'C', idGen()));
    expect(result).toBe(state);
    expect(result.groups).toHaveLength(2);
    expect(result.groups[1].photoIds).toEqual(['C', 'D']);
  });

  it('is a no-op for an unknown group or photo', () => {
    const state = valid(newState(['A', 'B']));
    const groupId = state.groups[0].id;
    expect(valid(splitGroupBeforePhoto(state, 'missing', 'B', idGen()))).toBe(state);
    expect(valid(splitGroupBeforePhoto(state, groupId, 'Z', idGen()))).toBe(state);
  });
});

describe('removeEmptyGroup', () => {
  it('refuses a non-empty group', () => {
    const state = valid(
      manualState(
        ENDS,
        [photo('A'), photo('B')],
        [
          { id: 'g0', photoIds: ['A'], markerPhotoId: null },
          { id: 'g1', photoIds: ['B'], markerPhotoId: null },
        ],
      ),
    );

    const { state: result, demotedMarkerPhotoId } = removeEmptyGroup(state, 'g1');
    valid(result);
    expect(result).toBe(state);
    expect(demotedMarkerPhotoId).toBeNull();
  });

  it('refuses to remove a group when it is the only group', () => {
    const state = valid(
      manualState(
        ENDS,
        [photo('A', { role: 'discarded' })],
        [{ id: 'g0', photoIds: ['A'], markerPhotoId: null }],
      ),
    );

    expect(getActivePhotoIds(state.groups[0], state.photosById)).toEqual([]);
    const { state: result } = removeEmptyGroup(state, 'g0');
    valid(result);
    expect(result).toBe(state);
  });

  it('migrates discarded photos into the previous neighbor and preserves order', () => {
    const state = valid(
      manualState(
        ENDS,
        [
          photo('A'),
          photo('C', { role: 'discarded' }),
          photo('M1', { role: 'marker' }),
        ],
        [
          { id: 'g0', photoIds: ['A'], markerPhotoId: 'M1', sku: 'KEEP' },
          { id: 'g1', photoIds: ['C'], markerPhotoId: null },
        ],
      ),
    );

    const { state: result, demotedMarkerPhotoId } = removeEmptyGroup(state, 'g1');
    valid(result);

    expect(demotedMarkerPhotoId).toBeNull();
    expect(result.groups).toHaveLength(1);
    expect(result.groups[0].photoIds).toEqual(['A', 'C']);
    expect(result.groups[0].markerPhotoId).toBe('M1');
    expect(result.groups[0].coverPhotoId).toBe('A');
    expect(result.groups[0].sku).toBe('KEEP');
    expect(result.photosById.C.role).toBe('discarded');
    expect(groupIdsInFrozenOrder(result)).toEqual(['A', 'C', 'M1']);
  });

  it('demotes an orphan marker into the previous neighbor when it already has a marker', () => {
    const state = valid(
      manualState(
        ENDS,
        [
          photo('A'),
          photo('C', { role: 'discarded' }),
          photo('M1', { role: 'marker' }),
          photo('M2', { role: 'marker' }),
        ],
        [
          { id: 'g0', photoIds: ['A'], markerPhotoId: 'M1' },
          { id: 'g1', photoIds: ['C'], markerPhotoId: 'M2' },
        ],
      ),
    );

    const { state: result, demotedMarkerPhotoId } = removeEmptyGroup(state, 'g1');
    valid(result);

    expect(demotedMarkerPhotoId).toBe('M2');
    expect(result.groups).toHaveLength(1);
    expect(result.groups[0].photoIds).toEqual(['A', 'C', 'M2']);
    expect(result.groups[0].markerPhotoId).toBe('M1');
    expect(result.photosById.M2.role).toBe('discarded');
    expect(groupIdsInFrozenOrder(result)).toEqual(['A', 'C', 'M1', 'M2']);
  });

  it('inherits the orphan marker into the previous neighbor when it has no marker', () => {
    const state = valid(
      manualState(
        ENDS,
        [
          photo('A'),
          photo('C', { role: 'discarded' }),
          photo('M2', { role: 'marker' }),
        ],
        [
          { id: 'g0', photoIds: ['A'], markerPhotoId: null },
          { id: 'g1', photoIds: ['C'], markerPhotoId: 'M2' },
        ],
      ),
    );

    const { state: result, demotedMarkerPhotoId } = removeEmptyGroup(state, 'g1');
    valid(result);

    expect(demotedMarkerPhotoId).toBeNull();
    expect(result.groups).toHaveLength(1);
    expect(result.groups[0].photoIds).toEqual(['A', 'C']);
    expect(result.groups[0].markerPhotoId).toBe('M2');
    expect(result.photosById.M2.role).toBe('marker');
    expect(result.groups[0].coverPhotoId).toBe('A');
  });

  it('migrates into the next neighbor when removing group 0', () => {
    const state = valid(
      manualState(
        ENDS,
        [
          photo('C', { role: 'discarded' }),
          photo('A'),
          photo('M1', { role: 'marker' }),
        ],
        [
          { id: 'g0', photoIds: ['C'], markerPhotoId: null },
          { id: 'g1', photoIds: ['A'], markerPhotoId: 'M1' },
        ],
      ),
    );

    const { state: result, demotedMarkerPhotoId } = removeEmptyGroup(state, 'g0');
    valid(result);

    expect(demotedMarkerPhotoId).toBeNull();
    expect(result.groups).toHaveLength(1);
    expect(result.groups[0].photoIds).toEqual(['C', 'A']);
    expect(result.groups[0].markerPhotoId).toBe('M1');
    expect(result.groups[0].coverPhotoId).toBe('A');
  });

  it('demotes an orphan marker while removing group 0 into a marked next neighbor', () => {
    const state = valid(
      manualState(
        ENDS,
        [
          photo('C', { role: 'discarded' }),
          photo('A'),
          photo('M1', { role: 'marker' }),
          photo('M2', { role: 'marker' }),
        ],
        [
          { id: 'g0', photoIds: ['C'], markerPhotoId: 'M2' },
          { id: 'g1', photoIds: ['A'], markerPhotoId: 'M1' },
        ],
      ),
    );

    const { state: result, demotedMarkerPhotoId } = removeEmptyGroup(state, 'g0');
    valid(result);

    expect(demotedMarkerPhotoId).toBe('M2');
    expect(result.groups).toHaveLength(1);
    expect(result.groups[0].photoIds).toEqual(['M2', 'C', 'A']);
    expect(result.groups[0].markerPhotoId).toBe('M1');
    expect(result.photosById.M2.role).toBe('discarded');
    expect(result.groups[0].coverPhotoId).toBe('A');
    expect(groupIdsInFrozenOrder(result)).toEqual(['A', 'C', 'M1', 'M2']);
  });
});

/* -------------------------------------------------------------------------- */
/* 7. switchSplitMode                                                        */
/* -------------------------------------------------------------------------- */

describe('switchSplitMode', () => {
  it('carries SKU and aspect overrides through Pass 1 marker anchoring', () => {
    const base = valid(
      manualState(
        ENDS,
        [
          photo('A'),
          photo('B'),
          photo('C'),
          photo('D'),
          photo('M1', { role: 'marker' }),
          photo('M2', { role: 'marker' }),
        ],
        [
          {
            id: 'g0',
            photoIds: ['A', 'B'],
            markerPhotoId: 'M1',
            sku: 'SKU-M1',
            aspectOverride: '3:4',
            aspectScopeOverride: 'all',
          },
          {
            id: 'g1',
            photoIds: ['C', 'D'],
            markerPhotoId: 'M2',
            sku: 'SKU-M2',
            aspectOverride: '1:1',
            aspectScopeOverride: 'cover-only',
          },
        ],
      ),
    );

    const oldFlattenOrder = flattenGroupsForGrid(base).map((row) => row.photoId);
    const switched = valid(switchSplitMode(base, STARTS, idGen()));

    expect(switched.splitMode).toBe(STARTS);
    expect(switched.photosById.M1.role).toBe('marker');
    expect(switched.photosById.M2.role).toBe('marker');
    expect(flattenGroupsForGrid(switched).map((row) => row.photoId)).toEqual(oldFlattenOrder);

    expect(
      switched.groups.map((group) => ({
        photoIds: group.photoIds,
        markerPhotoId: group.markerPhotoId,
        sku: group.sku,
        aspectOverride: group.aspectOverride,
        aspectScopeOverride: group.aspectScopeOverride,
      })),
    ).toEqual([
      {
        photoIds: ['A', 'B'],
        markerPhotoId: null,
        sku: '',
        aspectOverride: null,
        aspectScopeOverride: null,
      },
      {
        photoIds: ['C', 'D'],
        markerPhotoId: 'M1',
        sku: 'SKU-M1',
        aspectOverride: '3:4',
        aspectScopeOverride: 'all',
      },
      {
        photoIds: [],
        markerPhotoId: 'M2',
        sku: 'SKU-M2',
        aspectOverride: '1:1',
        aspectScopeOverride: 'cover-only',
      },
    ]);

    const skus = switched.groups.map((group) => group.sku).filter((sku) => sku !== '');
    expect(new Set(skus).size).toBe(skus.length);
  });

  it('carries metadata through Pass 2 by choosing the maximum photoIds overlap', () => {
    const base = valid(
      manualState(
        ENDS,
        [photo('A'), photo('B'), photo('C'), photo('D'), photo('E')],
        [
          { id: 'g0', photoIds: ['A'], markerPhotoId: null, sku: 'SMALL' },
          {
            id: 'g1',
            photoIds: ['B', 'C', 'D'],
            markerPhotoId: null,
            sku: 'BIG',
            aspectOverride: '3:4',
            aspectScopeOverride: 'cover-only',
          },
          { id: 'g2', photoIds: ['E'], markerPhotoId: null, sku: 'TINY' },
        ],
      ),
    );

    const switched = valid(switchSplitMode(base, STARTS, idGen()));

    // No markers -> the new mode collapses everything into one group.
    expect(switched.groups).toHaveLength(1);
    expect(switched.groups[0].photoIds).toEqual(['A', 'B', 'C', 'D', 'E']);
    expect(switched.groups[0].markerPhotoId).toBeNull();

    // The 3-photo overlap wins; the 1-photo groups must not steal its SKU.
    expect(switched.groups[0].sku).toBe('BIG');
    expect(switched.groups[0].aspectOverride).toBe('3:4');
    expect(switched.groups[0].aspectScopeOverride).toBe('cover-only');
    expect(switched.groups.some((group) => group.sku === 'SMALL')).toBe(false);
    expect(switched.groups.some((group) => group.sku === 'TINY')).toBe(false);
    expect(switched.groups[0].coverPhotoId).toBe('A');
  });

  it('never duplicates an old group SKU through Pass 2', () => {
    const base = valid(
      manualState(
        ENDS,
        [photo('A'), photo('B'), photo('C'), photo('D')],
        [
          { id: 'g0', photoIds: ['A', 'B'], markerPhotoId: null, sku: 'AA' },
          { id: 'g1', photoIds: ['C', 'D'], markerPhotoId: null, sku: 'BB' },
        ],
      ),
    );

    const switched = valid(switchSplitMode(base, STARTS, idGen()));
    const skus = switched.groups.map((group) => group.sku).filter((sku) => sku !== '');

    expect(skus).toEqual(['AA']);
    expect(new Set(skus).size).toBe(skus.length);
  });

  it('is a no-op when the split mode is unchanged', () => {
    const base = valid(newState(['A', 'B']));
    expect(valid(switchSplitMode(base, ENDS, idGen()))).toBe(base);
  });

  it('switches the mode of an empty batch without creating groups', () => {
    const empty = valid(createInitialGroupingState([], ENDS, idGen()));
    const switched = valid(switchSplitMode(empty, STARTS, idGen()));

    expect(switched.groups).toEqual([]);
    expect(switched.photosById).toEqual({});
    expect(switched.splitMode).toBe(STARTS);
  });

  it('round-trips marker-ends-item -> marker-starts-item -> marker-ends-item', () => {
    const base = valid(newState(['A', 'B', 'M', 'C', 'D'], ENDS, ['M']));
    const toStarts = valid(switchSplitMode(base, STARTS, idGen()));
    const back = valid(switchSplitMode(toStarts, ENDS, idGen()));

    expect(back.splitMode).toBe(ENDS);
    expect(canonicalGroups(back)).toEqual(canonicalGroups(base));
    expect(flattenGroupsForGrid(back).map((row) => row.photoId)).toEqual(
      flattenGroupsForGrid(base).map((row) => row.photoId),
    );
  });
});

/* -------------------------------------------------------------------------- */
/* Cross-cutting invariant sweep                                              */
/* -------------------------------------------------------------------------- */

describe('invariant sweep', () => {
  it('keeps every invariant after each step of a long mixed sequence', () => {
    let state = valid(newState(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']));

    state = valid(toggleMarker(state, 'C', idGen()));
    state = valid(toggleMarker(state, 'F', idGen()));
    expect(state.groups).toHaveLength(3);

    state = valid(toggleManualBreak(state, state.groups[0].photoIds[1], idGen()));
    expect(state.groups).toHaveLength(4);

    state = valid(toggleDiscard(state, 'A'));
    state = valid(rotatePhoto(state, 'B', 90));
    state = valid(rotateGroupPhotos(state, state.groups[1].id, 90));
    state = valid(setCoverPhoto(state, state.groups[1].id, 'B'));
    state = valid(reorderGroupPhotos(state, state.groups[2].id, 0, 1));
    state = valid(moveBoundaryPhotoToNext(state, state.groups[2].id));
    state = valid(moveBoundaryPhotoToPrev(state, state.groups[3].id));
    state = valid(mergeWithPreviousGroup(state, state.groups[2].id).state);
    state = valid(removeEmptyGroup(state, state.groups[0].id).state);

    state = valid(switchSplitMode(state, STARTS, idGen()));
    state = valid(switchSplitMode(state, ENDS, idGen()));
    state = valid(toggleDiscard(state, 'H'));

    expect(groupIdsInFrozenOrder(state)).not.toBeNull();
  });
});
