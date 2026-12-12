import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import { ClipboardList, Tag, Trash, Upload, WandSparkles } from 'lucide-react';

import { generateSkuPattern, parseSkuListText } from '../../core/sku';
import { useBatchStore } from '../../store/useBatchStore';

type SkuTab = 'paste' | 'pattern';

const COUNT_MAX = 1000;
const DIGITS_MAX = 12;
const START_MAX = 999_999;

const inputClass =
  'w-full rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900 shadow-sm outline-none transition-colors placeholder:text-neutral-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100';
const smallButtonClass =
  'inline-flex items-center gap-1.5 rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-xs font-medium text-neutral-700 transition-colors hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-40';
const tabClass = (isActive: boolean): string =>
  `flex flex-1 items-center justify-center gap-1.5 rounded px-2 py-1.5 text-xs font-semibold transition-colors ${
    isActive
      ? 'bg-white text-neutral-900 shadow-sm'
      : 'text-neutral-500 hover:text-neutral-700'
  }`;

/** Clamps a numeric input to `0..max`, treating empty/invalid input as 0. */
function clampInteger(raw: string, max: number): number {
  const parsed = Number.parseInt(raw, 10);
  if (Number.isNaN(parsed)) return 0;
  return Math.min(max, Math.max(0, parsed));
}

/**
 * Optional right-column SKU helper (spec 02 Step 1.5): paste/upload a list or
 * generate a padded sequence. Everything is stored in the batch for Step 3.
 */
export function SkuListPanel() {
  const importedSkuList = useBatchStore((state) => state.importedSkuList);
  const setImportedSkuList = useBatchStore((state) => state.setImportedSkuList);
  const setToast = useBatchStore((state) => state.setToast);

  const [tab, setTab] = useState<SkuTab>('paste');
  const [draftText, setDraftText] = useState(() => importedSkuList.join('\n'));
  const [prefix, setPrefix] = useState('SKU-');
  const [startNumber, setStartNumber] = useState(101);
  const [digits, setDigits] = useState(3);
  const [count, setCount] = useState(20);

  const uploadInputRef = useRef<HTMLInputElement>(null);

  const patternSkus = useMemo(
    () =>
      generateSkuPattern({
        prefix,
        startNumber,
        padDigits: digits,
        count,
      }),
    [prefix, startNumber, digits, count],
  );

  const patternPreview =
    patternSkus.length === 0
      ? 'No SKUs generated'
      : `${patternSkus.slice(0, 3).join(', ')}${
          patternSkus.length > 3 ? '...' : ''
        }`;

  const previewSkus = importedSkuList.slice(0, 5);

  const handleDraftChange = (event: ChangeEvent<HTMLTextAreaElement>): void => {
    const nextText = event.target.value;
    setDraftText(nextText);
    setImportedSkuList(parseSkuListText(nextText));
  };

  const handleUploadClick = (): void => {
    uploadInputRef.current?.click();
  };

  const handleUpload = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      setDraftText(text);
      setImportedSkuList(parseSkuListText(text));
      setTab('paste');
    } catch {
      setToast('Could not read the selected SKU file.');
    }
  };

  const handleClear = (): void => {
    setDraftText('');
    setImportedSkuList([]);
  };

  const handleApplyPattern = (): void => {
    if (patternSkus.length === 0) return;
    setDraftText(patternSkus.join('\n'));
    setImportedSkuList(patternSkus);
  };

  return (
    <aside className="rounded-lg border border-neutral-200 bg-white p-4 shadow-sm">
      <div className="flex items-center gap-2">
        <Tag className="h-4 w-4 shrink-0 text-neutral-500" aria-hidden="true" />
        <h2 className="text-sm font-semibold text-neutral-900">Optional SKU List</h2>
      </div>

      <div
        role="tablist"
        aria-label="SKU list input mode"
        className="mt-3 flex rounded-md border border-neutral-200 bg-neutral-100 p-0.5"
      >
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'paste'}
          onClick={() => setTab('paste')}
          className={tabClass(tab === 'paste')}
        >
          <ClipboardList className="h-3.5 w-3.5" aria-hidden="true" />
          Paste / Upload List
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'pattern'}
          onClick={() => setTab('pattern')}
          className={tabClass(tab === 'pattern')}
        >
          <WandSparkles className="h-3.5 w-3.5" aria-hidden="true" />
          Auto Pattern
        </button>
      </div>

      {tab === 'paste' ? (
        <div className="mt-3 space-y-2">
          <textarea
            value={draftText}
            onChange={handleDraftChange}
            rows={7}
            spellCheck={false}
            placeholder={'UK-101\nUK-102\nUK-103'}
            className={`${inputClass} resize-y font-mono text-xs`}
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <button type="button" onClick={handleUploadClick} className={smallButtonClass}>
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              Upload .txt / .csv
            </button>
            <span className="text-xs font-medium text-neutral-700">
              Loaded {importedSkuList.length} SKUs
            </span>
            <button
              type="button"
              onClick={handleClear}
              disabled={importedSkuList.length === 0 && draftText === ''}
              className={smallButtonClass}
            >
              <Trash className="h-3.5 w-3.5" aria-hidden="true" />
              Clear
            </button>
          </div>

          {previewSkus.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {previewSkus.map((sku, index) => (
                <span
                  key={`${sku}-${index}`}
                  className="rounded-full border border-neutral-200 bg-neutral-50 px-2 py-0.5 font-mono text-[11px] text-neutral-700"
                >
                  {sku}
                </span>
              ))}
              {importedSkuList.length > previewSkus.length && (
                <span className="text-[11px] text-neutral-500">
                  +{importedSkuList.length - previewSkus.length} more
                </span>
              )}
            </div>
          )}

          <p className="text-[11px] text-neutral-500">
            One SKU per line. CSV uses the first column; a &quot;sku&quot; header row is
            skipped.
          </p>

          <input
            ref={uploadInputRef}
            type="file"
            accept=".txt,.csv,text/plain,text/csv"
            className="hidden"
            onChange={(event) => void handleUpload(event)}
          />
        </div>
      ) : (
        <div className="mt-3 space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <label className="block text-xs font-medium text-neutral-600">
              Prefix
              <input
                type="text"
                value={prefix}
                onChange={(event) => setPrefix(event.target.value)}
                className={`mt-1 ${inputClass} font-mono`}
              />
            </label>
            <label className="block text-xs font-medium text-neutral-600">
              Start #
              <input
                type="number"
                min={0}
                max={START_MAX}
                value={startNumber}
                onChange={(event) =>
                  setStartNumber(clampInteger(event.target.value, START_MAX))
                }
                className={`mt-1 ${inputClass} tabular-nums`}
              />
            </label>
            <label className="block text-xs font-medium text-neutral-600">
              Digits
              <input
                type="number"
                min={0}
                max={DIGITS_MAX}
                value={digits}
                onChange={(event) => setDigits(clampInteger(event.target.value, DIGITS_MAX))}
                className={`mt-1 ${inputClass} tabular-nums`}
              />
            </label>
            <label className="block text-xs font-medium text-neutral-600">
              Count
              <input
                type="number"
                min={0}
                max={COUNT_MAX}
                value={count}
                onChange={(event) => setCount(clampInteger(event.target.value, COUNT_MAX))}
                className={`mt-1 ${inputClass} tabular-nums`}
              />
            </label>
          </div>

          <div className="rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2">
            <p className="text-[11px] font-medium uppercase tracking-wide text-neutral-500">
              Live preview
            </p>
            <p className="mt-0.5 truncate font-mono text-xs text-neutral-800">
              {patternPreview}
            </p>
          </div>

          <button
            type="button"
            onClick={handleApplyPattern}
            disabled={patternSkus.length === 0}
            className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-neutral-900 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <WandSparkles className="h-4 w-4" aria-hidden="true" />
            Apply Pattern ({patternSkus.length} SKUs)
          </button>
        </div>
      )}

      <p className="mt-3 border-t border-neutral-100 pt-3 text-[11px] text-neutral-500">
        SKUs will pre-fill your items in Step 3 (Review SKUs).
      </p>
    </aside>
  );
}
