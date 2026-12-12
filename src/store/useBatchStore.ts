/**
 * Central workflow store for PackSKU (M2).
 *
 * Zustand holds the single source of truth; the Immer middleware lets actions
 * mutate a draft while keeping undo/redo snapshots as plain objects. Reads inside
 * actions always go through `get()`, which returns the finalized (non-draft) state,
 * and only assignments happen inside `set()`. That guarantees snapshots pushed to
 * `past`/`future`, persisted to IndexedDB, or handed to the pure `src/core/*`
 * functions are never live Immer proxies.
 */
import type { Draft } from 'immer';
import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';

import { APP_CONFIG, DEFAULT_EXPORT_CONFIG } from '../core/config';
import {
  createInitialGroupingState,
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
} from '../core/grouping';
import { applySkuListToGroups } from '../core/sku';
import { sortPhotos } from '../core/sorting';
import type {
  AspectPreset,
  AspectScope,
  BatchExportConfig,
  BatchStateSnapshot,
  GroupingState,
  ItemGroup,
  PhotoAsset,
  SessionMetrics,
  SkippedFileRecord,
  SortMode,
  SplitMode,
  WorkflowStep,
} from '../core/types';
import { clearPhotoBlobs, setPhotoBlobs } from '../services/blobRegistry';
import type { IngestResult } from '../services/fileIngest';
import {
  clearSavedSession,
  loadSavedSessionSummary,
  loadSavedSessionWithBlobs,
  savePhotoBlobsBatch,
  scheduleSessionMetadataSave,
  type SavedSessionRecord,
  type SavedSessionSummary,
} from '../services/sessionDb';
import { thumbnailPool } from '../services/thumbnailPool';

export type GridDensity = 'S' | 'M' | 'L';
export type SkuApplyMode = 'fill-empty' | 'overwrite-all';

export interface ImportBatchOptions {
  isSampleBatch?: boolean;
  stayOnImport?: boolean;
}

/**
 * Serializable slice copied into undo/redo history and saved sessions. It mirrors
 * `BatchStateSnapshot` exactly, but is declared through `BatchData` so the store
 * can extend it with action methods.
 */
export type BatchData = BatchStateSnapshot & {
  activeStep: WorkflowStep;
  skippedFiles: SkippedFileRecord[];
  totalImportedBytes: number;
  exifCoverageRatio: number;
  sortFallbackReason: string | null;
  metrics: SessionMetrics;
  storageWarning: string | null;
  toastMessage: string | null;
  focusedPhotoId: string | null;
  zoomedPhotoId: string | null;
  gridDensity: GridDensity;
  isShortcutsOpen: boolean;
  selectedGroupId: string | null;
  /** Monotonic token: a new value asks Step 3 to focus the active SKU input. */
  focusSkuRequestSeq: number;
  hasManualSplitOrOrderChanges: boolean;
  pendingRecovery: SavedSessionSummary | null;
  isHydratingSession: boolean;
  past: BatchStateSnapshot[];
  future: BatchStateSnapshot[];
};

export interface BatchActions {
  importBatch: (result: IngestResult, options?: ImportBatchOptions) => void;
  setSkippedFilesNotice: (skippedFiles: SkippedFileRecord[]) => void;
  changeSortMode: (newMode: SortMode) => void;
  setImportedSkuList: (skus: string[]) => void;
  setActiveStep: (step: WorkflowStep) => void;

  toggleMarker: (photoId: string) => void;
  toggleManualBreak: (photoId: string) => void;
  toggleDiscard: (photoId: string) => void;
  rotatePhoto: (photoId: string, delta: 90 | -90) => void;
  rotateGroupPhotos: (groupId: string, delta: 90 | -90) => void;
  setCoverPhoto: (groupId: string, photoId: string) => void;
  reorderGroupPhotos: (groupId: string, fromIndex: number, toIndex: number) => void;
  moveBoundaryPhotoToPrev: (groupId: string) => void;
  moveBoundaryPhotoToNext: (groupId: string) => void;
  mergeWithPreviousGroup: (groupId: string) => void;
  splitGroupBeforePhoto: (groupId: string, photoId: string) => void;
  removeEmptyGroup: (groupId: string) => void;
  switchSplitMode: (newMode: SplitMode) => void;

  setGroupSku: (groupId: string, sku: string) => void;
  restoreGroupDiscardedPhotos: (groupId: string) => void;
  applySkuList: (skus: string[], mode: SkuApplyMode) => void;
  setBatchExportConfig: (partial: Partial<BatchExportConfig>) => void;
  setGroupAspectOverride: (
    groupId: string,
    aspect: AspectPreset | null,
    scope: AspectScope | null,
  ) => void;

  /** Selects a group and jumps to Review, optionally requesting SKU-input focus. */
  jumpToGroupInReview: (groupId: string, focusSku?: boolean) => void;
  /** Stamps the real export completion time used by the benchmark summary. */
  recordExportCompleted: (exportedAtMs?: number) => void;

  updatePhotoDimensions: (photoId: string, width: number, height: number) => void;
  setPhotoDecodeError: (photoId: string, error: string) => void;
  setFocusedPhotoId: (id: string | null) => void;
  setZoomedPhotoId: (id: string | null) => void;
  setGridDensity: (density: GridDensity) => void;
  setShortcutsOpen: (open: boolean) => void;
  setSelectedGroupId: (id: string | null) => void;
  setToast: (message: string | null) => void;
  clearToast: () => void;

  undo: () => void;
  redo: () => void;

  checkPendingRecovery: () => void;
  resumeSavedSession: () => Promise<void>;
  discardSavedSession: () => Promise<void>;
  resetBatch: () => void;
}

export type BatchState = BatchData & BatchActions;

export interface BatchCounters {
  photoCount: number;
  itemCount: number;
  activeCount: number;
  markerCount: number;
  discardedCount: number;
}

const STORAGE_WARNING_MESSAGE =
  'Session metadata saved; keep tab open until export completes';
const MERGE_TOAST_MESSAGE =
  'Merged with the previous item — one extra separator marker was excluded';
const MISSING_BLOB_WARNING =
  'Some original photos were not cached locally. Re-import them before exporting.';

/** Monotonic token used to ignore warnings from a superseded import. */
let importToken = 0;

/**
 * Tracks the group whose SKU input is currently being typed into so consecutive
 * keystrokes collapse into a single undo entry. Any discrete action resets it.
 */
let lastCoalescedSkuGroupId: string | null = null;

export function createInitialBatchData(): BatchData {
  return {
    sortMode: 'name-natural-asc',
    splitMode: 'marker-ends-item',
    photosById: {},
    groups: [],
    exportConfig: { ...DEFAULT_EXPORT_CONFIG },
    importedSkuList: [],
    activeStep: 'import',
    skippedFiles: [],
    totalImportedBytes: 0,
    exifCoverageRatio: 0,
    sortFallbackReason: null,
    metrics: { batchStartedAtMs: null, lastExportedAtMs: null, isSampleBatch: false },
    storageWarning: null,
    toastMessage: null,
    focusedPhotoId: null,
    zoomedPhotoId: null,
    gridDensity: 'M',
    isShortcutsOpen: false,
    selectedGroupId: null,
    focusSkuRequestSeq: 0,
    hasManualSplitOrOrderChanges: false,
    pendingRecovery: null,
    isHydratingSession: false,
    past: [],
    future: [],
  };
}

/** Extracts the serializable workflow slice; callers pass finalized state only. */
function takeSnapshot(state: BatchData): BatchStateSnapshot {
  return {
    sortMode: state.sortMode,
    splitMode: state.splitMode,
    photosById: state.photosById,
    groups: state.groups,
    exportConfig: state.exportConfig,
    importedSkuList: state.importedSkuList,
  };
}

function buildSessionRecord(
  state: BatchData,
): Omit<SavedSessionRecord, 'id' | 'updatedAtMs'> {
  return {
    snapshot: takeSnapshot(state),
    metrics: { ...state.metrics },
    skippedFiles: state.skippedFiles.map((record) => ({ ...record })),
    totalImportedBytes: state.totalImportedBytes,
    activeStep: state.activeStep,
  };
}

/** Appends a snapshot to history, enforcing the undo limit and clearing redo. */
function pushHistory(state: BatchData): {
  past: BatchStateSnapshot[];
  future: BatchStateSnapshot[];
} {
  const past = [...state.past, takeSnapshot(state)];
  const trimmed =
    past.length > APP_CONFIG.UNDO_HISTORY_LIMIT
      ? past.slice(past.length - APP_CONFIG.UNDO_HISTORY_LIMIT)
      : past;
  return { past: trimmed, future: [] };
}

function firstExistingPhotoId(
  groups: ReadonlyArray<ItemGroup>,
  photosById: Record<string, PhotoAsset>,
): string | null {
  for (const group of groups) {
    for (const id of group.photoIds) {
      if (photosById[id]) return id;
    }
    if (group.markerPhotoId && photosById[group.markerPhotoId]) {
      return group.markerPhotoId;
    }
  }
  const ids = Object.keys(photosById);
  return ids.length > 0 ? ids[0] : null;
}

function resolveFocusedPhotoId(
  preferred: string | null,
  groups: ReadonlyArray<ItemGroup>,
  photosById: Record<string, PhotoAsset>,
): string | null {
  if (preferred && photosById[preferred]) return preferred;
  return firstExistingPhotoId(groups, photosById);
}

function resolveSelectedGroupId(
  preferred: string | null,
  groups: ReadonlyArray<ItemGroup>,
): string | null {
  if (preferred && groups.some((group) => group.id === preferred)) return preferred;
  return groups[0]?.id ?? null;
}

function assignSnapshot(state: Draft<BatchState>, snapshot: BatchStateSnapshot): void {
  state.sortMode = snapshot.sortMode;
  state.splitMode = snapshot.splitMode;
  state.photosById = snapshot.photosById;
  state.groups = snapshot.groups;
  state.exportConfig = snapshot.exportConfig;
  state.importedSkuList = snapshot.importedSkuList;
}

/** Pure selector for the live batch counters shown in the top bar. */
export function selectBatchCounters(
  state: Pick<BatchData, 'photosById' | 'groups'>,
): BatchCounters {
  let activeCount = 0;
  let markerCount = 0;
  let discardedCount = 0;

  for (const photo of Object.values(state.photosById)) {
    if (photo.role === 'active') activeCount += 1;
    else if (photo.role === 'marker') markerCount += 1;
    else discardedCount += 1;
  }

  return {
    photoCount: Object.keys(state.photosById).length,
    itemCount: state.groups.length,
    activeCount,
    markerCount,
    discardedCount,
  };
}

type GroupingMutationOutcome = {
  state: GroupingState;
  demotedMarkerPhotoId?: string | null;
};

export const useBatchStore = create<BatchState>()(
  immer((set, get) => {
    const persist = (): void => {
      scheduleSessionMetadataSave(buildSessionRecord(get()));
    };

    const commitGroupingChange = (
      mutate: (grouping: GroupingState) => GroupingMutationOutcome,
      options?: { toastOnDemotedMarker?: string },
    ): void => {
      lastCoalescedSkuGroupId = null;
      const before = get();
      const grouping: GroupingState = {
        photosById: before.photosById,
        groups: before.groups,
        splitMode: before.splitMode,
      };

      const outcome = mutate(grouping);
      const next = outcome.state;
      const changed =
        next.photosById !== before.photosById ||
        next.groups !== before.groups ||
        next.splitMode !== before.splitMode;
      if (!changed) return;

      const history = pushHistory(before);
      const focusedPhotoId = resolveFocusedPhotoId(
        before.focusedPhotoId,
        next.groups,
        next.photosById,
      );
      const selectedGroupId = resolveSelectedGroupId(before.selectedGroupId, next.groups);

      set((state) => {
        state.past = history.past;
        state.future = history.future;
        state.photosById = next.photosById;
        state.groups = next.groups;
        state.splitMode = next.splitMode;
        state.focusedPhotoId = focusedPhotoId;
        state.selectedGroupId = selectedGroupId;
        state.hasManualSplitOrOrderChanges = true;
        if (options?.toastOnDemotedMarker && outcome.demotedMarkerPhotoId) {
          state.toastMessage = options.toastOnDemotedMarker;
        }
      });
      persist();
    };

    return {
      ...createInitialBatchData(),

      importBatch: (result, options) => {
        lastCoalescedSkuGroupId = null;
        importToken += 1;
        const token = importToken;

        // Drop cached thumbnails and raw blobs from any previous batch first.
        thumbnailPool.revokeAll();
        clearPhotoBlobs();
        setPhotoBlobs(result.blobs);

        const grouping = createInitialGroupingState(result.assets, 'marker-ends-item');
        const sortFallbackReason =
          result.sortDecision.sortMode === 'name-natural-asc' &&
          result.assets.length > 0 &&
          result.sortDecision.exifRatio < 0.8
            ? 'EXIF timestamps incomplete — defaulted to natural filename order'
            : null;
        const metrics: SessionMetrics = {
          batchStartedAtMs: Date.now(),
          lastExportedAtMs: null,
          isSampleBatch: Boolean(options?.isSampleBatch),
        };

        set((state) => {
          state.sortMode = result.sortDecision.sortMode;
          state.splitMode = grouping.splitMode;
          state.photosById = grouping.photosById;
          state.groups = grouping.groups;
          state.activeStep = options?.stayOnImport ? 'import' : 'split';
          state.skippedFiles = result.skippedFiles.map((record) => ({ ...record }));
          state.totalImportedBytes = result.totalSizeBytes;
          state.exifCoverageRatio = result.sortDecision.exifRatio;
          state.sortFallbackReason = sortFallbackReason;
          state.metrics = metrics;
          state.storageWarning = null;
          state.toastMessage = null;
          state.focusedPhotoId = result.assets[0]?.id ?? null;
          state.zoomedPhotoId = null;
          state.selectedGroupId = grouping.groups[0]?.id ?? null;
          state.focusSkuRequestSeq = 0;
          state.hasManualSplitOrOrderChanges = false;
          state.pendingRecovery = null;
          state.past = [];
          state.future = [];
        });

        // Clear the previous session (metadata + blobs) before writing this batch so
        // re-importing without "New Batch" never leaves orphaned blobs from an old
        // batch behind in IndexedDB.
        void clearSavedSession()
          .then(() => {
            // A newer import/reset superseded this write: ignore its result.
            if (token !== importToken) return null;
            persist();
            return savePhotoBlobsBatch(Array.from(result.blobs.entries()));
          })
          .then((outcome) => {
            if (!outcome || token !== importToken) return;
            if (!outcome.ok || outcome.quotaExceeded) {
              set((state) => {
                state.storageWarning = STORAGE_WARNING_MESSAGE;
              });
            }
          });
      },

      setSkippedFilesNotice: (skippedFiles) => {
        // Keep any existing batch intact: only refresh the skipped-file report and
        // flag the empty selection through the status-bar toast.
        set((state) => {
          state.skippedFiles = skippedFiles.map((record) => ({ ...record }));
          state.toastMessage = 'No supported JPG or PNG photos found in selection.';
        });
        persist();
      },

      changeSortMode: (newMode) => {
        lastCoalescedSkuGroupId = null;
        const before = get();
        if (before.sortMode === newMode) return;

        // Reset any manual split boundaries: markers become ordinary active photos
        // and one canonical group is rebuilt in the new order (spec 02 line 55).
        const normalized = Object.values(before.photosById).map((photo) =>
          photo.role === 'marker' ? { ...photo, role: 'active' as const } : photo,
        );
        const sorted = sortPhotos(normalized, newMode);
        const grouping = createInitialGroupingState(sorted, before.splitMode);
        const history = pushHistory(before);

        set((state) => {
          state.past = history.past;
          state.future = history.future;
          state.sortMode = newMode;
          state.photosById = grouping.photosById;
          state.groups = grouping.groups;
          state.focusedPhotoId = sorted[0]?.id ?? null;
          state.selectedGroupId = grouping.groups[0]?.id ?? null;
          state.hasManualSplitOrOrderChanges = false;
        });
        persist();
      },

      setImportedSkuList: (skus) => {
        set((state) => {
          state.importedSkuList = [...skus];
        });
        persist();
      },

      setActiveStep: (step) => {
        const before = get();
        if (step !== 'import' && Object.keys(before.photosById).length === 0) return;

        const shouldPrefill =
          step === 'review' &&
          before.importedSkuList.length > 0 &&
          before.groups.every((group) => group.sku.trim() === '');
        const prefilledGroups = shouldPrefill
          ? applySkuListToGroups(before.groups, before.importedSkuList, 'fill-empty')
          : null;

        set((state) => {
          state.activeStep = step;
          if (prefilledGroups) state.groups = prefilledGroups;
        });
        persist();
      },

      toggleMarker: (photoId) =>
        commitGroupingChange((grouping) => ({ state: toggleMarker(grouping, photoId) })),

      toggleManualBreak: (photoId) =>
        commitGroupingChange((grouping) => ({
          state: toggleManualBreak(grouping, photoId),
        })),

      toggleDiscard: (photoId) =>
        commitGroupingChange((grouping) => ({ state: toggleDiscard(grouping, photoId) })),

      rotatePhoto: (photoId, delta) =>
        commitGroupingChange((grouping) => ({ state: rotatePhoto(grouping, photoId, delta) })),

      rotateGroupPhotos: (groupId, delta) =>
        commitGroupingChange((grouping) => ({
          state: rotateGroupPhotos(grouping, groupId, delta),
        })),

      setCoverPhoto: (groupId, photoId) =>
        commitGroupingChange((grouping) => ({
          state: setCoverPhoto(grouping, groupId, photoId),
        })),

      reorderGroupPhotos: (groupId, fromIndex, toIndex) =>
        commitGroupingChange((grouping) => ({
          state: reorderGroupPhotos(grouping, groupId, fromIndex, toIndex),
        })),

      moveBoundaryPhotoToPrev: (groupId) =>
        commitGroupingChange((grouping) => ({
          state: moveBoundaryPhotoToPrev(grouping, groupId),
        })),

      moveBoundaryPhotoToNext: (groupId) =>
        commitGroupingChange((grouping) => ({
          state: moveBoundaryPhotoToNext(grouping, groupId),
        })),

      mergeWithPreviousGroup: (groupId) =>
        commitGroupingChange((grouping) => mergeWithPreviousGroup(grouping, groupId), {
          toastOnDemotedMarker: MERGE_TOAST_MESSAGE,
        }),

      splitGroupBeforePhoto: (groupId, photoId) =>
        commitGroupingChange((grouping) => ({
          state: splitGroupBeforePhoto(grouping, groupId, photoId),
        })),

      removeEmptyGroup: (groupId) =>
        commitGroupingChange((grouping) => removeEmptyGroup(grouping, groupId)),

      restoreGroupDiscardedPhotos: (groupId) => {
        const before = get();
        const group = before.groups.find((candidate) => candidate.id === groupId);
        if (!group) return;

        const discardedIds = group.photoIds.filter(
          (id) => before.photosById[id]?.role === 'discarded',
        );
        if (discardedIds.length === 0) return;

        const history = pushHistory(before);
        const photosById: Record<string, PhotoAsset> = { ...before.photosById };
        for (const id of discardedIds) {
          photosById[id] = { ...photosById[id], role: 'active' };
        }
        const firstActiveId =
          group.photoIds.find((id) => photosById[id]?.role === 'active') ?? null;
        const groups = before.groups.map((candidate) =>
          candidate.id === groupId
            ? { ...candidate, coverPhotoId: firstActiveId }
            : candidate,
        );

        lastCoalescedSkuGroupId = null;
        set((state) => {
          state.past = history.past;
          state.future = history.future;
          state.photosById = photosById;
          state.groups = groups;
        });
        persist();
      },

      switchSplitMode: (newMode) =>
        commitGroupingChange((grouping) => ({ state: switchSplitMode(grouping, newMode) })),

      setGroupSku: (groupId, sku) => {
        const before = get();
        const existing = before.groups.find((group) => group.id === groupId);
        if (!existing || existing.sku === sku) return;

        // Consecutive keystrokes in the same group's SKU field share one undo
        // entry; switching groups (or any discrete action resetting the tracker)
        // starts a fresh history entry.
        const isNewCoalescedGroup = lastCoalescedSkuGroupId !== groupId;
        lastCoalescedSkuGroupId = groupId;
        const history = isNewCoalescedGroup ? pushHistory(before) : null;

        const groups = before.groups.map((group) =>
          group.id === groupId ? { ...group, sku } : group,
        );
        set((state) => {
          if (history) state.past = history.past;
          // A live SKU edit invalidates redo even when it coalesces.
          state.future = [];
          state.groups = groups;
        });
        persist();
      },

      applySkuList: (skus, mode) => {
        lastCoalescedSkuGroupId = null;
        const before = get();
        if (before.groups.length === 0) return;

        const history = pushHistory(before);
        const groups = applySkuListToGroups(before.groups, skus, mode);
        set((state) => {
          state.past = history.past;
          state.future = history.future;
          state.groups = groups;
        });
        persist();
      },

      setBatchExportConfig: (partial) => {
        lastCoalescedSkuGroupId = null;
        const before = get();
        if (Object.keys(partial).length === 0) return;

        const history = pushHistory(before);
        const exportConfig: BatchExportConfig = { ...before.exportConfig, ...partial };
        set((state) => {
          state.past = history.past;
          state.future = history.future;
          state.exportConfig = exportConfig;
        });
        persist();
      },

      setGroupAspectOverride: (groupId, aspect, scope) => {
        lastCoalescedSkuGroupId = null;
        const before = get();
        if (!before.groups.some((group) => group.id === groupId)) return;

        const history = pushHistory(before);
        const groups = before.groups.map((group) =>
          group.id === groupId
            ? { ...group, aspectOverride: aspect, aspectScopeOverride: scope }
            : group,
        );
        set((state) => {
          state.past = history.past;
          state.future = history.future;
          state.groups = groups;
        });
        persist();
      },

      jumpToGroupInReview: (groupId, focusSku) => {
        lastCoalescedSkuGroupId = null;
        const before = get();
        if (!before.groups.some((group) => group.id === groupId)) return;

        set((state) => {
          state.selectedGroupId = groupId;
          state.activeStep = 'review';
          if (focusSku) state.focusSkuRequestSeq += 1;
        });
        persist();
      },

      recordExportCompleted: (exportedAtMs) => {
        set((state) => {
          state.metrics.lastExportedAtMs = exportedAtMs ?? Date.now();
        });
        persist();
      },

      updatePhotoDimensions: (photoId, width, height) => {
        set((state) => {
          const photo = state.photosById[photoId];
          if (!photo) return;
          photo.naturalWidth = width;
          photo.naturalHeight = height;
        });
      },

      setPhotoDecodeError: (photoId, error) => {
        set((state) => {
          const photo = state.photosById[photoId];
          if (!photo) return;
          photo.decodeError = error;
        });
      },

      setFocusedPhotoId: (id) => {
        set((state) => {
          state.focusedPhotoId = id;
        });
      },

      setZoomedPhotoId: (id) => {
        set((state) => {
          state.zoomedPhotoId = id;
        });
      },

      setGridDensity: (density) => {
        set((state) => {
          state.gridDensity = density;
        });
      },

      setShortcutsOpen: (open) => {
        set((state) => {
          state.isShortcutsOpen = open;
        });
      },

      setSelectedGroupId: (id) => {
        set((state) => {
          state.selectedGroupId = id;
        });
      },

      setToast: (message) => {
        set((state) => {
          state.toastMessage = message;
        });
      },

      clearToast: () => {
        set((state) => {
          state.toastMessage = null;
        });
      },

      undo: () => {
        lastCoalescedSkuGroupId = null;
        const before = get();
        if (before.past.length === 0) return;

        const previous = before.past[before.past.length - 1];
        const currentSnapshot = takeSnapshot(before);
        const past = before.past.slice(0, -1);
        const future = [...before.future, currentSnapshot].slice(
          -APP_CONFIG.UNDO_HISTORY_LIMIT,
        );
        const focusedPhotoId = resolveFocusedPhotoId(
          before.focusedPhotoId,
          previous.groups,
          previous.photosById,
        );
        const selectedGroupId = resolveSelectedGroupId(before.selectedGroupId, previous.groups);

        set((state) => {
          state.past = past;
          state.future = future;
          assignSnapshot(state, previous);
          state.focusedPhotoId = focusedPhotoId;
          state.selectedGroupId = selectedGroupId;
          if (state.zoomedPhotoId && !previous.photosById[state.zoomedPhotoId]) {
            state.zoomedPhotoId = null;
          }
        });
        persist();
      },

      redo: () => {
        lastCoalescedSkuGroupId = null;
        const before = get();
        if (before.future.length === 0) return;

        const next = before.future[before.future.length - 1];
        const currentSnapshot = takeSnapshot(before);
        const future = before.future.slice(0, -1);
        const past = [...before.past, currentSnapshot].slice(-APP_CONFIG.UNDO_HISTORY_LIMIT);
        const focusedPhotoId = resolveFocusedPhotoId(
          before.focusedPhotoId,
          next.groups,
          next.photosById,
        );
        const selectedGroupId = resolveSelectedGroupId(before.selectedGroupId, next.groups);

        set((state) => {
          state.past = past;
          state.future = future;
          assignSnapshot(state, next);
          state.focusedPhotoId = focusedPhotoId;
          state.selectedGroupId = selectedGroupId;
          if (state.zoomedPhotoId && !next.photosById[state.zoomedPhotoId]) {
            state.zoomedPhotoId = null;
          }
        });
        persist();
      },

      checkPendingRecovery: () => {
        void loadSavedSessionSummary().then((summary) => {
          set((state) => {
            state.pendingRecovery = summary;
          });
        });
      },

      resumeSavedSession: async () => {
        lastCoalescedSkuGroupId = null;
        importToken += 1;
        set((state) => {
          state.isHydratingSession = true;
        });

        const loaded = await loadSavedSessionWithBlobs();
        if (!loaded) {
          set((state) => {
            state.isHydratingSession = false;
          });
          return;
        }

        const { session, blobs, missingBlobIds } = loaded;

        thumbnailPool.revokeAll();
        clearPhotoBlobs();
        setPhotoBlobs(blobs);

        const snapshot = session.snapshot;
        const activeStep: WorkflowStep =
          session.activeStep === 'import' ? 'split' : session.activeStep;
        const focusedPhotoId = firstExistingPhotoId(
          snapshot.groups,
          snapshot.photosById,
        );

        set((state) => {
          assignSnapshot(state, snapshot);
          state.metrics = session.metrics;
          state.skippedFiles = session.skippedFiles;
          state.totalImportedBytes = session.totalImportedBytes;
          state.activeStep = activeStep;
          state.pendingRecovery = null;
          state.isHydratingSession = false;
          state.past = [];
          state.future = [];
          state.focusedPhotoId = focusedPhotoId;
          state.zoomedPhotoId = null;
          state.toastMessage = null;
          state.selectedGroupId = snapshot.groups[0]?.id ?? null;
          state.focusSkuRequestSeq = 0;
          state.storageWarning =
            missingBlobIds.length > 0 ? MISSING_BLOB_WARNING : null;
        });
      },

      discardSavedSession: async () => {
        await clearSavedSession();
        set((state) => {
          state.pendingRecovery = null;
        });
      },

      resetBatch: () => {
        lastCoalescedSkuGroupId = null;
        importToken += 1;
        thumbnailPool.revokeAll();
        clearPhotoBlobs();
        void clearSavedSession();
        set((state) => {
          Object.assign(state, createInitialBatchData());
        });
      },
    };
  }),
);
