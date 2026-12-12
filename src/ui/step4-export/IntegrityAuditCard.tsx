import { useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';

import type {
  BlockingIssue,
  IntegrityReport,
  ItemGroup,
  WarningIssue,
} from '../../core/types';

interface IntegrityAuditCardProps {
  report: IntegrityReport;
  groups: ReadonlyArray<ItemGroup>;
  onJumpToGroup: (groupId: string, focusSku: boolean) => void;
  onDeleteEmptyGroup: (groupId: string) => void;
}

interface GroupLabel {
  indexLabel: string;
  skuLabel: string;
}

const jumpButtonClass =
  'inline-flex items-center gap-1 rounded-md border border-red-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-red-700 transition-colors hover:bg-red-50';
const subtleJumpButtonClass =
  'inline-flex items-center gap-1 rounded-md border border-neutral-300 bg-white px-2.5 py-1 text-[11px] font-medium text-neutral-700 transition-colors hover:bg-neutral-100';

function buildGroupLabels(groups: ReadonlyArray<ItemGroup>): Map<string, GroupLabel> {
  const labels = new Map<string, GroupLabel>();
  groups.forEach((group, index) => {
    const sku = group.sku.trim();
    labels.set(group.id, {
      indexLabel: `#${String(index + 1).padStart(2, '0')}`,
      skuLabel: sku === '' ? '[Empty SKU]' : sku,
    });
  });
  return labels;
}

function describeGroup(groupId: string, labels: Map<string, GroupLabel>): string {
  const label = labels.get(groupId);
  return label ? `${label.indexLabel} ${label.skuLabel}` : groupId;
}

/** One blocking issue with its interactive fix actions. */
function BlockingIssueRow({
  issue,
  labels,
  canDeleteEmptyGroup,
  onJumpToGroup,
  onDeleteEmptyGroup,
}: {
  issue: BlockingIssue;
  labels: Map<string, GroupLabel>;
  canDeleteEmptyGroup: boolean;
  onJumpToGroup: (groupId: string, focusSku: boolean) => void;
  onDeleteEmptyGroup: (groupId: string) => void;
}) {
  if (issue.code === 'EMPTY_SKU' && issue.groupId) {
    return (
      <li className="rounded-md border border-red-200 bg-white p-3">
        <p className="text-xs font-medium text-red-800">
          Item {describeGroup(issue.groupId, labels)} is missing a SKU.
        </p>
        <div className="mt-2">
          <button
            type="button"
            className={jumpButtonClass}
            onClick={() => onJumpToGroup(issue.groupId as string, true)}
          >
            Fix SKU in Review <ArrowRight className="h-3 w-3" aria-hidden="true" />
          </button>
        </div>
      </li>
    );
  }

  if (issue.code === 'DUPLICATE_SKU') {
    const groupIds = issue.groupIds ?? [];
    return (
      <li className="rounded-md border border-red-200 bg-white p-3">
        <p className="text-xs font-medium text-red-800">{issue.message}</p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {groupIds.map((groupId) => (
            <button
              key={groupId}
              type="button"
              className={jumpButtonClass}
              onClick={() => onJumpToGroup(groupId, true)}
            >
              Fix {labels.get(groupId)?.indexLabel ?? groupId} in Review{' '}
              <ArrowRight className="h-3 w-3" aria-hidden="true" />
            </button>
          ))}
        </div>
      </li>
    );
  }

  if (issue.code === 'EMPTY_GROUP' && issue.groupId) {
    return (
      <li className="rounded-md border border-red-200 bg-white p-3">
        <p className="text-xs font-medium text-red-800">
          Item {describeGroup(issue.groupId, labels)} has no active photos.
        </p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          <button
            type="button"
            disabled={!canDeleteEmptyGroup}
            className={subtleJumpButtonClass}
            onClick={() => onDeleteEmptyGroup(issue.groupId as string)}
          >
            <Trash2 className="h-3 w-3" aria-hidden="true" />
            Delete Empty Group
          </button>
          <button
            type="button"
            className={jumpButtonClass}
            onClick={() => onJumpToGroup(issue.groupId as string, false)}
          >
            Inspect in Review <ArrowRight className="h-3 w-3" aria-hidden="true" />
          </button>
        </div>
        {!canDeleteEmptyGroup && (
          <p className="mt-1.5 text-[11px] text-red-700">
            At least one item must remain in the batch.
          </p>
        )}
      </li>
    );
  }

  // CONSERVATION_MISMATCH, NO_EXPORTABLE_ITEMS, INVALID_COVER, MARKER_LEAK_DETECTED.
  return (
    <li className="rounded-md border border-red-200 bg-white p-3">
      <p className="text-xs font-medium text-red-800">{issue.message}</p>
      {issue.groupId && (
        <div className="mt-2">
          <button
            type="button"
            className={jumpButtonClass}
            onClick={() => onJumpToGroup(issue.groupId as string, false)}
          >
            Inspect in Review <ArrowRight className="h-3 w-3" aria-hidden="true" />
          </button>
        </div>
      )}
    </li>
  );
}

/** One non-blocking warning with an optional Review jump. */
function WarningIssueRow({
  issue,
  labels,
  onJumpToGroup,
}: {
  issue: WarningIssue;
  labels: Map<string, GroupLabel>;
  onJumpToGroup: (groupId: string, focusSku: boolean) => void;
}) {
  const labelMap: Record<WarningIssue['code'], string> = {
    SINGLE_PHOTO_ITEM: 'Single Photo Item',
    MISSING_MARKER: 'Missing Marker',
    SKU_SANITIZED: 'SKU Sanitized',
  };

  return (
    <li className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="rounded bg-amber-200 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-900">
        {labelMap[issue.code]}
      </span>
      <span className="min-w-0 flex-1 text-xs text-amber-900">
        {issue.groupId && (
          <span className="font-medium">{describeGroup(issue.groupId, labels)} · </span>
        )}
        {issue.message}
      </span>
      {issue.groupId && (
        <button
          type="button"
          className="inline-flex items-center gap-1 rounded border border-amber-300 bg-white px-2 py-0.5 text-[11px] font-medium text-amber-900 transition-colors hover:bg-amber-100"
          onClick={() => onJumpToGroup(issue.groupId as string, false)}
        >
          Review <ArrowRight className="h-3 w-3" aria-hidden="true" />
        </button>
      )}
    </li>
  );
}

/**
 * Step 4 conservation dashboard, blocking-issue fixes and optional warnings
 * (spec 02 §2 Step 4.1).
 */
export function IntegrityAuditCard({
  report,
  groups,
  onJumpToGroup,
  onDeleteEmptyGroup,
}: IntegrityAuditCardProps) {
  // Stable labels for this render pass; keys use group ids so lookup is safe.
  const labels = buildGroupLabels(groups);
  const hasMarkerLeak = report.blockingIssues.some(
    (issue) => issue.code === 'MARKER_LEAK_DETECTED',
  );
  const isHealthy = report.isConserved && !hasMarkerLeak;
  const [showAllWarnings, setShowAllWarnings] = useState(false);

  const visibleWarnings = showAllWarnings
    ? report.warningIssues
    : report.warningIssues.slice(0, 8);

  return (
    <section className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center gap-2">
        <ShieldCheck className="h-4 w-4 text-neutral-600" aria-hidden="true" />
        <h2 className="text-sm font-semibold text-neutral-900">Pre-Export Integrity Audit</h2>
        <span
          className={`ml-auto inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
            isHealthy
              ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
              : 'border-red-300 bg-red-50 text-red-800'
          }`}
        >
          {isHealthy ? (
            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
          ) : (
            <ShieldAlert className="h-3 w-3" aria-hidden="true" />
          )}
          {isHealthy ? 'Conserved' : 'Needs Attention'}
        </span>
      </div>

      {/* Conservation dashboard */}
      <div className="mt-3 rounded-lg border border-neutral-200 bg-neutral-50 p-3">
        <p className="text-xs font-semibold text-neutral-900">
          Total Imported Supported Photos:{' '}
          <span className="font-mono tabular-nums">{report.totalImported}</span>
        </p>
        <p className="mt-1 font-mono text-[11px] text-neutral-600">
          = Exported Item Photos ({report.exportedActiveCount}) + Excluded Marker Photos (
          {report.excludedMarkerCount}) + Discarded Photos ({report.discardedCount})
        </p>

        {isHealthy ? (
          <div className="mt-2 flex flex-wrap items-center gap-1.5 rounded-md border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800">
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            100% Accounted For · 0 Unassigned · 0 Markers in Export
          </div>
        ) : (
          <div className="mt-2 flex items-start gap-2 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              <span className="font-semibold">Photo conservation failed.</span> Imported{' '}
              {report.totalImported}, but accounted for {report.exportedActiveCount} active +{' '}
              {report.excludedMarkerCount} markers + {report.discardedCount} discarded (
              {report.unassignedCount} unassigned, {report.duplicateRefCount} duplicate
              references, {report.unknownRefCount} unknown). Export stays blocked until every
              photo is accounted for.
            </span>
          </div>
        )}
      </div>

      {/* Blocking issues */}
      {report.blockingIssues.length > 0 && (
        <div className="mt-3 rounded-lg border border-red-300 bg-red-50 p-3">
          <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-red-800">
            <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
            Blocking Issues ({report.blockingIssues.length})
          </p>
          <ul className="mt-2 space-y-2">
            {report.blockingIssues.map((issue, index) => (
              <BlockingIssueRow
                key={`${issue.code}-${issue.groupId ?? issue.groupIds?.join('-') ?? index}`}
                issue={issue}
                labels={labels}
                canDeleteEmptyGroup={groups.length > 1}
                onJumpToGroup={onJumpToGroup}
                onDeleteEmptyGroup={onDeleteEmptyGroup}
              />
            ))}
          </ul>
        </div>
      )}

      {/* Non-blocking warnings */}
      {report.warningIssues.length > 0 && (
        <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3">
          <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-amber-900">
            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
            Warnings (Optional — Export Allowed) ({report.warningIssues.length})
          </p>
          <ul className="mt-2 space-y-1.5">
            {visibleWarnings.map((issue, index) => (
              <WarningIssueRow
                key={`${issue.code}-${issue.groupId ?? index}`}
                issue={issue}
                labels={labels}
                onJumpToGroup={onJumpToGroup}
              />
            ))}
          </ul>
          {report.warningIssues.length > visibleWarnings.length && (
            <button
              type="button"
              className="mt-2 text-[11px] font-semibold text-amber-900 underline-offset-2 hover:underline"
              onClick={() => setShowAllWarnings(true)}
            >
              Show all {report.warningIssues.length} warnings
            </button>
          )}
        </div>
      )}
    </section>
  );
}
