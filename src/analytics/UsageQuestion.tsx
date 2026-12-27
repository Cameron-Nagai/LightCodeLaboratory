import { BarChart3 } from 'lucide-react';
import { useState, useSyncExternalStore } from 'react';
import { privacyUrl } from '../components/common/LegalLinks';
import { useAppStore } from '../store/useAppStore';
import type { Project } from '../types/models';
import { roles, type Role } from './milestones';
import { usage } from './usage';

const choice = 'rounded-md border border-sky-300 bg-white px-3 py-2 text-xs font-semibold text-sky-800 hover:bg-sky-100 dark:border-sky-800 dark:bg-slate-900 dark:text-sky-200 dark:hover:bg-sky-900';

export function UsageQuestion({ project }: { project: Project }) {
  const insights = useAppStore(state => state.insights);
  const question = useSyncExternalStore(usage.subscribe, () => insights?.question(project), () => undefined);
  const [role, setRole] = useState<Role>();
  if (!insights || !question) return null;
  const askRole = question === 'role';

  return <aside aria-labelledby="usage-question" className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 dark:border-sky-900 dark:bg-sky-950/50">
    <div className="flex items-center gap-3">
      <BarChart3 size={18} aria-hidden="true" className="hidden shrink-0 text-sky-600 dark:text-sky-400 sm:block" />
      <div>
        <h2 className="text-sm font-semibold" id="usage-question">{askRole ? 'What best describes you?' : 'Is this a new customer installation?'}</h2>
        <p className="text-xs text-slate-600 dark:text-slate-300">Optional, anonymous. <a className="underline underline-offset-2" href={`${privacyUrl}#usage`} target="_blank" rel="noreferrer">How stats work</a></p>
      </div>
    </div>
    <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
      {askRole ? <>
        <select aria-labelledby="usage-question" value={role ?? ''} onChange={event => setRole(event.target.value as Role)}
          className={`min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm dark:border-slate-600 dark:bg-slate-900 ${role ? 'max-[430px]:basis-full' : ''}`}>
          <option value="" disabled>Choose a role</option>
          {roles.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        {role && <button type="button" className={`${choice} max-[430px]:flex-1`} onClick={() => insights.answer(project, role)}>Submit</button>}
      </> : <>
        <button type="button" className={choice} onClick={() => insights.answer(project, 'new')}>New job</button>
        <button type="button" className={choice} onClick={() => insights.answer(project, 'other')}>Revision / other</button>
      </>}
      <button type="button" className="px-2 py-2 text-xs font-medium text-slate-600 underline underline-offset-2 dark:text-slate-300"
        onClick={() => insights.answer(project, 'skip')}>Skip</button>
    </div>
  </aside>;
}
