import { useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, ExternalLink, X, XCircle } from 'lucide-react';
import type { ValidationIssue } from '../../types/models';
import { useAppStore, type AppTab } from '../../store/useAppStore';
import { DisclaimerBanner } from '../common/DisclaimerBanner';

type Filter = 'all' | 'errors' | 'warnings';

function relevantTab(issue: ValidationIssue): AppTab {
  if (['port-overload', 'low-fps', 'unassigned-run'].includes(issue.code)) return 'data';
  if (['missing-controller-product', 'unsupported-controller-protocol', 'no-controllers-defined'].includes(issue.code)) return 'controllers';
  if (issue.stepDownId) return 'diagram';
  return 'power';
}

export function PhoneValidation({ issues }: { issues: ValidationIssue[] }) {
  const sheet = useRef<HTMLDialogElement>(null);
  const close = () => sheet.current?.close();
  const errors = issues.some(issue => issue.severity === 'error');
  return <>
    <button type="button" className={`phone-checks ${errors ? 'text-red-500' : issues.length ? 'text-amber-500' : 'text-emerald-500'}`}
      aria-label={`Validation: ${issues.length} issues`} aria-haspopup="dialog" onClick={() => sheet.current?.showModal()}>
      {issues.length ? <><AlertTriangle size={18} />{issues.length}</> : <CheckCircle2 size={21} />}
    </button>
    <dialog className="phone-check-sheet" aria-label="Project validation" ref={sheet}
      onClick={event => { if (event.target === event.currentTarget) close(); }}>
      <ValidationPanel issues={issues} onClose={close} />
      <DisclaimerBanner />
    </dialog>
  </>;
}

export function ValidationPanel({ issues, onClose }: { issues: ValidationIssue[]; onClose?: () => void }) {
  const [filter, setFilter] = useState<Filter>('all');
  const [collapsed, setCollapsed] = useState(false);
  const setSelectedRunId = useAppStore((state) => state.setSelectedRunId);
  const setActiveTab = useAppStore((state) => state.setActiveTab);
  const errors = issues.filter((issue) => issue.severity === 'error').length;
  const warnings = issues.length - errors;
  const filtered = issues.filter((issue) => filter === 'all' || (filter === 'errors' ? issue.severity === 'error' : issue.severity === 'warning'));

  const jump = (issue: ValidationIssue) => {
    if (issue.runId) setSelectedRunId(issue.runId);
    setActiveTab(relevantTab(issue));
    onClose?.();
  };

  return (
    <aside className="flex max-h-96 w-full flex-col border-t border-slate-200 bg-white lg:max-h-none lg:w-80 lg:border-l lg:border-t-0 dark:border-slate-800 dark:bg-slate-900">
      <button type="button" className="flex items-center justify-between border-b border-slate-200 px-4 py-3 text-left dark:border-slate-800 lg:cursor-default" onClick={onClose ?? (() => setCollapsed((value) => !value))} aria-label={onClose ? 'Close validation' : undefined} aria-expanded={onClose ? undefined : !collapsed}>
        <div>
          <h2 className="text-sm font-semibold">Validation</h2>
          <p className="mt-1 flex items-center gap-2 text-xs tabular-nums text-slate-500">
            {issues.length === 0 ? <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-300"><CheckCircle2 size={13} />No issues detected</span> : <><span className="text-red-500">{errors} {errors === 1 ? 'error' : 'errors'}</span><span className="text-amber-500">{warnings} {warnings === 1 ? 'warning' : 'warnings'}</span></>}
          </p>
        </div>
        <span className="lg:hidden">{onClose ? <X size={20} /> : collapsed ? <ChevronRight size={17} /> : <ChevronDown size={17} />}</span>
      </button>
      {!collapsed && (
        <>
          <div className="flex border-b border-slate-200 dark:border-slate-800" role="tablist" aria-label="Validation severity filter">
            {(['all', 'errors', 'warnings'] as const).map((entry) => (
              <button key={entry} type="button" className={`flex-1 px-3 py-2 text-xs font-medium capitalize ${filter === entry ? 'bg-slate-100 text-sky-600 dark:bg-slate-800 dark:text-sky-300' : 'text-slate-500'}`} onClick={() => setFilter(entry)}>{entry}</button>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {filtered.length === 0 ? (
              <div className="flex items-center gap-2 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"><CheckCircle2 size={16} className="shrink-0" />{issues.length ? 'No issues in this filter.' : 'No issues detected by these checks. The design still needs independent electrical review.'}</div>
            ) : filtered.map((issue, index) => (
              <article key={`${issue.code}-${index}`} className="mb-2 rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                <div className="flex flex-wrap items-center gap-2">
                  {issue.severity === 'error' ? <XCircle size={15} className="shrink-0 text-red-500" /> : <AlertTriangle size={15} className="shrink-0 text-amber-500" />}
                  <span className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${issue.severity === 'error' ? 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200' : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200'}`}>{issue.code}</span>
                  <button type="button" className="ml-auto inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-sky-600 hover:bg-sky-50 dark:text-sky-300 dark:hover:bg-sky-950" onClick={() => jump(issue)}>
                    Jump <ExternalLink size={12} />
                  </button>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-slate-700 dark:text-slate-300">{issue.message}</p>
                {issue.suggestedFix && <p className="mt-2 rounded bg-slate-100 p-2 text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300"><strong>Fix:</strong> {issue.suggestedFix}</p>}
                {issue.explanation && <details className="group mt-2">
                  <summary className="flex cursor-pointer list-none items-center gap-1 text-xs font-medium text-sky-600 hover:text-sky-700 dark:text-sky-300 dark:hover:text-sky-200">
                    <span>Learn more</span>
                    <ChevronDown size={13} className="transition-transform group-open:rotate-180" />
                  </summary>
                  <p className="mt-2 rounded bg-sky-50 p-2 text-xs leading-relaxed text-slate-700 dark:bg-sky-950/40 dark:text-slate-300">{issue.explanation}</p>
                </details>}
              </article>
            ))}
          </div>
        </>
      )}
    </aside>
  );
}
