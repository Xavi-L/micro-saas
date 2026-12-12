/**
 * Canonical grouping state machine (see docs/goal1-demo/04 §2).
 *
 * Every function is pure: it receives a GroupingState and returns a new one.
 * After every operation the three global invariants hold:
 *   1. Every photosById id appears exactly once across all groups.
 *   2. A group's markerPhotoId always has role 'marker'; photoIds never hold markers.
 *   3. coverPhotoId === first active id in photoIds (or null when none).
 *
 * Pure TypeScript — no DOM or React imports.
 */
import type {
  FlattenedGridPhoto,
  GroupingState,
  ItemGroup,
  PhotoAsset,
  RotationDeg,
  SplitMode,
} from './types';

let fallbackIdCounter = 0;

/** DOM-free default unique id generator. */
function defaultIdGenerator(): string {
  fallbackIdCounter += 1;
  return `group_${fallbackIdCounter}`;
}

export type IdGenerator = () => string;

/** Returns the ids of photos in a group whose role is 'active', preserving order. */
export function getActivePhotoIds(
  group: ItemGroup,
  photosById: Record<string, PhotoAsset>,
): string[] {
  return group.photoIds.filter((id) => photosById[id]?.role === 'active');
}

function firstActiveId(
  photoIds: ReadonlyArray<string>,
  photosById: Record<string, PhotoAsset>,
): string | null {
  for (const id of photoIds) {
    if (photosById[id]?.role === 'active') return id;
  }
  return null;
}

/** Ensures coverPhotoId equals the first active photo in photoIds (or null). */
function normalizeGroup(
  group: ItemGroup,
  photosById: Record<string, PhotoAsset>,
): ItemGroup {
  const coverPhotoId = firstActiveId(group.photoIds, photosById);
  if (group.coverPhotoId === coverPhotoId) return group;
  return { ...group, coverPhotoId };
}

function normalizeGroups(
  groups: ItemGroup[],
  photosById: Record<string, PhotoAsset>,
): ItemGroup[] {
  return groups.map((group) => normalizeGroup(group, photosById));
}

function setPhotoRole(
  photosById: Record<string, PhotoAsset>,
  photoId: string,
  role: PhotoAsset['role'],
): Record<string, PhotoAsset> {
  const photo = photosById[photoId];
  if (!photo || photo.role === role) return photosById;
  return { ...photosById, [photoId]: { ...photo, role } };
}

function normalizeRotation(value: number): RotationDeg {
  const wrapped = ((value % 360) + 360) % 360;
  return wrapped as RotationDeg;
}

function makeFreshGroup(
  idGenerator: IdGenerator,
  photoIds: string[],
  markerPhotoId: string | null,
): ItemGroup {
  return {
    id: idGenerator(),
    sku: '',
    photoIds: [...photoIds],
    markerPhotoId,
    coverPhotoId: null,
    aspectOverride: null,
    aspectScopeOverride: null,
  };
}

/* -------------------------------------------------------------------------- */
/* Construction & flattening                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Builds canonical groups from an ordered photo id stream. Markers close
 * (`marker-ends-item`) or open (`marker-starts-item`) each item, so all three
 * global invariants hold for the produced groups.
 */
function buildGroupsFromOrderedIds(
  orderedIds: ReadonlyArray<string>,
  photosById: Record<string, PhotoAsset>,
  splitMode: SplitMode,
  idGenerator: IdGenerator,
): ItemGroup[] {
  const rebuilt: ItemGroup[] = [];

  if (splitMode === 'marker-ends-item') {
    let accumulator: string[] = [];
    for (const id of orderedIds) {
      if (photosById[id]?.role === 'marker') {
        rebuilt.push(makeFreshGroup(idGenerator, accumulator, id));
        accumulator = [];
      } else {
        accumulator.push(id);
      }
    }
    if (accumulator.length > 0 || rebuilt.length === 0) {
      rebuilt.push(makeFreshGroup(idGenerator, accumulator, null));
    }
    return rebuilt;
  }

  let current: ItemGroup | null = null;
  for (const id of orderedIds) {
    if (photosById[id]?.role === 'marker') {
      current = makeFreshGroup(idGenerator, [], id);
      rebuilt.push(current);
    } else {
      if (current === null) {
        current = makeFreshGroup(idGenerator, [], null);
        rebuilt.push(current);
      }
      current.photoIds.push(id);
    }
  }
  if (rebuilt.length === 0) {
    rebuilt.push(makeFreshGroup(idGenerator, [], null));
  }
  return rebuilt;
}

export function createInitialGroupingState(
  orderedPhotos: ReadonlyArray<PhotoAsset>,
  splitMode: SplitMode = 'marker-ends-item',
  idGenerator: IdGenerator = defaultIdGenerator,
): GroupingState {
  const photosById: Record<string, PhotoAsset> = {};
  for (const photo of orderedPhotos) {
    photosById[photo.id] = photo;
  }

  // Split canonical items immediately when the ordered stream already carries
  // marker photos, so invariants 1–3 hold before any user interaction.
  const groups =
    orderedPhotos.length > 0
      ? normalizeGroups(
          buildGroupsFromOrderedIds(
            orderedPhotos.map((photo) => photo.id),
            photosById,
            splitMode,
            idGenerator,
          ),
          photosById,
        )
      : [];

  return { photosById, groups, splitMode };
}

export function flattenGroupsForGrid(state: GroupingState): FlattenedGridPhoto[] {
  const { groups, photosById, splitMode } = state;
  const rows: FlattenedGridPhoto[] = [];

  groups.forEach((group, groupIndex) => {
    const manualBreakAtBoundary =
      groupIndex > 0 &&
      (splitMode === 'marker-ends-item'
        ? groups[groupIndex - 1].markerPhotoId === null
        : group.markerPhotoId === null);

    const activeIndexById = new Map<string, number>();
    let activeCounter = 0;
    group.photoIds.forEach((id) => {
      if (photosById[id]?.role === 'active') {
        activeIndexById.set(id, activeCounter);
        activeCounter += 1;
      }
    });

    const photoRows: FlattenedGridPhoto[] = group.photoIds.map((id, indexInGroup) => ({
      photoId: id,
      groupId: group.id,
      groupIndex,
      isMarker: false,
      indexInGroup,
      activeIndexInGroup: activeIndexById.get(id) ?? null,
      isManualBreakBefore: false,
    }));

    const markerRow: FlattenedGridPhoto | null =
      group.markerPhotoId === null
        ? null
        : {
            photoId: group.markerPhotoId,
            groupId: group.id,
            groupIndex,
            isMarker: true,
            indexInGroup: -1,
            activeIndexInGroup: null,
            isManualBreakBefore: false,
          };

    const startIndex = rows.length;
    if (splitMode === 'marker-starts-item') {
      if (markerRow) rows.push(markerRow);
      rows.push(...photoRows);
    } else {
      rows.push(...photoRows);
      if (markerRow) rows.push(markerRow);
    }

    if (manualBreakAtBoundary && rows.length > startIndex) {
      rows[startIndex] = { ...rows[startIndex], isManualBreakBefore: true };
    }
  });

  return rows;
}

/* -------------------------------------------------------------------------- */
/* Marker toggling                                                            */
/* -------------------------------------------------------------------------- */

function markAsMarker(
  state: GroupingState,
  photoId: string,
  idGenerator: IdGenerator,
): GroupingState {
  const groupIndex = state.groups.findIndex((group) => group.photoIds.includes(photoId));
  if (groupIndex < 0) return state;

  const group = state.groups[groupIndex];
  const k = group.photoIds.indexOf(photoId);
  const before = group.photoIds.slice(0, k);
  const after = group.photoIds.slice(k + 1);
  const oldMarker = group.markerPhotoId;
  const photosById = setPhotoRole(state.photosById, photoId, 'marker');
  const groups = state.groups.slice();

  if (state.splitMode === 'marker-ends-item') {
    if (after.length === 0 && oldMarker === null) {
      groups[groupIndex] = normalizeGroup(
        { ...group, photoIds: before, markerPhotoId: photoId },
        photosById,
      );
    } else {
      const left = normalizeGroup(
        { ...group, photoIds: before, markerPhotoId: photoId },
        photosById,
      );
      const right = normalizeGroup(
        makeFreshGroup(idGenerator, after, oldMarker),
        photosById,
      );
      groups.splice(groupIndex, 1, left, right);
    }
  } else {
    if (before.length === 0 && oldMarker === null) {
      groups[groupIndex] = normalizeGroup(
        { ...group, photoIds: after, markerPhotoId: photoId },
        photosById,
      );
    } else {
      const left = normalizeGroup(
        { ...group, photoIds: before, markerPhotoId: oldMarker },
        photosById,
      );
      const right = normalizeGroup(
        makeFreshGroup(idGenerator, after, photoId),
        photosById,
      );
      groups.splice(groupIndex, 1, left, right);
    }
  }

  return { ...state, photosById, groups };
}

function unmarkMarker(state: GroupingState, photoId: string): GroupingState {
  const groupIndex = state.groups.findIndex((group) => group.markerPhotoId === photoId);
  if (groupIndex < 0) return state;

  const group = state.groups[groupIndex];
  const photosById = setPhotoRole(state.photosById, photoId, 'active');
  const groups = state.groups.slice();

  if (state.splitMode === 'marker-ends-item') {
    const next = state.groups[groupIndex + 1];
    if (next) {
      const merged = normalizeGroup(
        {
          ...group,
          photoIds: [...group.photoIds, photoId, ...next.photoIds],
          markerPhotoId: next.markerPhotoId,
        },
        photosById,
      );
      groups.splice(groupIndex, 2, merged);
    } else {
      groups[groupIndex] = normalizeGroup(
        { ...group, photoIds: [...group.photoIds, photoId], markerPhotoId: null },
        photosById,
      );
    }
  } else {
    const previous = state.groups[groupIndex - 1];
    if (previous) {
      const merged = normalizeGroup(
        {
          ...previous,
          photoIds: [...previous.photoIds, photoId, ...group.photoIds],
        },
        photosById,
      );
      groups.splice(groupIndex - 1, 2, merged);
    } else {
      groups[groupIndex] = normalizeGroup(
        { ...group, photoIds: [photoId, ...group.photoIds], markerPhotoId: null },
        photosById,
      );
    }
  }

  return { ...state, photosById, groups };
}

export function toggleMarker(
  state: GroupingState,
  photoId: string,
  idGenerator: IdGenerator = defaultIdGenerator,
): GroupingState {
  const photo = state.photosById[photoId];
  if (!photo) return state;
  if (photo.role === 'marker') return unmarkMarker(state, photoId);
  return markAsMarker(state, photoId, idGenerator);
}

/* -------------------------------------------------------------------------- */
/* Manual breaks                                                              */
/* -------------------------------------------------------------------------- */

/** Splits a group before photoIds[k] without excluding any photo. */
function splitGroupAt(
  state: GroupingState,
  groupIndex: number,
  k: number,
  idGenerator: IdGenerator,
): GroupingState {
  const group = state.groups[groupIndex];
  const before = group.photoIds.slice(0, k);
  const after = group.photoIds.slice(k);
  const groups = state.groups.slice();

  if (state.splitMode === 'marker-ends-item') {
    const left = normalizeGroup(
      { ...group, photoIds: before, markerPhotoId: null },
      state.photosById,
    );
    const right = normalizeGroup(
      makeFreshGroup(idGenerator, after, group.markerPhotoId),
      state.photosById,
    );
    groups.splice(groupIndex, 1, left, right);
  } else {
    const left = normalizeGroup(
      { ...group, photoIds: before, markerPhotoId: group.markerPhotoId },
      state.photosById,
    );
    const right = normalizeGroup(
      makeFreshGroup(idGenerator, after, null),
      state.photosById,
    );
    groups.splice(groupIndex, 1, left, right);
  }

  return { ...state, groups };
}

export function toggleManualBreak(
  state: GroupingState,
  photoId: string,
  idGenerator: IdGenerator = defaultIdGenerator,
): GroupingState {
  const groupIndex = state.groups.findIndex((group) => group.photoIds.includes(photoId));
  if (groupIndex < 0) return state;

  const group = state.groups[groupIndex];
  const k = group.photoIds.indexOf(photoId);

  if (k > 0) return splitGroupAt(state, groupIndex, k, idGenerator);

  if (k === 0 && groupIndex > 0) {
    const previous = state.groups[groupIndex - 1];
    const blocked =
      state.splitMode === 'marker-ends-item'
        ? previous.markerPhotoId !== null
        : group.markerPhotoId !== null;
    if (blocked) return state;

    const groups = state.groups.slice();
    if (state.splitMode === 'marker-ends-item') {
      const merged = normalizeGroup(
        {
          ...previous,
          photoIds: [...previous.photoIds, ...group.photoIds],
          markerPhotoId: group.markerPhotoId,
        },
        state.photosById,
      );
      groups.splice(groupIndex - 1, 2, merged);
    } else {
      const merged = normalizeGroup(
        { ...previous, photoIds: [...previous.photoIds, ...group.photoIds] },
        state.photosById,
      );
      groups.splice(groupIndex - 1, 2, merged);
    }
    return { ...state, groups };
  }

  return state;
}

/* -------------------------------------------------------------------------- */
/* Discard, rotation & cover                                                  */
/* -------------------------------------------------------------------------- */

export function toggleDiscard(state: GroupingState, photoId: string): GroupingState {
  const photo = state.photosById[photoId];
  if (!photo) return state;

  let working = state;
  if (working.photosById[photoId].role === 'marker') {
    working = unmarkMarker(working, photoId);
  }

  const current = working.photosById[photoId];
  if (!current) return state;

  const nextRole = current.role === 'discarded' ? 'active' : 'discarded';
  const photosById = setPhotoRole(working.photosById, photoId, nextRole);
  return { ...working, photosById, groups: normalizeGroups(working.groups, photosById) };
}

export function rotatePhoto(
  state: GroupingState,
  photoId: string,
  delta: 90 | -90,
): GroupingState {
  const photo = state.photosById[photoId];
  if (!photo) return state;
  const rotation = normalizeRotation(photo.rotation + delta);
  if (rotation === photo.rotation) return state;
  return {
    ...state,
    photosById: { ...state.photosById, [photoId]: { ...photo, rotation } },
  };
}

export function rotateGroupPhotos(
  state: GroupingState,
  groupId: string,
  delta: 90 | -90,
): GroupingState {
  const group = state.groups.find((candidate) => candidate.id === groupId);
  if (!group) return state;

  let photosById = state.photosById;
  for (const id of group.photoIds) {
    const photo = photosById[id];
    // Only active photos are exported and therefore rotated; discarded photos
    // keep their rotation untouched.
    if (!photo || photo.role !== 'active') continue;
    const rotation = normalizeRotation(photo.rotation + delta);
    if (rotation === photo.rotation) continue;
    if (photosById === state.photosById) photosById = { ...photosById };
    photosById[id] = { ...photo, rotation };
  }

  if (photosById === state.photosById) return state;
  return { ...state, photosById };
}

export function setCoverPhoto(
  state: GroupingState,
  groupId: string,
  photoId: string,
): GroupingState {
  const groupIndex = state.groups.findIndex((group) => group.id === groupId);
  if (groupIndex < 0) return state;
  if (state.photosById[photoId]?.role !== 'active') return state;

  const group = state.groups[groupIndex];
  const k = group.photoIds.indexOf(photoId);
  if (k < 0) return state;

  const photoIds = [photoId, ...group.photoIds.slice(0, k), ...group.photoIds.slice(k + 1)];
  const groups = state.groups.slice();
  groups[groupIndex] = { ...group, photoIds, coverPhotoId: photoId };
  return { ...state, groups };
}

export function reorderGroupPhotos(
  state: GroupingState,
  groupId: string,
  fromIndex: number,
  toIndex: number,
): GroupingState {
  const groupIndex = state.groups.findIndex((group) => group.id === groupId);
  if (groupIndex < 0) return state;

  const group = state.groups[groupIndex];
  const length = group.photoIds.length;
  if (
    fromIndex < 0 ||
    fromIndex >= length ||
    toIndex < 0 ||
    toIndex >= length ||
    fromIndex === toIndex
  ) {
    return state;
  }

  const photoIds = group.photoIds.slice();
  const [moved] = photoIds.splice(fromIndex, 1);
  photoIds.splice(toIndex, 0, moved);

  const groups = state.groups.slice();
  groups[groupIndex] = normalizeGroup({ ...group, photoIds }, state.photosById);
  return { ...state, groups };
}

/* -------------------------------------------------------------------------- */
/* Boundary moves                                                             */
/* -------------------------------------------------------------------------- */

export function moveBoundaryPhotoToPrev(state: GroupingState, groupId: string): GroupingState {
  const groupIndex = state.groups.findIndex((group) => group.id === groupId);
  if (groupIndex <= 0) return state;

  const group = state.groups[groupIndex];
  if (group.photoIds.length === 0) return state;

  const previous = state.groups[groupIndex - 1];
  const [moved, ...rest] = group.photoIds;
  const groups = state.groups.slice();
  groups[groupIndex - 1] = normalizeGroup(
    { ...previous, photoIds: [...previous.photoIds, moved] },
    state.photosById,
  );
  groups[groupIndex] = normalizeGroup({ ...group, photoIds: rest }, state.photosById);
  return { ...state, groups };
}

export function moveBoundaryPhotoToNext(state: GroupingState, groupId: string): GroupingState {
  const groupIndex = state.groups.findIndex((group) => group.id === groupId);
  if (groupIndex < 0 || groupIndex >= state.groups.length - 1) return state;

  const group = state.groups[groupIndex];
  if (group.photoIds.length === 0) return state;

  const next = state.groups[groupIndex + 1];
  const moved = group.photoIds[group.photoIds.length - 1];
  const rest = group.photoIds.slice(0, -1);
  const groups = state.groups.slice();
  groups[groupIndex] = normalizeGroup({ ...group, photoIds: rest }, state.photosById);
  groups[groupIndex + 1] = normalizeGroup(
    { ...next, photoIds: [moved, ...next.photoIds] },
    state.photosById,
  );
  return { ...state, groups };
}

/* -------------------------------------------------------------------------- */
/* Merge, split & group lifecycle                                             */
/* -------------------------------------------------------------------------- */

export interface GroupMutationResult {
  state: GroupingState;
  demotedMarkerPhotoId: string | null;
}

export function mergeWithPreviousGroup(state: GroupingState, groupId: string): GroupMutationResult {
  const groupIndex = state.groups.findIndex((group) => group.id === groupId);
  if (groupIndex <= 0) return { state, demotedMarkerPhotoId: null };

  const previous = state.groups[groupIndex - 1];
  const group = state.groups[groupIndex];

  let photosById = state.photosById;
  let markerPhotoId = previous.markerPhotoId;
  let mergedPhotoIds = [...previous.photoIds, ...group.photoIds];
  let demotedMarkerPhotoId: string | null = null;

  if (group.markerPhotoId !== null) {
    if (markerPhotoId === null) {
      markerPhotoId = group.markerPhotoId;
    } else {
      demotedMarkerPhotoId = group.markerPhotoId;
      photosById = setPhotoRole(photosById, demotedMarkerPhotoId, 'discarded');
      mergedPhotoIds = [...mergedPhotoIds, demotedMarkerPhotoId];
    }
  }

  const groups = state.groups.slice();
  groups[groupIndex - 1] = normalizeGroup(
    { ...previous, photoIds: mergedPhotoIds, markerPhotoId },
    photosById,
  );
  groups.splice(groupIndex, 1);

  return { state: { ...state, photosById, groups }, demotedMarkerPhotoId };
}

export function splitGroupBeforePhoto(
  state: GroupingState,
  groupId: string,
  photoId: string,
  idGenerator: IdGenerator = defaultIdGenerator,
): GroupingState {
  const groupIndex = state.groups.findIndex((group) => group.id === groupId);
  if (groupIndex < 0) return state;

  const k = state.groups[groupIndex].photoIds.indexOf(photoId);
  if (k <= 0) return state;

  return splitGroupAt(state, groupIndex, k, idGenerator);
}

export function removeEmptyGroup(state: GroupingState, groupId: string): GroupMutationResult {
  const groupIndex = state.groups.findIndex((group) => group.id === groupId);
  if (groupIndex < 0 || state.groups.length <= 1) {
    return { state, demotedMarkerPhotoId: null };
  }

  const group = state.groups[groupIndex];
  if (getActivePhotoIds(group, state.photosById).length > 0) {
    return { state, demotedMarkerPhotoId: null };
  }

  const neighborIndex = groupIndex > 0 ? groupIndex - 1 : groupIndex + 1;
  const neighbor = state.groups[neighborIndex];

  const migratedPhotoIds = group.photoIds.slice();
  let neighborPhotoIds =
    neighborIndex < groupIndex
      ? [...neighbor.photoIds, ...migratedPhotoIds]
      : [...migratedPhotoIds, ...neighbor.photoIds];

  let photosById = state.photosById;
  let markerPhotoId = neighbor.markerPhotoId;
  let demotedMarkerPhotoId: string | null = null;

  if (group.markerPhotoId !== null) {
    if (markerPhotoId === null) {
      markerPhotoId = group.markerPhotoId;
    } else {
      demotedMarkerPhotoId = group.markerPhotoId;
      photosById = setPhotoRole(photosById, demotedMarkerPhotoId, 'discarded');
      // Preserve spatial order: the demoted marker sat after the empty group's
      // photos, so it belongs at the end of a preceding neighbor and at the
      // start of a following neighbor.
      neighborPhotoIds =
        neighborIndex < groupIndex
          ? [...neighborPhotoIds, demotedMarkerPhotoId]
          : [demotedMarkerPhotoId, ...neighborPhotoIds];
    }
  }

  const groups = state.groups.slice();
  groups[neighborIndex] = normalizeGroup(
    { ...neighbor, photoIds: neighborPhotoIds, markerPhotoId },
    photosById,
  );
  groups.splice(groupIndex, 1);

  return {
    state: { ...state, photosById, groups },
    demotedMarkerPhotoId,
  };
}

/* -------------------------------------------------------------------------- */
/* Split-mode switching                                                       */
/* -------------------------------------------------------------------------- */

function carryOverGroupMetadata(target: ItemGroup, source: ItemGroup): void {
  target.sku = source.sku;
  target.aspectOverride = source.aspectOverride;
  target.aspectScopeOverride = source.aspectScopeOverride;
}

function rebuildGroupsForMode(
  state: GroupingState,
  newMode: SplitMode,
  idGenerator: IdGenerator,
): ItemGroup[] {
  const orderedIds = flattenGroupsForGrid(state).map((row) => row.photoId);
  return buildGroupsFromOrderedIds(orderedIds, state.photosById, newMode, idGenerator);
}

function matchGroupsToPreserveMetadata(
  oldGroups: ItemGroup[],
  newGroups: ItemGroup[],
): ItemGroup[] {
  const result = newGroups.map((group) => ({ ...group, photoIds: [...group.photoIds] }));
  const usedOldIndices = new Set<number>();
  const matchedNewIndices = new Set<number>();

  // Pass 1: exact marker id match.
  const oldIndexByMarker = new Map<string, number>();
  oldGroups.forEach((group, index) => {
    if (group.markerPhotoId !== null) oldIndexByMarker.set(group.markerPhotoId, index);
  });

  result.forEach((group, newIndex) => {
    if (group.markerPhotoId === null) return;
    const oldIndex = oldIndexByMarker.get(group.markerPhotoId);
    if (oldIndex === undefined || usedOldIndices.has(oldIndex)) return;
    usedOldIndices.add(oldIndex);
    matchedNewIndices.add(newIndex);
    carryOverGroupMetadata(group, oldGroups[oldIndex]);
  });

  // Pass 2: globally greedy maximum photoIds overlap. Enumerating every pair
  // and assigning the largest overlaps first prevents a small-overlap group
  // from stealing an old SKU that a larger-overlap group should inherit.
  const candidates: Array<{ newIndex: number; oldIndex: number; overlap: number }> = [];
  result.forEach((group, newIndex) => {
    if (matchedNewIndices.has(newIndex)) return;
    const groupPhotos = new Set(group.photoIds);
    oldGroups.forEach((oldGroup, oldIndex) => {
      if (usedOldIndices.has(oldIndex)) return;
      let overlap = 0;
      for (const id of oldGroup.photoIds) {
        if (groupPhotos.has(id)) overlap += 1;
      }
      if (overlap > 0) candidates.push({ newIndex, oldIndex, overlap });
    });
  });

  candidates.sort((a, b) => {
    if (b.overlap !== a.overlap) return b.overlap - a.overlap;
    if (a.newIndex !== b.newIndex) return a.newIndex - b.newIndex;
    return a.oldIndex - b.oldIndex;
  });

  for (const { newIndex, oldIndex } of candidates) {
    if (matchedNewIndices.has(newIndex) || usedOldIndices.has(oldIndex)) continue;
    usedOldIndices.add(oldIndex);
    matchedNewIndices.add(newIndex);
    carryOverGroupMetadata(result[newIndex], oldGroups[oldIndex]);
  }

  return result;
}

export function switchSplitMode(
  state: GroupingState,
  newMode: SplitMode,
  idGenerator: IdGenerator = defaultIdGenerator,
): GroupingState {
  if (newMode === state.splitMode) return state;

  const hasPhotos = Object.keys(state.photosById).length > 0;
  if (!hasPhotos) return { ...state, splitMode: newMode };

  const rebuilt = rebuildGroupsForMode(state, newMode, idGenerator);
  const withMetadata = matchGroupsToPreserveMetadata(state.groups, rebuilt);
  const groups = normalizeGroups(withMetadata, state.photosById);

  return { photosById: state.photosById, groups, splitMode: newMode };
}

/* -------------------------------------------------------------------------- */
/* Invariant verification (used by tests and defensive assertions)           */
/* -------------------------------------------------------------------------- */

/** Returns human-readable invariant violations; empty array means the state is valid. */
export function verifyGroupingInvariants(state: GroupingState): string[] {
  const violations: string[] = [];
  const references = new Map<string, number>();

  for (const group of state.groups) {
    for (const id of group.photoIds) {
      references.set(id, (references.get(id) ?? 0) + 1);
      if (!state.photosById[id]) {
        violations.push(`Unknown photo id "${id}" referenced by group "${group.id}"`);
      } else if (state.photosById[id].role === 'marker') {
        violations.push(`Marker photo "${id}" leaked into photoIds of group "${group.id}"`);
      }
    }
    if (group.markerPhotoId !== null) {
      const markerId = group.markerPhotoId;
      references.set(markerId, (references.get(markerId) ?? 0) + 1);
      if (!state.photosById[markerId]) {
        violations.push(`Unknown marker id "${markerId}" in group "${group.id}"`);
      } else if (state.photosById[markerId].role !== 'marker') {
        violations.push(`Marker "${markerId}" in group "${group.id}" does not have role 'marker'`);
      }
    }
  }

  for (const id of Object.keys(state.photosById)) {
    const count = references.get(id) ?? 0;
    if (count !== 1) {
      violations.push(`Photo "${id}" is referenced ${count} times (expected exactly 1)`);
    }
  }

  for (const group of state.groups) {
    const activeIds = getActivePhotoIds(group, state.photosById);
    if (activeIds.length > 0) {
      if (group.coverPhotoId !== activeIds[0]) {
        violations.push(
          `Cover of group "${group.id}" is ${String(group.coverPhotoId)} but should be "${activeIds[0]}"`,
        );
      }
    } else if (group.coverPhotoId !== null) {
      violations.push(`Group "${group.id}" has no active photos but a non-null cover`);
    }
  }

  return violations;
}
