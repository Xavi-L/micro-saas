import { useEffect, useRef } from 'react';

import { useBatchStore } from '../../store/useBatchStore';

interface ShortcutRow {
  keys: string[];
  action: string;
}

interface ShortcutGroup {
  title: string;
  rows: ShortcutRow[];
}

/** Verbatim from docs/goal1-demo/02-UX-FLOW-AND-INTERACTION.md §3. */
const SHORTCUT_GROUPS: ReadonlyArray<ShortcutGroup> = [
  {
    title: 'Global',
    rows: [
      { keys: ['Cmd/Ctrl', 'Z'], action: 'Undo' },
      { keys: ['Cmd/Ctrl', 'Shift', 'Z'], action: 'Redo' },
      { keys: ['Cmd/Ctrl', 'Y'], action: 'Redo' },
      { keys: ['?'], action: 'Open or close this shortcut sheet' },
      { keys: ['Esc'], action: 'Close the current overlay or blur the input' },
    ],
  },
  {
    title: 'Step 2 · Split & Mark',
    rows: [
      { keys: ['←', '↑', '↓', '→'], action: 'Move focus around the thumbnail grid' },
      { keys: ['M'], action: 'Toggle Marker separator on the focused photo' },
      { keys: ['Space'], action: 'Toggle Marker separator on the focused photo' },
      { keys: ['B'], action: 'Toggle Manual Break before the focused photo' },
      { keys: ['X'], action: 'Toggle discard for the focused photo' },
      { keys: ['R'], action: 'Rotate the focused photo +90°' },
      { keys: ['Shift', 'R'], action: 'Rotate the focused photo -90°' },
      { keys: ['Z'], action: 'Zoom the focused photo' },
      { keys: ['Enter'], action: 'Zoom the focused photo' },
    ],
  },
  {
    title: 'Step 3 · Review SKUs',
    rows: [
      { keys: ['J'], action: 'Select the next item' },
      { keys: ['Alt', '↓'], action: 'Select the next item' },
      { keys: ['K'], action: 'Select the previous item' },
      { keys: ['Alt', '↑'], action: 'Select the previous item' },
      { keys: ['Enter'], action: 'In the SKU field: confirm and jump to the next item' },
      { keys: ['Shift', 'Enter'], action: 'In the SKU field: jump to the previous item' },
      { keys: ['←', '→'], action: 'In the photo strip: select the previous or next photo' },
      { keys: ['C'], action: 'Set the selected photo as cover (#1)' },
      { keys: ['['], action: 'Move the selected photo one position left' },
      { keys: [']'], action: 'Move the selected photo one position right' },
      { keys: ['R'], action: 'Rotate the selected photo +90°' },
      { keys: ['Shift', 'R'], action: 'Rotate the selected photo -90°' },
      { keys: ['X'], action: 'Toggle discard for the selected photo' },
      { keys: ['1'], action: 'Set the item aspect to Original' },
      { keys: ['2'], action: 'Set the item aspect to 1:1 Square' },
      { keys: ['3'], action: 'Set the item aspect to 3:4 Portrait' },
      { keys: ['Z'], action: 'Zoom the selected photo' },
      { keys: ['V'], action: 'Zoom the item marker reference photo' },
    ],
  },
];

/** Accessible modal listing every shortcut, grouped by scope. */
export function ShortcutModal() {
  const isOpen = useBatchStore((state) => state.isShortcutsOpen);
  const setShortcutsOpen = useBatchStore((state) => state.setShortcutsOpen);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      closeButtonRef.current?.focus();
    }
    wasOpenRef.current = isOpen;
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setShortcutsOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, setShortcutsOpen]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="presentation"
      onClick={() => setShortcutsOpen(false)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcuts-title"
        className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-lg border border-neutral-200 bg-white p-5 shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-neutral-200 pb-3">
          <h2 id="shortcuts-title" className="text-lg font-semibold text-neutral-900">
            Keyboard shortcuts
          </h2>
          <button
            ref={closeButtonRef}
            type="button"
            aria-label="Close shortcuts"
            className="rounded p-1 text-lg leading-none text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900"
            onClick={() => setShortcutsOpen(false)}
          >
            ×
          </button>
        </div>

        <div className="mt-4 space-y-6">
          {SHORTCUT_GROUPS.map((group) => (
            <section key={group.title}>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
                {group.title}
              </h3>
              <ul className="mt-2 divide-y divide-neutral-100">
                {group.rows.map((row, rowIndex) => (
                  <li
                    key={`${group.title}-${rowIndex}`}
                    className="flex flex-wrap items-center justify-between gap-2 py-1.5"
                  >
                    <span className="text-sm text-neutral-700">{row.action}</span>
                    <span className="flex items-center gap-1">
                      {row.keys.map((key, index) => (
                        <span key={`${row.action}-${key}-${index}`} className="flex items-center gap-1">
                          {index > 0 && (
                            <span className="text-[10px] text-neutral-400">+</span>
                          )}
                          <kbd className="rounded border border-neutral-300 bg-neutral-100 px-1.5 py-0.5 font-mono text-[11px] text-neutral-800">
                            {key}
                          </kbd>
                        </span>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
