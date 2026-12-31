import { AlertTriangle, Cable } from 'lucide-react';
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Libraries, Project } from '../../types/models';

export interface SwitchPrompt {
  title: string;
  reason: ReactNode;
  detail?: { title: string; content: ReactNode };
  impact?: ReactNode;
  alternatives?: () => void;
  proceed?: () => void;
}

export function SwitchDialog({ title, reason, detail, children, impact, alternatives, proceed, disabled, close }: SwitchPrompt & {
  children?: ReactNode;
  disabled?: boolean;
  close: () => void;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    cancel.current?.focus({ preventScroll: true });
    return () => element.close();
  }, []);

  return createPortal(<dialog ref={dialog} aria-labelledby={`${id}-title`} aria-describedby={impact ? `${id}-reason ${id}-impact` : `${id}-reason`}
    onKeyDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); close(); }}
    className="m-auto w-[min(28rem,calc(100vw-2rem))] overflow-hidden rounded-xl border border-slate-300 bg-white p-0 text-sm leading-relaxed text-slate-800 shadow-2xl backdrop:bg-slate-950/60 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100">
    <div className="flex max-h-[90dvh] flex-col gap-4 break-words p-5">
      <h2 id={`${id}-title`} className="flex shrink-0 items-center gap-2 text-base font-semibold">
        <AlertTriangle size={20} className="shrink-0 text-amber-500" />{title}
      </h2>
      <div className="-m-1 min-h-0 space-y-3 overflow-y-auto p-1">
        <div id={`${id}-reason`} className="space-y-3">
          <div className="whitespace-pre-line">{reason}</div>
          {detail && <div className="rounded-lg bg-sky-50 p-3 text-sky-900 dark:bg-sky-950 dark:text-sky-100">
            <p className="mb-1 flex items-center gap-2 font-semibold"><Cable size={16} className="shrink-0" />{detail.title}</p>
            {detail.content}
          </div>}
        </div>
        {children}
      </div>
      {impact && <div id={`${id}-impact`} role="alert" className="max-h-[20dvh] shrink-0 overflow-y-auto whitespace-pre-line rounded-lg bg-amber-100 p-3 text-amber-900 dark:bg-amber-950 dark:text-amber-200">
        {impact}
      </div>}
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
        {alternatives && <button type="button" onClick={() => { close(); alternatives(); }}
          className="mr-auto min-h-11 text-xs font-semibold text-sky-700 hover:underline sm:text-sm dark:text-sky-300">Other controllers</button>}
        <div className="flex gap-2">
          <button type="button" ref={cancel} onClick={close}
            className="min-h-11 min-w-16 rounded-lg border border-slate-300 px-4 font-semibold hover:bg-slate-100 sm:min-w-20 dark:border-slate-600 dark:hover:bg-slate-800">
            {proceed ? 'No' : 'OK'}
          </button>
          {proceed && <button type="button" disabled={disabled} onClick={() => { close(); proceed(); }}
            className="min-h-11 rounded-lg bg-sky-700 px-3 font-semibold text-white hover:bg-sky-600 disabled:cursor-not-allowed disabled:opacity-50 sm:px-4">
            Yes, switch
          </button>}
        </div>
      </div>
    </div>
  </dialog>, document.body);
}

/** A pending answer belongs only to the workspace snapshot that was reviewed. */
export function useSwitchDialog(project: Project, libraries?: Libraries) {
  const [pending, setPending] = useState<{ project: Project; libraries?: Libraries; prompt: SwitchPrompt }>();
  const reviewSwitch = (prompt: SwitchPrompt) => setPending({ project, libraries, prompt });
  const switchDialog = pending?.project === project && pending.libraries === libraries
    ? <SwitchDialog {...pending.prompt} close={() => setPending(undefined)} />
    : null;
  return { reviewSwitch, switchDialog };
}
