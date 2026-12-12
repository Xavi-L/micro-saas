/**
 * Global keyboard shortcuts for the layout shell (see docs/goal1-demo/02 §3).
 *
 * Single-letter workflow shortcuts live inside the step components; this hook
 * owns only the global set: undo/redo, the shortcut sheet, Esc, and the
 * input-protection rule that disables them while typing.
 */
import { useEffect } from 'react';

import { useBatchStore } from '../../store/useBatchStore';

/** True when the event target accepts text input (so shortcuts must yield). */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable || target.closest('[contenteditable]') !== null;
}

export function useGlobalShortcuts(): void {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      const store = useBatchStore.getState();
      const editable = isEditableTarget(event.target);

      if (event.key === 'Escape') {
        if (store.zoomedPhotoId) {
          event.preventDefault();
          store.setZoomedPhotoId(null);
          return;
        }
        if (store.isShortcutsOpen) {
          event.preventDefault();
          store.setShortcutsOpen(false);
          return;
        }
        if (editable && event.target instanceof HTMLElement) {
          event.target.blur();
        }
        return;
      }

      // Everything below is a typing hazard inside form fields.
      if (editable) return;

      if (event.key === '?') {
        event.preventDefault();
        store.setShortcutsOpen(!store.isShortcutsOpen);
        return;
      }

      const modifier = event.metaKey || event.ctrlKey;
      if (!modifier) return;

      if (event.key === 'z' || event.key === 'Z') {
        event.preventDefault();
        if (event.shiftKey) store.redo();
        else store.undo();
        return;
      }

      if (event.key === 'y' || event.key === 'Y') {
        event.preventDefault();
        store.redo();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);
}
