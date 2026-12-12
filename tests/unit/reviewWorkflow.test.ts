/**
 * M3 workflow test for a full 20-SKU / 220-photo Step 3 batch.
 *
 * It drives the real `useBatchStore` through rapid SKU entry, cover switches,
 * reordering, cross-group boundary moves, merge/split lifecycle operations,
 * aspect overrides and undo/redo cycles. After every single mutation the test
 * asserts both the grouping invariants and the conservation audit hold.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { verifyGroupingInvariants } from '../../src/core/grouping';
import { auditBatchIntegrity } from '../../src/core/integrity';
import type { GroupingState, ItemGroup, PhotoAsset } from '../../src/core/types';
import { clearPhotoBlobs } from '../../src/services/blobRegistry';
import { cancelScheduledMetadataSave } from '../../src/services/sessionDb';
import { createInitialBatchData, useBatchStore } from '../../src/store/useBatchStore';

const ITEM_COUNT = 20;
const PHOTOS_PER_ITEM = 10;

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

/** Seeds 20 items x (10 active + 1 marker) = 220 photos with canonical covers. */
function seedLargeBatch(): void {
  const photosById: Record<string, PhotoAsset> = {};
  const groups: ItemGroup[] = [];

  for (let item = 0; item < ITEM_COUNT; item += 1) {
    const photoIds: string[] = [];
    for (let photo = 0; photo < PHOTOS_PER_ITEM; photo += 1) {
      const id = `item${item}-photo${photo}`;
      photosById[id] = makePhoto(id);
      photoIds.push(id);
    }
    const markerId = `item${item}-marker`;
    photosById[markerId] = makePhoto(markerId, { role: 'marker' });

    groups.push({
      id: `g${item}`,
      sku: '',
      photoIds,
      markerPhotoId: markerId,
      coverPhotoId: photoIds[0],
      aspectOverride: null,
      aspectScopeOverride: null,
    });
  }

  useBatchStore.setState({
    ...createInitialBatchData(),
    photosById,
    groups,
    splitMode: 'marker-ends-item',
    activeStep: 'review',
    focusedPhotoId: groups[0].photoIds[0],
    selectedGroupId: groups[0].id,
    past: [],
    future: [],
  });
  // `undo()` with an empty stack also clears the store's SKU coalescing tracker.
  useBatchStore.getState().undo();
}

function currentGrouping(): GroupingState {
  const state = useBatchStore.getState();
  return {
    photosById: state.photosById,
    groups: state.groups,
    splitMode: state.splitMode,
  };
}

/** Asserts both global invariants and the conservation audit hold right now. */
function expectHealthy(label: string): void {
  const state = useBatchStore.getState();
  const violations = verifyGroupingInvariants({
    photosById: state.photosById,
    groups: state.groups,
    splitMode: state.splitMode,
  });
  expect(violations, `grouping invariants after ${label}`).toEqual([]);

  const audit = auditBatchIntegrity({
    photosById: state.photosById,
    groups: state.groups,
    exportConfig: state.exportConfig,
  });
  expect(audit.isConserved, `conservation after ${label}`).toBe(true);
}

/** Runs one store mutation and re-checks every invariant immediately after it. */
function step(label: string, action: () => void): void {
  action();
  expectHealthy(label);
}

beforeEach(() => {
  cancelScheduledMetadataSave();
  clearPhotoBlobs();
  useBatchStore.setState(createInitialBatchData());
  seedLargeBatch();
});

afterEach(() => {
  cancelScheduledMetadataSave();
  clearPhotoBlobs();
});

describe('20-SKU Step 3 workflow', () => {
  it('coalesces character-by-character SKU entry into one undo entry per item', () => {
    for (let item = 0; item < ITEM_COUNT; item += 1) {
      const groupId = `g${item}`;
      const target = `UK-${101 + item}`;
      let typed = '';
      for (const char of target) {
        typed += char;
        step(`type "${typed}" into ${groupId}`, () =>
          useBatchStore.getState().setGroupSku(groupId, typed),
        );
      }
    }

    // 6 keystrokes x 20 items = 120 mutations, but only 20 history entries.
    expect(useBatchStore.getState().past.length).toBe(ITEM_COUNT);
    expect(useBatchStore.getState().groups[ITEM_COUNT - 1].sku).toBe('UK-120');

    step('undo item 20 SKU', () => useBatchStore.getState().undo());
    expect(useBatchStore.getState().groups[ITEM_COUNT - 1].sku).toBe('');
    expect(useBatchStore.getState().past.length).toBe(ITEM_COUNT - 1);
    expect(useBatchStore.getState().future.length).toBe(1);

    step('redo item 20 SKU', () => useBatchStore.getState().redo());
    expect(useBatchStore.getState().groups[ITEM_COUNT - 1].sku).toBe('UK-120');
    expect(useBatchStore.getState().past.length).toBe(ITEM_COUNT);

    expectHealthy('final SKU coalescing state');
  });

  it('preserves invariants across cover, reorder, boundary, merge, split and recovery ops', () => {
    const initial = useBatchStore.getState();
    const photosInG0 = initial.groups[0].photoIds;

    // 1. Cover switch reorders within the group.
    step('set cover to photo #4', () =>
      useBatchStore.getState().setCoverPhoto('g0', photosInG0[3]),
    );
    expect(currentGrouping().groups[0].coverPhotoId).toBe(photosInG0[3]);

    // 2. Reorder the cover away from the front; cover re-normalizes.
    step('reorder cover to index 5', () =>
      useBatchStore.getState().reorderGroupPhotos('g0', 0, 5),
    );

    // 3. Cross-group boundary moves.
    step('move last g0 photo into g1', () =>
      useBatchStore.getState().moveBoundaryPhotoToNext('g0'),
    );
    step('move first g1 photo into g0', () =>
      useBatchStore.getState().moveBoundaryPhotoToPrev('g1'),
    );

    // 4. Merge g2 into g1: both carry a marker, so g2's marker is demoted.
    step('merge g2 into g1 with double-marker demotion', () =>
      useBatchStore.getState().mergeWithPreviousGroup('g2'),
    );
    expect(useBatchStore.getState().photosById['item2-marker'].role).toBe('discarded');
    expect(useBatchStore.getState().toastMessage).not.toBeNull();

    // 5. Split the merged group before a middle photo.
    const merged = useBatchStore.getState().groups.find((group) => group.id === 'g1');
    if (!merged) throw new Error('Merged group g1 is missing');
    const splitPhotoId = merged.photoIds[4];
    step('split g1 before its 5th photo', () =>
      useBatchStore.getState().splitGroupBeforePhoto('g1', splitPhotoId),
    );

    // 6. Discard one active photo, then restore the whole group's discarded set.
    const groupZero = useBatchStore.getState().groups.find((group) => group.id === 'g0');
    if (!groupZero) throw new Error('Group g0 is missing');
    const stateBeforeDiscard = useBatchStore.getState();
    const activePhotoId = groupZero.photoIds.find(
      (id) => stateBeforeDiscard.photosById[id].role === 'active',
    );
    if (!activePhotoId) throw new Error('Group g0 has no active photo');
    step('discard one active photo', () =>
      useBatchStore.getState().toggleDiscard(activePhotoId),
    );
    step('restore discarded photos in g0', () =>
      useBatchStore.getState().restoreGroupDiscardedPhotos('g0'),
    );
    expect(useBatchStore.getState().photosById[activePhotoId].role).toBe('active');

    // 7. Empty a group by discarding every active photo, then remove it.
    const victim = useBatchStore.getState().groups[5];
    const victimId = victim.id;
    for (const photoId of [...victim.photoIds]) {
      if (useBatchStore.getState().photosById[photoId].role === 'active') {
        step(`discard ${photoId} from victim group`, () =>
          useBatchStore.getState().toggleDiscard(photoId),
        );
      }
    }
    step('remove the emptied group', () =>
      useBatchStore.getState().removeEmptyGroup(victimId),
    );
    expect(useBatchStore.getState().groups.some((group) => group.id === victimId)).toBe(
      false,
    );

    // 8. Per-item aspect overrides.
    const aspectGroupId = useBatchStore.getState().groups[0].id;
    step('set aspect 1:1 / all', () =>
      useBatchStore.getState().setGroupAspectOverride(aspectGroupId, '1:1', 'all'),
    );
    step('set aspect 3:4 / cover-only', () =>
      useBatchStore.getState().setGroupAspectOverride(aspectGroupId, '3:4', 'cover-only'),
    );
    step('reset aspect override', () =>
      useBatchStore.getState().setGroupAspectOverride(aspectGroupId, null, null),
    );

    // 9. Undo / redo cycles keep both invariants and conservation intact.
    for (let index = 0; index < 5; index += 1) {
      step(`undo cycle ${index}`, () => useBatchStore.getState().undo());
    }
    for (let index = 0; index < 5; index += 1) {
      step(`redo cycle ${index}`, () => useBatchStore.getState().redo());
    }

    expect(verifyGroupingInvariants(currentGrouping())).toEqual([]);
    expectHealthy('final grouping workflow state');
  });
});
