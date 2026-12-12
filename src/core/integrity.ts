/**
 * Pre-export conservation audit (see docs/goal1-demo/04 §6).
 * Pure TypeScript — no DOM or React imports.
 */
import { detectSkuConflicts, sanitizeSkuForPath } from './sku';
import type {
  BatchStateSnapshot,
  BlockingIssue,
  IntegrityReport,
  WarningIssue,
} from './types';

export type IntegrityAuditState = Pick<
  BatchStateSnapshot,
  'photosById' | 'groups' | 'exportConfig'
>;

export function auditBatchIntegrity(state: IntegrityAuditState): IntegrityReport {
  const { photosById, groups } = state;
  const totalImported = Object.keys(photosById).length;

  const referenceCounts = new Map<string, number>();
  const assignedKnown = new Set<string>();

  let unknownRefCount = 0;
  let markerRoleLeak = false;
  let invalidMarkerAssignment = false;

  const emptySkuGroupIds: string[] = [];
  const emptyGroupIds: string[] = [];
  const invalidCoverGroupIds: string[] = [];
  const singlePhotoGroupIds: string[] = [];
  const sanitizedWarnings: Array<{ groupId: string; skuSafe: string }> = [];

  const addReference = (id: string): void => {
    const photo = photosById[id];
    if (!photo) {
      unknownRefCount += 1;
      return;
    }
    referenceCounts.set(id, (referenceCounts.get(id) ?? 0) + 1);
    assignedKnown.add(id);
  };

  let exportableGroupCount = 0;
  let anyGroupHasMarker = false;

  for (const group of groups) {
    const activeIds = group.photoIds.filter((id) => photosById[id]?.role === 'active');
    if (activeIds.length > 0) exportableGroupCount += 1;
    if (activeIds.length === 1) singlePhotoGroupIds.push(group.id);
    if (activeIds.length === 0) emptyGroupIds.push(group.id);

    const rawSku = group.sku.trim();
    const skuSafe = rawSku === '' ? '' : sanitizeSkuForPath(rawSku);
    if (rawSku === '' || skuSafe === '') {
      // Empty raw SKU, or a raw SKU that sanitizes to nothing (e.g. "///", "...").
      emptySkuGroupIds.push(group.id);
    } else if (skuSafe !== rawSku) {
      sanitizedWarnings.push({ groupId: group.id, skuSafe });
    }

    if (activeIds.length > 0) {
      if (group.coverPhotoId === null || !activeIds.includes(group.coverPhotoId)) {
        invalidCoverGroupIds.push(group.id);
      }
    } else if (group.coverPhotoId !== null) {
      invalidCoverGroupIds.push(group.id);
    }

    for (const id of group.photoIds) {
      addReference(id);
      const role = photosById[id]?.role;
      if (role === 'marker') markerRoleLeak = true;
    }

    if (group.markerPhotoId !== null) {
      anyGroupHasMarker = true;
      addReference(group.markerPhotoId);
      const markerPhoto = photosById[group.markerPhotoId];
      if (markerPhoto && markerPhoto.role !== 'marker') invalidMarkerAssignment = true;
    }
  }

  let totalKnownReferences = 0;
  for (const count of referenceCounts.values()) {
    totalKnownReferences += count;
  }

  // Slot-aware classification: a photo only contributes to a count when it sits
  // in the slot that matches its role. This prevents corrupted states (a marker
  // leaked into photoIds, or an active photo bound as markerPhotoId) from
  // inflating the exportable / marker totals. Distinct ids are counted once.
  const activeIdSet = new Set<string>();
  const discardedIdSet = new Set<string>();
  const markerIdSet = new Set<string>();
  for (const group of groups) {
    for (const id of group.photoIds) {
      const role = photosById[id]?.role;
      if (role === 'active') activeIdSet.add(id);
      else if (role === 'discarded') discardedIdSet.add(id);
    }
    if (group.markerPhotoId !== null) {
      const marker = photosById[group.markerPhotoId];
      if (marker?.role === 'marker') markerIdSet.add(group.markerPhotoId);
    }
  }

  const exportedActiveCount = activeIdSet.size;
  const discardedCount = discardedIdSet.size;
  const excludedMarkerCount = markerIdSet.size;

  const unassignedCount = totalImported - assignedKnown.size;
  const duplicateRefCount = totalKnownReferences - assignedKnown.size;

  const isConserved =
    exportedActiveCount + excludedMarkerCount + discardedCount === totalImported &&
    unassignedCount === 0 &&
    duplicateRefCount === 0 &&
    unknownRefCount === 0;

  const blockingIssues: BlockingIssue[] = [];

  if (!isConserved) {
    blockingIssues.push({
      code: 'CONSERVATION_MISMATCH',
      message: `Photo conservation failed: imported ${totalImported}, active ${exportedActiveCount}, markers ${excludedMarkerCount}, discarded ${discardedCount} (unassigned ${unassignedCount}, duplicates ${duplicateRefCount}, unknown ${unknownRefCount}).`,
    });
  }

  if (exportableGroupCount === 0) {
    blockingIssues.push({
      code: 'NO_EXPORTABLE_ITEMS',
      message: 'No exportable items. Add at least one item with active photos before exporting.',
    });
  }

  for (const groupId of emptySkuGroupIds) {
    blockingIssues.push({
      code: 'EMPTY_SKU',
      message: 'An item is missing a SKU.',
      groupId,
    });
  }

  const skuConflicts = detectSkuConflicts(groups);
  if (skuConflicts.length > 0) {
    const groupIds = [...new Set(skuConflicts.flatMap((conflict) => conflict.groupIds))];
    blockingIssues.push({
      code: 'DUPLICATE_SKU',
      message:
        'Duplicate SKUs or folder-name collisions detected. Every item must have a unique SKU and folder name.',
      groupIds,
    });
  }

  for (const groupId of emptyGroupIds) {
    blockingIssues.push({
      code: 'EMPTY_GROUP',
      message: 'An item has no active photos.',
      groupId,
    });
  }

  for (const groupId of invalidCoverGroupIds) {
    blockingIssues.push({
      code: 'INVALID_COVER',
      message: 'An item cover does not point to one of its active photos.',
      groupId,
    });
  }

  if (markerRoleLeak || invalidMarkerAssignment) {
    blockingIssues.push({
      code: 'MARKER_LEAK_DETECTED',
      message:
        'Marker photo inconsistency detected: marker photos must be excluded from export lists and carry the marker role.',
    });
  }

  const warningIssues: WarningIssue[] = [];
  for (const groupId of singlePhotoGroupIds) {
    warningIssues.push({
      code: 'SINGLE_PHOTO_ITEM',
      message: 'This item only has a single photo. Confirm the split is correct.',
      groupId,
    });
  }
  if (anyGroupHasMarker) {
    for (const group of groups) {
      if (group.markerPhotoId === null) {
        const hasActive = group.photoIds.some((id) => photosById[id]?.role === 'active');
        if (hasActive) {
          warningIssues.push({
            code: 'MISSING_MARKER',
            message: 'This item has no marker photo while other items do.',
            groupId: group.id,
          });
        }
      }
    }
  }
  for (const { groupId, skuSafe } of sanitizedWarnings) {
    warningIssues.push({
      code: 'SKU_SANITIZED',
      message: `SKU contains special characters; the folder will be saved as "${skuSafe}".`,
      groupId,
      skuSafe,
    });
  }

  return {
    totalImported,
    exportedActiveCount,
    excludedMarkerCount,
    discardedCount,
    unassignedCount,
    duplicateRefCount,
    unknownRefCount,
    isConserved,
    blockingIssues,
    warningIssues,
    canExport: blockingIssues.length === 0,
  };
}
