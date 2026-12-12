import { AlertCircle, CheckCircle2, ListFilter, WandSparkles } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { sanitizeSkuForPath } from '../../core/sku';
import type { AspectPreset, AspectScope, IntegrityReport } from '../../core/types';
import { useBatchStore } from '../../store/useBatchStore';

interface ItemSidebarProps {
  selectedGroupId: string | null;
  onSelectGroup: (groupId: string) => void;
  integrityReport: IntegrityReport;
  conflictGroupIds: ReadonlySet<string>;
  onOpenApplySkuModal: () => void;
}

const ASPECT_OPTIONS: ReadonlyArray<{ value: AspectPreset; label: string }> = [
  { value: 'original', label: 'Original' },
  { value: '1:1', label: '1:1 Square' },
  { value: '3:4', label: '3:4 Portrait' },
];

const ASPECT_SCOPE_OPTIONS: ReadonlyArray<{ value: AspectScope; label: string }> = [
  { value: 'all', label: 'All Photos' },
  { value: 'cover-only', label: 'Cover Only' },
];

const selectClass =
  'w-full rounded-md border border-neutral-300 bg-white px-2 py-1 text-xs font-medium text-neutral-800 shadow-sm outline-none transition-colors focus:border-blue-500 focus:ring-2 focus:ring-blue-100';

/**
 * Step 3 left column: batch SKU/aspect controls plus a filterable item list that
 * flags empty SKUs, duplicate SKUs and empty groups at a glance (spec 02 §2).
 */
export function ItemSidebar({
  selectedGroupId,
  onSelectGroup,
  integrityReport,
  conflictGroupIds,
  onOpenApplySkuModal,
}: ItemSidebarProps) {
  const groups = useBatchStore((state) => state.groups);
  const photosById = useBatchStore((state) => state.photosById);
  const exportConfig = useBatchStore((state) => state.exportConfig);
  const setBatchExportConfig = useBatchStore((state) => state.setBatchExportConfig);
  const setActiveStep = useBatchStore((state) => state.setActiveStep);

  const [showIssuesOnly, setShowIssuesOnly] = useState(false);

  const selectedRowRef = useRef<HTMLButtonElement | null>(null);

  const activeCountByGroup = useMemo(() => {
    const counts = new Map<string, number>();
    for (const group of groups) {
      let count = 0;
      for (const id of group.photoIds) {
        if (photosById[id]?.role === 'active') count += 1;
      }
      counts.set(group.id, count);
    }
    return counts;
  }, [groups, photosById]);

  // Issue set: duplicate/colliding SKUs plus the integrity report's empty SKU
  // and empty-group findings. Used for both the row badge and the filter count.
  const issueGroupIds = useMemo(() => {
    const ids = new Set<string>(conflictGroupIds);
    for (const issue of integrityReport.blockingIssues) {
      if (issue.code === 'EMPTY_SKU' || issue.code === 'EMPTY_GROUP') {
        if (issue.groupId) ids.add(issue.groupId);
      } else if (issue.code === 'DUPLICATE_SKU') {
        for (const id of issue.groupIds ?? []) ids.add(id);
      }
    }
    return ids;
  }, [conflictGroupIds, integrityReport.blockingIssues]);

  const visibleGroups = useMemo(
    () => (showIssuesOnly ? groups.filter((group) => issueGroupIds.has(group.id)) : groups),
    [groups, issueGroupIds, showIssuesOnly],
  );

  // Keep the keyboard-selected row visible without moving the whole page.
  useEffect(() => {
    selectedRowRef.current?.scrollIntoView({ block: 'nearest' });
  }, [selectedGroupId]);

  return (
    <aside className="flex min-h-0 w-[260px] shrink-0 flex-col border-r border-neutral-200 bg-white">
      <div className="shrink-0 space-y-2.5 border-b border-neutral-200 p-3">
        <button
          type="button"
          onClick={onOpenApplySkuModal}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-neutral-800 transition-colors hover:bg-neutral-100"
        >
          <WandSparkles className="h-3.5 w-3.5" aria-hidden="true" />
          Apply SKU List / Auto-Number
        </button>

        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
            Batch Aspect
          </p>
          <label className="block text-[11px] font-medium text-neutral-600">
            Default
            <select
              value={exportConfig.defaultAspect}
              onChange={(event) =>
                setBatchExportConfig({
                  defaultAspect: event.target.value as AspectPreset,
                })
              }
              className={`mt-0.5 ${selectClass}`}
            >
              {ASPECT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-[11px] font-medium text-neutral-600">
            Apply to
            <select
              value={exportConfig.defaultAspectScope}
              onChange={(event) =>
                setBatchExportConfig({
                  defaultAspectScope: event.target.value as AspectScope,
                })
              }
              className={`mt-0.5 ${selectClass}`}
            >
              {ASPECT_SCOPE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto py-1">
        {visibleGroups.length === 0 ? (
          <p className="px-3 py-6 text-center text-xs text-neutral-500">
            {groups.length === 0
              ? 'No items yet.'
              : 'No items match the current filter.'}
          </p>
        ) : (
          visibleGroups.map((group) => {
            const groupIndex = groups.indexOf(group);
            const activeCount = activeCountByGroup.get(group.id) ?? 0;
            const rawSku = group.sku.trim();
            const safeSku = rawSku === '' ? '' : sanitizeSkuForPath(rawSku);
            const isEmptySku = rawSku === '' || safeSku === '';
            const isConflict = conflictGroupIds.has(group.id);
            const isIssue = isEmptySku || isConflict || activeCount === 0;
            const isSelected = group.id === selectedGroupId;
            const indexLabel = `#${String(groupIndex + 1).padStart(2, '0')}`;

            return (
              <button
                key={group.id}
                type="button"
                ref={isSelected ? selectedRowRef : null}
                aria-current={isSelected ? 'true' : undefined}
                onClick={() => onSelectGroup(group.id)}
                className={`flex w-full items-center gap-2 border-l-2 px-2.5 py-1.5 text-left transition-colors ${
                  isSelected
                    ? 'border-l-blue-600 bg-blue-50'
                    : 'border-l-transparent hover:bg-neutral-50'
                }`}
              >
                <span className="w-7 shrink-0 font-mono text-[11px] tabular-nums text-neutral-500">
                  {indexLabel}
                </span>

                {isIssue ? (
                  <AlertCircle
                    className="h-3.5 w-3.5 shrink-0 text-red-600"
                    aria-label="Needs attention"
                  />
                ) : (
                  <CheckCircle2
                    className="h-3.5 w-3.5 shrink-0 text-emerald-600"
                    aria-label="Valid"
                  />
                )}

                <span
                  className={`min-w-0 flex-1 truncate text-xs ${
                    isEmptySku
                      ? 'italic text-red-600'
                      : 'font-medium text-neutral-900'
                  }`}
                  title={isEmptySku ? 'Empty or invalid SKU' : rawSku}
                >
                  {isEmptySku ? '[Empty]' : rawSku}
                </span>

                {isConflict && (
                  <span className="shrink-0 rounded bg-red-600 px-1 py-0.5 text-[9px] font-bold uppercase tracking-wide text-white">
                    DUP
                  </span>
                )}

                {activeCount === 0 ? (
                  <span className="shrink-0 rounded bg-red-600 px-1 py-0.5 text-[10px] font-bold tabular-nums text-white">
                    0
                  </span>
                ) : (
                  <span className="shrink-0 text-[11px] tabular-nums text-neutral-500">
                    ({activeCount})
                  </span>
                )}
              </button>
            );
          })
        )}
      </div>

      <div className="shrink-0 space-y-2 border-t border-neutral-200 p-3">
        <button
          type="button"
          aria-pressed={showIssuesOnly}
          onClick={() => setShowIssuesOnly((current) => !current)}
          className={`inline-flex w-full items-center justify-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors ${
            showIssuesOnly
              ? 'border-red-300 bg-red-50 text-red-800'
              : 'border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-100'
          }`}
        >
          <ListFilter className="h-3.5 w-3.5" aria-hidden="true" />
          Show Issues Only ({issueGroupIds.size})
        </button>

        <button
          type="button"
          disabled={groups.length === 0}
          onClick={() => setActiveStep('export')}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-neutral-900 px-3 py-2 text-sm font-semibold text-white transition-colors hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Verify &amp; Export →
        </button>
      </div>
    </aside>
  );
}
