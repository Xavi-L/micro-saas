// @vitest-environment happy-dom

/**
 * M3 component tests for the Step 3 review workbench.
 *
 * These tests render the real `ReviewStep` tree inside happy-dom and drive it
 * through its keyboard contract, modal guards, live validation badges and the
 * empty-group recovery banner. All browser APIs the workbench touches are
 * stubbed deterministically so the suite stays fast and toast-free.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ItemGroup, PhotoAsset } from '../../src/core/types';
import { clearPhotoBlobs, setPhotoBlobs } from '../../src/services/blobRegistry';
import { cancelScheduledMetadataSave } from '../../src/services/sessionDb';
import { thumbnailPool } from '../../src/services/thumbnailPool';
import { createInitialBatchData, useBatchStore } from '../../src/store/useBatchStore';
import { ReviewStep } from '../../src/ui/step3-review/ReviewStep';

/* -------------------------------------------------------------------------- */
/* Fixtures                                                                   */
/* -------------------------------------------------------------------------- */

interface GroupSpec {
  id: string;
  sku?: string;
  photos: string[];
  markerId?: string | null;
}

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

/** Seeds the store with a Step 3 batch and registers a blob for every photo. */
function seedReview(specs: GroupSpec[], selectedId?: string): void {
  const photos: PhotoAsset[] = [];
  const groups: ItemGroup[] = [];

  for (const spec of specs) {
    for (const photoId of spec.photos) photos.push(makePhoto(photoId));
    if (spec.markerId) photos.push(makePhoto(spec.markerId, { role: 'marker' }));
    groups.push({
      id: spec.id,
      sku: spec.sku ?? '',
      photoIds: [...spec.photos],
      markerPhotoId: spec.markerId ?? null,
      coverPhotoId: spec.photos[0] ?? null,
      aspectOverride: null,
      aspectScopeOverride: null,
    });
  }

  const photosById: Record<string, PhotoAsset> = {};
  for (const photo of photos) photosById[photo.id] = photo;

  useBatchStore.setState({
    ...createInitialBatchData(),
    photosById,
    groups,
    activeStep: 'review',
    focusedPhotoId: photos[0]?.id ?? null,
    selectedGroupId: selectedId ?? groups[0]?.id ?? null,
    past: [],
    future: [],
  });
  // `undo()` with an empty stack also clears the store's SKU coalescing tracker.
  useBatchStore.getState().undo();

  setPhotoBlobs(
    photos.map((photo) => [photo.id, new Blob([photo.id], { type: 'image/jpeg' })] as const),
  );
}

function currentGroup(groupId: string): ItemGroup {
  const group = useBatchStore.getState().groups.find((candidate) => candidate.id === groupId);
  if (!group) throw new Error(`Group ${groupId} not found`);
  return group;
}

/** Dispatches a keydown on the document body (the "outside input" case). */
function pressOnBody(key: string, init: KeyboardEventInit = {}): void {
  fireEvent.keyDown(document.body, { key, ...init });
}

function pressOnInput(input: HTMLElement, key: string, init: KeyboardEventInit = {}): void {
  fireEvent.keyDown(input, { key, ...init });
}

/* -------------------------------------------------------------------------- */
/* Browser API stubs                                                          */
/* -------------------------------------------------------------------------- */

let urlCounter = 0;

const createObjectUrlMock = vi.fn((_value: Blob | MediaSource) => {
  urlCounter += 1;
  return `blob:mock-${urlCounter}`;
});
const revokeObjectUrlMock = vi.fn();
const scrollIntoViewMock = vi.fn();
const rafMock = vi.fn((callback: FrameRequestCallback) => {
  callback(0);
  return 0;
});

beforeEach(() => {
  cancelScheduledMetadataSave();
  clearPhotoBlobs();
  useBatchStore.setState(createInitialBatchData());

  urlCounter = 0;
  createObjectUrlMock.mockClear();
  revokeObjectUrlMock.mockClear();
  scrollIntoViewMock.mockClear();
  rafMock.mockClear();

  URL.createObjectURL = createObjectUrlMock as unknown as typeof URL.createObjectURL;
  URL.revokeObjectURL = revokeObjectUrlMock as unknown as typeof URL.revokeObjectURL;
  Element.prototype.scrollIntoView =
    scrollIntoViewMock as unknown as typeof Element.prototype.scrollIntoView;
  vi.stubGlobal('requestAnimationFrame', rafMock);
  vi.stubGlobal('cancelAnimationFrame', vi.fn());

  // Skip real decoding; every tile/preview resolves to a cached thumbnail.
  vi.spyOn(thumbnailPool, 'getCached').mockReturnValue({
    url: 'blob:thumb',
    naturalWidth: 1200,
    naturalHeight: 900,
  });
  vi.spyOn(thumbnailPool, 'requestThumbnail').mockResolvedValue({
    url: 'blob:thumb',
    naturalWidth: 1200,
    naturalHeight: 900,
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  cancelScheduledMetadataSave();
  clearPhotoBlobs();
});

/* -------------------------------------------------------------------------- */
/* Input-focus protection                                                     */
/* -------------------------------------------------------------------------- */

describe('ReviewStep input-focus shortcut protection', () => {
  it('never fires single-key shortcuts while the SKU input is focused', () => {
    seedReview([
      { id: 'g0', photos: ['a1', 'a2', 'a3'], markerId: 'm1' },
      { id: 'g1', photos: ['b1', 'b2'], markerId: 'm2' },
    ]);
    render(<ReviewStep />);

    const input = screen.getByLabelText('SKU');
    input.focus();

    for (const key of ['j', 'k', 'c', 'r', 'x', '1', '2', '3', '[', ']', 'z', 'v']) {
      pressOnInput(input, key);
    }

    const state = useBatchStore.getState();
    const group = currentGroup('g0');

    // Selection, cover, order and aspect are untouched.
    expect(state.selectedGroupId).toBe('g0');
    expect(group.photoIds).toEqual(['a1', 'a2', 'a3']);
    expect(group.coverPhotoId).toBe('a1');
    expect(group.aspectOverride).toBeNull();
    expect(group.aspectScopeOverride).toBeNull();

    // Rotation, discard state and roles are untouched.
    for (const id of ['a1', 'a2', 'a3', 'm1']) {
      expect(state.photosById[id].rotation).toBe(0);
      expect(state.photosById[id].role).toBe(id === 'm1' ? 'marker' : 'active');
    }

    // No zoom modal was opened by `z` or `v`.
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

/* -------------------------------------------------------------------------- */
/* Rapid SKU keyboard flow                                                    */
/* -------------------------------------------------------------------------- */

describe('ReviewStep rapid SKU entry flow', () => {
  it('moves between items with Enter, Shift+Enter and Alt+Arrow while typing', () => {
    seedReview([
      { id: 'g0', photos: ['a1', 'a2'] },
      { id: 'g1', photos: ['b1', 'b2'] },
      { id: 'g2', photos: ['c1', 'c2'] },
    ]);
    render(<ReviewStep />);

    const input = screen.getByLabelText('SKU');
    fireEvent.change(input, { target: { value: 'UK-101' } });
    expect(currentGroup('g0').sku).toBe('UK-101');

    // Enter -> next item.
    pressOnInput(input, 'Enter');
    expect(useBatchStore.getState().selectedGroupId).toBe('g1');

    // Shift+Enter -> previous item.
    pressOnInput(screen.getByLabelText('SKU'), 'Enter', { shiftKey: true });
    expect(useBatchStore.getState().selectedGroupId).toBe('g0');

    // Alt+ArrowDown -> next item even while the input stays focused.
    pressOnInput(screen.getByLabelText('SKU'), 'ArrowDown', { altKey: true });
    expect(useBatchStore.getState().selectedGroupId).toBe('g1');

    // Alt+ArrowUp -> previous item.
    pressOnInput(screen.getByLabelText('SKU'), 'ArrowUp', { altKey: true });
    expect(useBatchStore.getState().selectedGroupId).toBe('g0');
  });
});

/* -------------------------------------------------------------------------- */
/* Outside-input Step 3 shortcuts                                             */
/* -------------------------------------------------------------------------- */

describe('ReviewStep outside-input shortcuts', () => {
  it('switches items with j and k', () => {
    seedReview([
      { id: 'g0', photos: ['a1', 'a2'] },
      { id: 'g1', photos: ['b1', 'b2'] },
    ]);
    render(<ReviewStep />);

    pressOnBody('j');
    expect(useBatchStore.getState().selectedGroupId).toBe('g1');

    pressOnBody('k');
    expect(useBatchStore.getState().selectedGroupId).toBe('g0');
  });

  it('moves the selected photo with ArrowLeft and ArrowRight', () => {
    seedReview([{ id: 'g0', photos: ['a1', 'a2', 'a3'] }]);
    render(<ReviewStep />);

    expect(screen.getByText('Cover #01')).toBeTruthy();

    pressOnBody('ArrowRight');
    expect(screen.getByText('Selected Photo')).toBeTruthy();

    pressOnBody('ArrowLeft');
    expect(screen.getByText('Cover #01')).toBeTruthy();
  });

  it('c promotes the selected photo to cover and moves it to position #1', () => {
    seedReview([{ id: 'g0', photos: ['a1', 'a2', 'a3'] }]);
    render(<ReviewStep />);

    pressOnBody('ArrowRight');
    pressOnBody('c');

    const group = currentGroup('g0');
    expect(group.coverPhotoId).toBe('a2');
    expect(group.photoIds[0]).toBe('a2');
  });

  it('reorders the selected photo with ] and [', () => {
    seedReview([{ id: 'g0', photos: ['a1', 'a2', 'a3'] }]);
    render(<ReviewStep />);

    pressOnBody('ArrowRight'); // select a2 at index 1
    pressOnBody(']'); // a2 -> index 2
    expect(currentGroup('g0').photoIds).toEqual(['a1', 'a3', 'a2']);

    pressOnBody('['); // a2 -> index 1
    expect(currentGroup('g0').photoIds).toEqual(['a1', 'a2', 'a3']);
  });

  it('rotates the selected photo with r and Shift+r', () => {
    seedReview([{ id: 'g0', photos: ['a1', 'a2'] }]);
    render(<ReviewStep />);

    pressOnBody('r');
    expect(useBatchStore.getState().photosById.a1.rotation).toBe(90);

    pressOnBody('r', { shiftKey: true });
    expect(useBatchStore.getState().photosById.a1.rotation).toBe(0);
  });

  it('toggles the selected photo discard state with x', () => {
    seedReview([{ id: 'g0', photos: ['a1', 'a2'] }]);
    render(<ReviewStep />);

    pressOnBody('x');
    expect(useBatchStore.getState().photosById.a1.role).toBe('discarded');

    pressOnBody('x');
    expect(useBatchStore.getState().photosById.a1.role).toBe('active');
  });

  it('sets the item aspect override with 1, 2 and 3', () => {
    seedReview([{ id: 'g0', photos: ['a1', 'a2'] }]);
    render(<ReviewStep />);

    pressOnBody('2');
    expect(currentGroup('g0').aspectOverride).toBe('1:1');

    pressOnBody('3');
    expect(currentGroup('g0').aspectOverride).toBe('3:4');

    pressOnBody('1');
    expect(currentGroup('g0').aspectOverride).toBe('original');
  });

  it('z opens the item zoom and Escape closes it while revoking the preview URL', () => {
    seedReview([{ id: 'g0', photos: ['a1', 'a2'], markerId: 'm1' }]);
    render(<ReviewStep />);

    revokeObjectUrlMock.mockClear();
    const createdBefore = createObjectUrlMock.mock.results.length;

    pressOnBody('z');
    expect(screen.getByRole('dialog')).toBeTruthy();

    const zoomUrls = createObjectUrlMock.mock.results
      .slice(createdBefore)
      .map((result) => result.value as string);
    expect(zoomUrls.length).toBeGreaterThan(0);

    fireEvent.keyDown(window, { key: 'Escape' });

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(revokeObjectUrlMock).toHaveBeenCalled();
    const revokedUrls = revokeObjectUrlMock.mock.calls.map((call) => call[0] as string);
    expect(zoomUrls.some((url) => revokedUrls.includes(url))).toBe(true);
  });

  it('keeps the zoom modal open on Cmd/Ctrl+Z so Undo is not swallowed', () => {
    seedReview([{ id: 'g0', photos: ['a1', 'a2'] }]);
    render(<ReviewStep />);

    pressOnBody('z');
    expect(screen.getByRole('dialog')).toBeTruthy();

    fireEvent.keyDown(window, { key: 'z', metaKey: true });
    expect(screen.getByRole('dialog')).toBeTruthy();

    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('v opens the marker zoom and revokes its URL on close', () => {
    seedReview([{ id: 'g0', photos: ['a1', 'a2'], markerId: 'm1' }]);
    render(<ReviewStep />);

    revokeObjectUrlMock.mockClear();

    pressOnBody('v');
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Marker Reference')).toBeTruthy();

    fireEvent.keyDown(window, { key: 'Escape' });

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(revokeObjectUrlMock).toHaveBeenCalled();
  });
});

/* -------------------------------------------------------------------------- */
/* Modal keyboard guard                                                       */
/* -------------------------------------------------------------------------- */

describe('ReviewStep modal keyboard guard', () => {
  it('ignores Step 3 shortcuts while the Apply SKU modal is open', () => {
    seedReview([
      { id: 'g0', photos: ['a1', 'a2'] },
      { id: 'g1', photos: ['b1', 'b2'] },
    ]);
    render(<ReviewStep />);

    fireEvent.click(screen.getByRole('button', { name: /Apply SKU List/i }));
    expect(screen.getByRole('dialog')).toBeTruthy();

    for (const key of ['j', '2', 'r']) {
      fireEvent.keyDown(window, { key });
    }

    const state = useBatchStore.getState();
    const group = currentGroup('g0');
    expect(state.selectedGroupId).toBe('g0');
    expect(group.photoIds).toEqual(['a1', 'a2']);
    expect(group.aspectOverride).toBeNull();
    expect(state.photosById.a1.rotation).toBe(0);
    expect(state.photosById.a2.rotation).toBe(0);

    // The modal still owns Escape.
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

/* -------------------------------------------------------------------------- */
/* Live validation & sidebar filtering                                        */
/* -------------------------------------------------------------------------- */

describe('ReviewStep live validation and sidebar filtering', () => {
  it('reports an empty SKU', () => {
    seedReview([{ id: 'g0', photos: ['a1', 'a2'] }]);
    render(<ReviewStep />);

    expect(screen.getByText('Empty SKU')).toBeTruthy();
    expect(screen.getByText('[Empty]')).toBeTruthy();
  });

  it('reports duplicate SKUs case-insensitively and flags both rows with DUP', () => {
    seedReview([
      { id: 'g0', sku: 'UK-101', photos: ['a1', 'a2'] },
      { id: 'g1', sku: 'uk-101', photos: ['b1', 'b2'] },
    ]);
    render(<ReviewStep />);

    expect(screen.getByText('Duplicate SKU')).toBeTruthy();
    expect(screen.getAllByText('DUP').length).toBeGreaterThanOrEqual(2);
  });

  it('reports sanitized folder collisions', () => {
    seedReview([
      { id: 'g0', sku: 'A/1', photos: ['a1', 'a2'] },
      { id: 'g1', sku: 'A-1', photos: ['b1', 'b2'] },
    ]);
    render(<ReviewStep />);

    expect(screen.getByText('Folder Collision')).toBeTruthy();
  });

  it('shows the sanitized folder preview for special characters', () => {
    seedReview([{ id: 'g0', sku: 'UK / 104', photos: ['a1', 'a2'] }]);
    render(<ReviewStep />);

    expect(screen.getByText('Folder name:')).toBeTruthy();
    expect(screen.getByText('UK_-_104')).toBeTruthy();
  });

  it('filters the sidebar down to issue rows when Show Issues Only is active', () => {
    seedReview([
      { id: 'g0', sku: '', photos: ['a1', 'a2'] },
      { id: 'g1', sku: 'UK-101', photos: ['b1', 'b2'] },
      { id: 'g2', sku: 'UK-102', photos: ['c1', 'c2'] },
    ]);
    render(<ReviewStep />);

    expect(screen.getByText('UK-101')).toBeTruthy();
    expect(screen.getByText('UK-102')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Show Issues Only/ }));

    expect(screen.queryByText('UK-101')).toBeNull();
    expect(screen.queryByText('UK-102')).toBeNull();
    expect(screen.getByText('[Empty]')).toBeTruthy();
  });
});

/* -------------------------------------------------------------------------- */
/* Empty group recovery                                                       */
/* -------------------------------------------------------------------------- */

describe('ReviewStep empty group recovery', () => {
  it('discarding every active photo shows the recovery banner and restore clears it', () => {
    seedReview([{ id: 'g0', photos: ['a1', 'a2'] }]);
    render(<ReviewStep />);

    act(() => {
      useBatchStore.getState().toggleDiscard('a1');
      useBatchStore.getState().toggleDiscard('a2');
    });

    expect(screen.getByText(/This item has 0 active photos/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Restore Discarded Photos' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove Empty Group' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Restore Discarded Photos' }));

    expect(screen.queryByText(/This item has 0 active photos/)).toBeNull();
    expect(useBatchStore.getState().photosById.a1.role).toBe('active');
    expect(useBatchStore.getState().photosById.a2.role).toBe('active');
  });
});
