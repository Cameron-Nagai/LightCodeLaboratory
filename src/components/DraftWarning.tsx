import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle } from 'lucide-react';
import type { Draft } from '../export/notice';

/** Asks before a design with errors leaves the workspace. The file is marked as a draft either way. */
export function DraftWarning({ draft, action, proceed, cancel }: {
  draft: Draft; action: 'Export' | 'Share' | 'Print'; proceed: () => void; cancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const { errors } = draft;
  const them = errors.length === 1 ? 'it' : 'them';
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    back.current!.focus();
    return () => element.close();
  }, []);

  return createPortal(<dialog ref={dialog} aria-labelledby="draft-warning-title" aria-describedby="draft-warning-text"
    onCancel={event => { event.preventDefault(); cancel(); }}
    className="m-auto max-h-[92dvh] w-[min(34rem,94vw)] overflow-hidden rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-950/70 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
    <div className="flex max-h-[92dvh] flex-col">
      <div className="flex-none p-5 pb-3">
        <h2 id="draft-warning-title" className="flex items-center gap-2 text-lg font-semibold">
          <AlertTriangle size={20} className="shrink-0 text-red-600 dark:text-red-400" />
          This design has {errors.length} {errors.length === 1 ? 'error' : 'errors'}
        </h2>
        <p id="draft-warning-text" className="mt-2 text-sm">
          You can still {action.toLowerCase()} it, but it will be marked <strong>DRAFT - NOT FOR INSTALLATION</strong> until you fix {them}.
        </p>
      </div>
      <ul tabIndex={0} aria-label="Design errors" className="min-h-0 flex-1 space-y-2 overflow-y-auto border-y border-slate-200 bg-slate-50 p-4 text-sm dark:border-slate-700 dark:bg-slate-950">
        {errors.map((error, index) => <li key={index} className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
          {error.message}
          {error.suggestedFix && <p className="mt-1 text-xs text-slate-600 dark:text-slate-300"><strong>Fix:</strong> {error.suggestedFix}</p>}
        </li>)}
      </ul>
      <div className="flex flex-none flex-wrap justify-end gap-3 p-4">
        <button type="button" onClick={proceed}
          className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold hover:border-red-500 dark:border-slate-600">{action} as draft</button>
        <button type="button" ref={back} onClick={cancel}
          className="rounded-lg bg-sky-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-sky-600">Go back and fix {them}</button>
      </div>
    </div>
  </dialog>, document.body);
}
