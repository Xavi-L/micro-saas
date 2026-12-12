import { FolderTree, RotateCcw } from 'lucide-react';

import type {
  AspectPreset,
  AspectScope,
  BatchExportConfig,
  ExportPlan,
  ItemGroup,
  MaxEdgeOption,
} from '../../core/types';

interface ExportSettingsProps {
  exportConfig: BatchExportConfig;
  groups: ReadonlyArray<ItemGroup>;
  plan: ExportPlan;
  onChangeMaxEdge: (maxEdgePx: MaxEdgeOption) => void;
  onBackToReview: () => void;
}

const ASPECT_LABELS: Record<AspectPreset, string> = {
  original: 'Original',
  '1:1': '1:1 Square',
  '3:4': '3:4 Portrait',
};

const SCOPE_LABELS: Record<AspectScope, string> = {
  all: 'All Photos',
  'cover-only': 'Cover Only',
};

const RESOLUTION_OPTIONS: ReadonlyArray<{
  value: MaxEdgeOption;
  label: string;
  helper: string;
}> = [
  {
    value: 2048,
    label: 'Listing Optimized (Max 2048px)',
    helper:
      'Recommended — exceeds eBay 1600px zoom & stays well within Safari canvas limits',
  },
  {
    value: 3000,
    label: 'High Resolution (Max 3000px)',
    helper: 'Larger file size; higher detail for archival',
  },
];

/** Short label for a folder in the tree when a sanitized SKU collapses to empty. */
function folderLabel(skuFolder: string): string {
  return skuFolder === '' ? '[empty-sku]' : skuFolder;
}

/**
 * Step 4 export options: aspect-mode summary, output resolution cap and the
 * output structure preview tree (spec 02 §2 Step 4.2).
 */
export function ExportSettings({
  exportConfig,
  groups,
  plan,
  onChangeMaxEdge,
  onBackToReview,
}: ExportSettingsProps) {
  const overrideCount = groups.filter(
    (group) => group.aspectOverride !== null || group.aspectScopeOverride !== null,
  ).length;

  const previewItems = plan.items.slice(0, 3);

  return (
    <section className="rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center gap-2">
        <FolderTree className="h-4 w-4 text-neutral-600" aria-hidden="true" />
        <h2 className="text-sm font-semibold text-neutral-900">Export Options</h2>
      </div>

      {/* Aspect mode summary */}
      <div className="mt-3 rounded-lg border border-neutral-200 bg-neutral-50 p-3">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
          Batch Aspect Mode
        </p>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-neutral-800">
          <span className="font-semibold">{ASPECT_LABELS[exportConfig.defaultAspect]}</span>
          <span className="text-neutral-400">·</span>
          <span>{SCOPE_LABELS[exportConfig.defaultAspectScope]}</span>
          <span className="text-neutral-400">·</span>
          <span className="text-neutral-600">
            {overrideCount === 0
              ? 'No per-item overrides'
              : `${overrideCount} item${overrideCount === 1 ? '' : 's'} with per-item overrides`}
          </span>
          <button
            type="button"
            onClick={onBackToReview}
            className="ml-auto inline-flex items-center gap-1 rounded-md border border-neutral-300 bg-white px-2.5 py-1 text-[11px] font-medium text-neutral-700 transition-colors hover:bg-neutral-100"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            Change in Review
          </button>
        </div>
      </div>

      {/* Output resolution cap */}
      <fieldset className="mt-3">
        <legend className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
          Output Resolution Cap
        </legend>
        <p className="mt-1 text-[11px] text-neutral-500">
          Applies only when rotating or adding aspect padding.
        </p>
        <div className="mt-2 space-y-1.5">
          {RESOLUTION_OPTIONS.map((option) => {
            const isSelected = exportConfig.maxEdgePx === option.value;
            return (
              <label
                key={option.value}
                className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 transition-colors ${
                  isSelected
                    ? 'border-blue-300 bg-blue-50/60'
                    : 'border-neutral-200 bg-white hover:bg-neutral-50'
                }`}
              >
                <input
                  type="radio"
                  name="max-edge-px"
                  value={option.value}
                  checked={isSelected}
                  onChange={() => onChangeMaxEdge(option.value)}
                  className="mt-0.5 h-3.5 w-3.5 accent-blue-600"
                />
                <span className="min-w-0">
                  <span className="block text-xs font-semibold text-neutral-900">
                    {option.label}
                  </span>
                  <span className="block text-[11px] text-neutral-500">{option.helper}</span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      {/* Output structure preview */}
      <div className="mt-3">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
          Output Structure
        </p>
        <div className="mt-1.5 overflow-x-auto rounded-lg border border-neutral-200 bg-neutral-50 p-3">
          <div className="min-w-max font-mono text-[11px] leading-5 text-neutral-700">
            <div className="font-semibold text-neutral-900">{plan.rootFolder}/</div>
            <div>├── manifest.csv</div>
            <div>├── photo_mapping.csv</div>
            {previewItems.map((item, index) => {
              const folder = folderLabel(item.skuFolder);
              const cover = item.photos[0];
              const second = item.photos[1];
              const extension = cover?.extension ?? 'jpg';
              return (
                <div key={`${item.skuFolder}-${index}`}>
                  <div>├── {folder}/</div>
                  <div>
                    │   ├──{' '}
                    {cover?.outputFileName ?? `${folder}_01.${extension}`} (Cover)
                  </div>
                  <div>
                    │   └──{' '}
                    {second?.outputFileName ?? `${folder}_02.${extension}`} ...
                  </div>
                </div>
              );
            })}
            <div>└── ... ({plan.items.length} SKU folders total)</div>
          </div>
        </div>
      </div>
    </section>
  );
}
