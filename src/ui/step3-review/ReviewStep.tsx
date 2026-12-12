import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { auditBatchIntegrity } from '../../core/integrity';
import { detectSkuConflicts } from '../../core/sku';
import { useBatchStore } from '../../store/useBatchStore';
import { isEditableTarget } from '../layout/useGlobalShortcuts';
import { ApplySkuModal } from './ApplySkuModal';
import { ItemSidebar } from './ItemSidebar';
import { ItemWorkbench } from './ItemWorkbench';
import { MarkerInspector } from './MarkerInspector';
import { ReviewZoomModal, type ReviewZoomTarget } from './ReviewZoomModal';

/**
 * Step 3 one-screen SKU review workbench. Left column keeps batch controls and
 * the issue-filtered item list, the center column drives rapid SKU entry and
 * per-item fixes, and the right column pins the marker reference (spec 02 §2).
 *
 * Keyboard shortcuts are scoped to this step and strictly yield inside editable
 * fields, except the Alt+Arrow item jump that is designed to work while typing.
 */
export function ReviewStep() {
  const groups = useBatchStore((state) => state.groups);
  const photosById = useBatchStore((state) => state.photosById);
  const exportConfig = useBatchStore((state) => state.exportConfig);
  const selectedGroupId = useBatchStore((state) => state.selectedGroupId);
  const activeStep = useBatchStore((state) => state.activeStep);
  const isShortcutsOpen = useBatchStore((state) => state.isShortcutsOpen);
  const focusSkuRequestSeq = useBatchStore((state) => state.focusSkuRequestSeq);

  const setSelectedGroupId = useBatchStore((state) => state.setSelectedGroupId);
  const setCoverPhoto = useBatchStore((state) => state.setCoverPhoto);
  const reorderGroupPhotos = useBatchStore((state) => state.reorderGroupPhotos);
  const rotatePhoto = useBatchStore((state) => state.rotatePhoto);
  const toggleDiscard = useBatchStore((state) => state.toggleDiscard);
  const setGroupAspectOverride = useBatchStore((state) => state.setGroupAspectOverride);

  const skuInputRef = useRef<HTMLInputElement>(null);
  const [selectedPhotoId, setSelectedPhotoId] = useState<string | null>(null);
  const [zoomTarget, setZoomTarget] = useState<ReviewZoomTarget | null>(null);
  const [isApplyModalOpen, setApplyModalOpen] = useState(false);

  const integrityReport = useMemo(
    () => auditBatchIntegrity({ photosById, groups, exportConfig }),
    [photosById, groups, exportConfig],
  );

  const skuConflicts = useMemo(() => detectSkuConflicts(groups), [groups]);

  const conflictGroupIds = useMemo(() => {
    const ids = new Set<string>();
    for (const conflict of skuConflicts) {
      for (const id of conflict.groupIds) ids.add(id);
    }
    return ids;
  }, [skuConflicts]);

  const conflictTypeByGroup = useMemo(() => {
    const map = new Map<string, 'duplicate-raw' | 'duplicate-sanitized'>();
    for (const conflict of skuConflicts) {
      for (const id of conflict.groupIds) {
        // Raw duplicates take precedence for the per-group badge copy.
        if (!map.has(id) || conflict.type === 'duplicate-raw') {
          map.set(id, conflict.type);
        }
      }
    }
    return map;
  }, [skuConflicts]);

  const selectedGroup = useMemo(() => {
    if (groups.length === 0) return null;
    return groups.find((group) => group.id === selectedGroupId) ?? groups[0];
  }, [groups, selectedGroupId]);

  const activeGroupId = selectedGroup?.id ?? null;

  // A jump from Step 4 (blocking issue fix) lands here and requests focus on the
  // active item's SKU input. The animation frame lets the new group render first.
  useEffect(() => {
    if (focusSkuRequestSeq <= 0) return;
    requestAnimationFrame(() => {
      const node = skuInputRef.current;
      if (node) {
        node.focus();
        node.select();
      }
    });
  }, [focusSkuRequestSeq]);

  // Keep the selected photo valid and inside the active group at all times.
  useEffect(() => {
    if (!selectedGroup) {
      setSelectedPhotoId(null);
      return;
    }
    if (selectedPhotoId !== null && selectedGroup.photoIds.includes(selectedPhotoId)) {
      return;
    }
    setSelectedPhotoId(selectedGroup.coverPhotoId ?? selectedGroup.photoIds[0] ?? null);
  }, [selectedGroup, selectedPhotoId]);

  const jumpItem = useCallback(
    (delta: 1 | -1, focusSkuInput: boolean) => {
      if (groups.length === 0) return;
      const currentIndex =
        activeGroupId === null
          ? -1
          : groups.findIndex((group) => group.id === activeGroupId);
      const base = currentIndex < 0 ? 0 : currentIndex;
      const nextIndex = Math.max(0, Math.min(groups.length - 1, base + delta));
      const nextGroup = groups[nextIndex];
      if (!nextGroup) return;
      if (nextGroup.id !== activeGroupId) setSelectedGroupId(nextGroup.id);
      if (focusSkuInput) {
        // Focus after the next group's SKU value has been committed so rapid
        // `Enter` entry selects the new text instead of the previous value.
        requestAnimationFrame(() => {
          const node = skuInputRef.current;
          if (node) {
            node.focus();
            node.select();
          }
        });
      }
    },
    [groups, activeGroupId, setSelectedGroupId],
  );

  // Step 3 keyboard shortcuts (spec 02 §3 lines 195–220).
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (
        activeStep !== 'review' ||
        zoomTarget !== null ||
        isShortcutsOpen ||
        isApplyModalOpen
      ) {
        return;
      }

      // Item jumps intentionally work even while the SKU input has focus.
      if (event.altKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
        event.preventDefault();
        jumpItem(event.key === 'ArrowDown' ? 1 : -1, isEditableTarget(event.target));
        return;
      }

      // Strict input-focus protection: no single-key shortcut fires while typing.
      if (isEditableTarget(event.target)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;

      const group = selectedGroup;
      if (!group) return;

      const photoId = selectedPhotoId;
      const photoIndex = photoId ? group.photoIds.indexOf(photoId) : -1;

      const selectAdjacentPhoto = (direction: number): void => {
        if (group.photoIds.length === 0) return;
        const base = photoIndex < 0 ? 0 : photoIndex;
        const nextIndex = Math.max(
          0,
          Math.min(group.photoIds.length - 1, base + direction),
        );
        const nextId = group.photoIds[nextIndex];
        if (nextId) setSelectedPhotoId(nextId);
      };

      switch (event.key) {
        case 'j':
        case 'J':
          event.preventDefault();
          jumpItem(1, false);
          return;
        case 'k':
        case 'K':
          event.preventDefault();
          jumpItem(-1, false);
          return;
        case 'ArrowLeft':
          event.preventDefault();
          selectAdjacentPhoto(-1);
          return;
        case 'ArrowRight':
          event.preventDefault();
          selectAdjacentPhoto(1);
          return;
        case 'c':
        case 'C':
          if (photoId) setCoverPhoto(group.id, photoId);
          return;
        case '[':
          if (photoIndex > 0) {
            reorderGroupPhotos(group.id, photoIndex, photoIndex - 1);
          }
          return;
        case ']':
          if (photoIndex >= 0 && photoIndex < group.photoIds.length - 1) {
            reorderGroupPhotos(group.id, photoIndex, photoIndex + 1);
          }
          return;
        case 'r':
        case 'R':
          if (photoId) {
            event.preventDefault();
            rotatePhoto(photoId, event.shiftKey ? -90 : 90);
          }
          return;
        case 'x':
        case 'X':
          if (photoId) toggleDiscard(photoId);
          return;
        case '1':
          setGroupAspectOverride(group.id, 'original', group.aspectScopeOverride);
          return;
        case '2':
          setGroupAspectOverride(group.id, '1:1', group.aspectScopeOverride);
          return;
        case '3':
          setGroupAspectOverride(group.id, '3:4', group.aspectScopeOverride);
          return;
        case 'z':
        case 'Z':
          if (photoId) {
            event.preventDefault();
            setZoomTarget({ photoId, mode: 'item' });
          }
          return;
        case 'v':
        case 'V':
          if (group.markerPhotoId) {
            event.preventDefault();
            setZoomTarget({ photoId: group.markerPhotoId, mode: 'marker' });
          }
          return;
        default:
          return;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    activeStep,
    zoomTarget,
    isShortcutsOpen,
    isApplyModalOpen,
    selectedGroup,
    selectedPhotoId,
    jumpItem,
    setCoverPhoto,
    reorderGroupPhotos,
    rotatePhoto,
    toggleDiscard,
    setGroupAspectOverride,
  ]);

  const openItemZoom = useCallback((photoId: string) => {
    setZoomTarget({ photoId, mode: 'item' });
  }, []);

  const openMarkerZoom = useCallback((photoId: string) => {
    setZoomTarget({ photoId, mode: 'marker' });
  }, []);

  const markerPhoto =
    selectedGroup?.markerPhotoId && photosById[selectedGroup.markerPhotoId]
      ? photosById[selectedGroup.markerPhotoId]
      : null;

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden">
      <ItemSidebar
        selectedGroupId={activeGroupId}
        onSelectGroup={setSelectedGroupId}
        integrityReport={integrityReport}
        conflictGroupIds={conflictGroupIds}
        onOpenApplySkuModal={() => setApplyModalOpen(true)}
      />

      {selectedGroup ? (
        <ItemWorkbench
          group={selectedGroup}
          groupIndex={groups.indexOf(selectedGroup)}
          totalGroups={groups.length}
          photosById={photosById}
          selectedPhotoId={selectedPhotoId}
          skuInputRef={skuInputRef}
          conflictType={conflictTypeByGroup.get(selectedGroup.id) ?? null}
          exportConfig={exportConfig}
          onSelectPhoto={setSelectedPhotoId}
          onZoomPhoto={openItemZoom}
          onJumpItem={jumpItem}
          onReorder={(fromIndex, toIndex) =>
            reorderGroupPhotos(selectedGroup.id, fromIndex, toIndex)
          }
        />
      ) : (
        <div className="flex min-w-0 flex-1 items-center justify-center bg-neutral-50">
          <p className="text-sm font-medium text-neutral-500">No items to review.</p>
        </div>
      )}

      {selectedGroup && (
        <MarkerInspector
          group={selectedGroup}
          markerPhoto={markerPhoto}
          exportConfig={exportConfig}
          onZoomMarker={openMarkerZoom}
        />
      )}

      <ReviewZoomModal target={zoomTarget} onClose={() => setZoomTarget(null)} />

      <ApplySkuModal
        isOpen={isApplyModalOpen}
        onClose={() => setApplyModalOpen(false)}
      />
    </div>
  );
}
