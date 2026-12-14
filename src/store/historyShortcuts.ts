import type { AppStore } from './useAppStore';

export function bindHistoryShortcuts(store: AppStore): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.repeat || event.altKey
      || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'z') return;
    if (document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return;
    const target = event.composedPath()[0] ?? event.target;
    if (target instanceof HTMLElement && target.isContentEditable) return;
    if (target instanceof Element && target.closest('textarea, [role="textbox"]')) return;
    if (target instanceof HTMLInputElement && !['button', 'checkbox', 'radio', 'range', 'file', 'color', 'reset', 'submit'].includes(target.type)) return;
    const { undo, redo } = store.getState();
    if ((event.shiftKey ? redo : undo)()) event.preventDefault();
  };
  window.addEventListener('keydown', onKeyDown);
  return () => window.removeEventListener('keydown', onKeyDown);
}
