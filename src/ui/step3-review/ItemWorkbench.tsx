import { AlertCircle } from 'lucide-react';
import type { KeyboardEvent as ReactKeyboardEvent, RefObject } from 'react';

import { sanitizeSkuForPath } from '../../core/sku';
import type { BatchExportConfig, ItemGroup, PhotoAsset } from '../../core/types';
import { useBatchStore } from '../../store/useBatchStore';
import { AspectPreview } from './AspectPreview';
import { SortablePhotoGrid } from './SortablePhotoGrid';

type ConflictType = 'duplicate-raw' | 'duplicate-sanitized';

interface ItemWorkbenchProps {
  group: ItemGroup;
  groupIndex: number;
  totalGroups: number;
  photosById: Record<string, PhotoAsset>;
  selectedPhotoId: string | null;
  skuInputRef: RefObject<HTMLInputElement | null>;
  conflictType: ConflictType | null;
  exportConfig: BatchExportConfig;
  onSelectPhoto: (photoId: string) => void;
  onZoomPhoto: (photoId: string) => void;
  onJumpItem: (delta: 1 | -1, focusSkuInput: boolean) => void;
  onReorder: (fromIndex: number, toIndex: number) => void;
}

interface WorkbenchButtonProps {
  label: string;
  onClick: () => void;
  disabled?: boolean;
}

function WorkbenchButton({ label, onClick, disabled = false }: WorkbenchButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex items-center rounded-md border border-neutral-300 bg-white px-2.5 py-1 text-[11px] font-medium text-neutral-700 transition-colors hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-40"
    >
      {label}
    </button>
  );
}

/**
 * Step 3 center column: rapid SKU review header, empty-group recovery banner,
 * live zero-crop aspect preview, batch grouping fixes and the draggable photo
 * grid (spec 02 §2 Step 3).
 */
export function ItemWorkbench({
  group,
  groupIndex,
  totalGroups,
  photosById,
  selectedPhotoId,
  skuInputRef,
  conflictType,
  exportConfig,
  onSelectPhoto,
  onZoomPhoto,
  onJumpItem,
  onReorder,
}: ItemWorkbenchProps) {
  const setGroupSku = useBatchStore((state) => state.setGroupSku);
  const restoreGroupDiscardedPhotos = useBatchStore(
    (state) => state.restoreGroupDiscardedPhotos,
  );
  const removeEmptyGroup = useBatchStore((state) => state.removeEmptyGroup);
  const moveBoundaryPhotoToPrev = useBatchStore((state) => state.moveBoundaryPhotoToPrev);
  const moveBoundaryPhotoToNext = useBatchStore((state) => state.moveBoundaryPhotoToNext);
  const mergeWithPreviousGroup = useBatchStore((state) => state.mergeWithPreviousGroup);
  const splitGroupBeforePhoto = useBatchStore((state) => state.splitGroupBeforePhoto);
  const rotateGroupPhotos = useBatchStore((state) => state.rotateGroupPhotos);

  const activeIds = group.photoIds.filter((id) => photosById[id]?.role === 'active');
  const activeCount = activeIds.length;
  const discardedCount = group.photoIds.filter(
    (id) => photosById[id]?.role === 'discarded',
  ).length;

  const rawSku = group.sku.trim();
  const safeSku = rawSku === '' ? '' : sanitizeSkuForPath(rawSku);
  const selectedIndex = selectedPhotoId ? group.photoIds.indexOf(selectedPhotoId) : -1;

  const previewPhoto =
    (selectedPhotoId ? photosById[selectedPhotoId] : null) ??
    (group.coverPhotoId ? photosById[group.coverPhotoId] : null) ??
    (group.photoIds[0] ? photosById[group.photoIds[0]] : null) ??
    null;

  let validationLabel = 'Valid ✓';
  let validationIsError = false;
  if (rawSku === '' || safeSku === '') {
    validationLabel = 'Empty SKU';
    validationIsError = true;
  } else if (conflictType === 'duplicate-raw') {
    validationLabel = 'Duplicate SKU';
    validationIsError = true;
  } else if (conflictType === 'duplicate-sanitized') {
    validationLabel = 'Folder Collision';
    validationIsError = true;
  }

  const handleSkuKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    onJumpItem(event.shiftKey ? -1 : 1, true);
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-y-auto bg-neutral-50 px-5 py-4">
      <section className="shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold text-neutral-900">
            Item #{groupIndex + 1} of {totalGroups}
          </h2>
          <span className="inline-flex items-center rounded-full border border-neutral-200 bg-white px-2 py-0.5 text-[11px] font-medium text-neutral-600">
            {activeCount} active
          </span>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-2">
          <input
            ref={skuInputRef}
            type="text"
            value={group.sku}
            onChange={(event) => setGroupSku(group.id, event.target.value)}
            onKeyDown={handleSkuKeyDown}
            placeholder="Enter SKU (e.g. UK-104)"
            aria-label="SKU"
            spellCheck={false}
            autoComplete="off"
            className="w-64 rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-sm font-medium text-neutral-900 shadow-sm outline-none transition-colors placeholder:text-neutral-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
          />
          <span
            className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
              validationIsError
                ? 'border-red-300 bg-red-50 text-red-700'
                : 'border-emerald-300 bg-emerald-50 text-emerald-700'
            }`}
          >
            {validationLabel}
          </span>
        </div>

        {rawSku !== '' && safeSku !== '' && safeSku !== rawSku && (
          <p className="mt-1.5">
            <span className="inline-flex items-center gap-1 rounded border border-neutral-200 bg-neutral-100 px-2 py-0.5 font-mono text-[11px] text-neutral-700">
              <span className="font-sans">Folder name:</span>
              {safeSku}
            </span>
          </p>
        )}

        {rawSku !== '' && safeSku === '' && (
          <p className="mt-1.5 text-[11px] font-medium text-red-600">
            SKU contains no valid folder characters.
          </p>
        )}

        <p className="mt-1.5 text-[11px] text-neutral-500">
          Enter → Next item SKU · Shift+Enter → Previous · Esc to leave input
        </p>
      </section>

      {activeCount === 0 && (
        <section className="mt-3 shrink-0 rounded-md border border-red-200 bg-red-50 p-3">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-red-800">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            This item has 0 active photos and will block export.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {discardedCount > 0 && (
              <button
                type="button"
                onClick={() => restoreGroupDiscardedPhotos(group.id)}
                className="inline-flex items-center rounded-md border border-red-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-red-700 transition-colors hover:bg-red-100"
              >
                Restore Discarded Photos
              </button>
            )}
            <button
              type="button"
              disabled={totalGroups <= 1}
              onClick={() => removeEmptyGroup(group.id)}
              className="inline-flex items-center rounded-md border border-neutral-300 bg-white px-2.5 py-1 text-[11px] font-medium text-neutral-700 transition-colors hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Remove Empty Group
            </button>
          </div>
        </section>
      )}

      <section className="mt-3 h-[340px] shrink-0">
        <AspectPreview
          group={group}
          photo={previewPhoto}
          exportConfig={exportConfig}
          onZoom={onZoomPhoto}
        />
      </section>

      <section className="mt-3 flex shrink-0 flex-wrap items-center gap-1.5 border-y border-neutral-200 py-2">
        <WorkbenchButton
          label="Move 1st to Prev"
          disabled={groupIndex === 0 || group.photoIds.length === 0}
          onClick={() => moveBoundaryPhotoToPrev(group.id)}
        />
        <WorkbenchButton
          label="Move Last to Next"
          disabled={groupIndex >= totalGroups - 1 || group.photoIds.length === 0}
          onClick={() => moveBoundaryPhotoToNext(group.id)}
        />
        <WorkbenchButton
          label="Merge with Prev"
          disabled={groupIndex === 0}
          onClick={() => mergeWithPreviousGroup(group.id)}
        />
        <WorkbenchButton
          label="Split Before Selected"
          disabled={selectedIndex <= 0}
          onClick={() => {
            if (selectedPhotoId) splitGroupBeforePhoto(group.id, selectedPhotoId);
          }}
        />
        <WorkbenchButton
          label="Rotate All +90°"
          disabled={activeCount === 0}
          onClick={() => rotateGroupPhotos(group.id, 90)}
        />
      </section>

      <section className="mt-3">
        <SortablePhotoGrid
          group={group}
          photosById={photosById}
          selectedPhotoId={selectedPhotoId}
          onSelectPhoto={onSelectPhoto}
          onZoomPhoto={onZoomPhoto}
          onReorder={onReorder}
        />
      </section>
    </div>
  );
}
