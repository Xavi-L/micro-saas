import { ClipboardList, Upload, WandSparkles, X } from 'lucide-react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from 'react';

import { generateSkuPattern, parseSkuListText } from '../../core/sku';
import { useBatchStore, type SkuApplyMode } from '../../store/useBatchStore';

type SkuTab = 'paste' | 'pattern';

const COUNT_MAX = 1000;
const DIGITS_MAX = 12;
const START_MAX = 999_999;

const inputClass =
  'w-full rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900 shadow-sm outline-none transition-colors placeholder:text-neutral-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100';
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

interface ApplySkuModalProps {
  isOpen: boolean;
  onClose: () => void;
}

/**
 * Accessible batch SKU helper for Step 3 (spec 02 §2 Step 3.1): paste/upload a
 * list or generate a padded sequence at any time, then fill empty SKUs or
 * overwrite them all in a single undoable action.
 */
export function ApplySkuModal({ isOpen, onClose }: ApplySkuModalProps) {
  const [tab, setTab] = useState<SkuTab>('paste');
  const [draftText, setDraftText] = useState('');
  const [prefix, setPrefix] = useState('SKU-');
  const [startNumber, setStartNumber] = useState(101);
  const [digits, setDigits] = useState(3);
  const [count, setCount] = useState(0);
  const [mode, setMode] = useState<SkuApplyMode>('fill-empty');

  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const wasOpenRef = useRef(false);

  // Seed the draft from the stored list each time the modal opens.
  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      const state = useBatchStore.getState();
      setDraftText(state.importedSkuList.join('\n'));
      setCount(state.groups.length);
      setMode('fill-empty');
      requestAnimationFrame(() => closeButtonRef.current?.focus());
    }
    wasOpenRef.current = isOpen;
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const parsedSkus = useMemo(() => parseSkuListText(draftText), [draftText]);
  const patternSkus = useMemo(
    () => generateSkuPattern({ prefix, startNumber, padDigits: digits, count }),
    [prefix, startNumber, digits, count],
  );
  const activeSkus = tab === 'paste' ? parsedSkus : patternSkus;

  const patternPreview =
    patternSkus.length === 0
      ? 'No SKUs generated'
      : `${patternSkus.slice(0, 3).join(', ')}${
          patternSkus.length > 3 ? '...' : ''
        }`;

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
      setTab('paste');
    } catch {
      useBatchStore.getState().setToast('Could not read the selected SKU file.');
    }
  };

  const handleApply = (): void => {
    if (activeSkus.length === 0) return;
    const state = useBatchStore.getState();
    const emptyCount = state.groups.filter((group) => group.sku.trim() === '').length;
    const affectedCount =
      mode === 'fill-empty'
        ? Math.min(activeSkus.length, emptyCount)
        : Math.min(activeSkus.length, state.groups.length);

    state.setImportedSkuList(activeSkus);
    state.applySkuList(activeSkus, mode);
    state.setToast(`Applied SKUs to ${affectedCount} items`);
    onClose();
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="presentation"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="apply-sku-title"
        className="flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="flex items-center justify-between border-b border-neutral-200 px-4 py-3">
          <div>
            <h2 id="apply-sku-title" className="text-base font-semibold text-neutral-900">
              Apply SKU List / Auto-Number
            </h2>
            <p className="text-xs text-neutral-500">
              Fill every item at once, or overwrite the current SKUs.
            </p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            aria-label="Close SKU dialog"
            onClick={onClose}
            className="rounded-md p-1 text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          <div
            role="tablist"
            aria-label="SKU input mode"
            className="flex rounded-md border border-neutral-200 bg-neutral-100 p-0.5"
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
                onChange={(event) => setDraftText(event.target.value)}
                rows={8}
                spellCheck={false}
                placeholder={'UK-101\nUK-102\nUK-103'}
                className={`${inputClass} resize-y font-mono text-xs`}
              />

              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={handleUploadClick}
                  className="inline-flex items-center gap-1.5 rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-xs font-medium text-neutral-700 transition-colors hover:bg-neutral-100"
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  Upload .txt / .csv
                </button>
                <span className="text-xs font-medium text-neutral-700" aria-live="polite">
                  Parsed {parsedSkus.length} SKUs
                </span>
              </div>

              <p className="text-[11px] text-neutral-500">
                One SKU per line. CSV uses the first column; a &quot;sku&quot; header row
                is skipped.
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
                    onChange={(event) =>
                      setDigits(clampInteger(event.target.value, DIGITS_MAX))
                    }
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
                    onChange={(event) =>
                      setCount(clampInteger(event.target.value, COUNT_MAX))
                    }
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
            </div>
          )}
        </div>

        <footer className="shrink-0 space-y-3 border-t border-neutral-200 px-4 py-3">
          <fieldset>
            <legend className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
              Apply Mode
            </legend>
            <div className="mt-1.5 flex flex-col gap-1.5 sm:flex-row sm:gap-5">
              <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-neutral-700">
                <input
                  type="radio"
                  name="sku-apply-mode"
                  value="fill-empty"
                  checked={mode === 'fill-empty'}
                  onChange={() => setMode('fill-empty')}
                  className="h-3.5 w-3.5 accent-blue-600"
                />
                Fill empty SKUs only
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-neutral-700">
                <input
                  type="radio"
                  name="sku-apply-mode"
                  value="overwrite-all"
                  checked={mode === 'overwrite-all'}
                  onChange={() => setMode('overwrite-all')}
                  className="h-3.5 w-3.5 accent-blue-600"
                />
                Overwrite all SKUs
              </label>
            </div>
          </fieldset>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-sm font-medium text-neutral-700 transition-colors hover:bg-neutral-100"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleApply}
              disabled={activeSkus.length === 0}
              className="inline-flex items-center gap-1.5 rounded-md bg-neutral-900 px-3.5 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Apply SKUs ({activeSkus.length})
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
