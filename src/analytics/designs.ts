import { isExampleProject } from '../data/exampleProject';
import type { Project } from '../types/models';
import { designEdit, stripCount } from './designEdits';
import { dayEvent, roles, type Role } from './milestones';
import type { RecordUsage, Usage } from './schema';

export const progressKey = 'lew:usage:designs';
type Event = Usage['event'];
type Purpose = 'new' | 'other' | 'skip';

interface Design {
  purpose?: Purpose;
  copy?: boolean;
  addedStrip?: boolean;
  configured?: boolean;
  designed?: number;
  job?: boolean;
  pricing?: boolean;
  proposed?: boolean;
}

interface Progress {
  role?: Role | 'skip';
  startedMinute?: number;
  firsts: Event[];
  lastDesign?: number;
  lastJob?: number;
  installer?: { start: number; jobs: number; proposals: number; returned?: boolean; customized?: boolean };
  projects: Record<string, Design>;
}

const installer = (role: Progress['role']) => role === 'role_installer' || role === 'role_owner';
const localKey = (project: Project) => `project:${project.id}`;
const read = (raw: string | null): Progress => raw ? JSON.parse(raw) : { projects: {}, firsts: [] };

interface Counters {
  enabled: () => boolean;
  notify: () => void;
  record: RecordUsage;
  send: RecordUsage;
}

// Only the first activity in a trailing 1-30 day window has a gap that
// reaches past its start. Longer gaps and first-ever activity share a bucket.
function active(state: Progress, key: 'lastDesign' | 'lastJob', day: number, emit: RecordUsage) {
  const last = state[key];
  const gap = last === undefined ? 30 : Math.min(30, day - last);
  const event = dayEvent(key === 'lastDesign' ? 'design_active' : 'installer_active', gap);
  if (event) {
    emit(event);
    state[key] = day;
  }
}

function customerActivity(state: Progress, design: Design, day: number, proposal: boolean, emit: RecordUsage) {
  if (!installer(state.role) || design.purpose !== 'new') return;
  const cohort = state.installer ??= { start: day, jobs: 0, proposals: 0 };
  const age = day - cohort.start;
  if (!design.job) {
    design.job = true;
    emit('customer_design');
    if (design.copy) emit('template_job');
    cohort.jobs++;
    if (cohort.jobs === 1) emit('first_customer_design');
    const repeat = cohort.jobs === 2 ? dayEvent('second_job', age)
      : cohort.jobs === 3 ? dayEvent('third_job', age) : undefined;
    if (repeat) emit(repeat);
  }
  active(state, 'lastJob', day, emit);
  if (design.pricing && !cohort.customized) {
    cohort.customized = true;
    const event = dayEvent('job_pricing', age);
    if (event) emit(event);
  }
  if (proposal && !design.proposed) {
    design.proposed = true;
    emit('customer_proposal');
    cohort.proposals++;
    const event = cohort.proposals === 1 ? dayEvent('job_proposal', age)
      : cohort.proposals === 2 ? dayEvent('repeat_proposal', age) : undefined;
    if (event) emit(event);
  }
}

export function createWorkspaceUsage(browser: Window, { enabled, notify, record, send }: Counters) {
  // Read through on each change so tabs, reloads and guest-to-account copies
  // share milestones. Persist before posting; only fixed event names leave here.
  function update(change: (state: Progress, day: number, emit: RecordUsage) => void) {
    if (!enabled()) return;
    try {
      const raw = browser.localStorage.getItem(progressKey);
      const state = read(raw);
      const events: Event[] = [];
      change(state, Math.floor(Date.now() / 86_400_000), event => events.push(event));
      const next = JSON.stringify(state);
      if (next !== raw) browser.localStorage.setItem(progressKey, next);
      events.forEach(send);
    } catch {
      // Corrupt or unavailable analytics storage must never affect a project.
    }
  }

  function question(project: Project) {
    if (!enabled() || isExampleProject(project)) return;
    try {
      const state = read(browser.localStorage.getItem(progressKey));
      if (!state.role) return 'role';
      if (installer(state.role) && !state.projects[localKey(project)]?.purpose) return 'job';
    } catch {
      return;
    }
  }

  function start(state: Progress, emit: RecordUsage) {
    if (state.startedMinute === undefined) {
      state.startedMinute = Math.floor(Date.now() / 60_000);
      emit('design_started');
    }
    return state.startedMinute;
  }

  function returned(state: Progress, day: number, emit: RecordUsage) {
    const cohort = state.installer;
    if (!cohort || cohort.returned) return;
    const event = dayEvent('installer_return', day - cohort.start);
    if (event) {
      cohort.returned = true;
      emit(event);
    }
  }

  function activity(project: Project, kind: 'edit' | 'cable' | 'export' | 'proposal' | 'job',
    edit?: ReturnType<typeof designEdit>) {
    if (isExampleProject(project)) return;
    update((state, day, emit) => {
      const design = state.projects[localKey(project)] ??= {};
      const first = (event: Event) => {
        if (state.firsts.includes(event)) return false;
        state.firsts.push(event);
        emit(event);
        return true;
      };
      const started = start(state, emit);
      const timing = (step: 'design' | 'export') => {
        const minutes = Math.floor(Date.now() / 60_000) - started;
        emit(`${step}_${minutes < 15 ? 'under_15m' : minutes < 60 ? 'under_hour' : 'later'}`);
        const reached = dayEvent(`reached_${step}`, day - Math.floor(started / 1440));
        if (reached) emit(reached);
      };
      if (kind === 'job') design.purpose = 'new';
      if (edit?.pricing) design.pricing = true;
      if (edit?.strip) {
        design.addedStrip = true;
        first('first_strip');
      }
      if (edit?.controller) first('first_controller');
      if (edit?.psu) first('first_psu');
      if (kind === 'cable') first('first_cable');
      const output = kind === 'export' || kind === 'proposal';
      const strips = stripCount(project);
      if (edit?.configured || edit?.controller || edit?.psu || kind === 'cable'
        || (edit?.strip && strips > 1) || (output && design.addedStrip)) design.configured = true;
      if (!strips || !design.configured) return;

      design.designed ??= day;
      if (first('first_design')) timing('design');
      if (output && first('first_deliverable')) timing('export');
      active(state, 'lastDesign', day, emit);
      returned(state, day, emit);
      customerActivity(state, design, day, kind === 'proposal', emit);
    });
  }

  return {
    record,
    question,
    answer(project: Project, answer: Role | Purpose) {
      const prompt = question(project);
      if (prompt === 'role') {
        const role = roles.find(([key]) => key === answer)?.[0];
        if (!role && answer !== 'skip') return;
        update((state, _, emit) => {
          state.role = role ?? 'skip';
          if (role) emit(role);
        });
      } else if (prompt === 'job') {
        if (answer === 'new') activity(project, 'job');
        else if (answer === 'other' || answer === 'skip') {
          update(state => { (state.projects[localKey(project)] ??= {}).purpose = answer; });
        }
      }
      notify();
    },
    opened(project?: Project) {
      update((state, day, emit) => {
        returned(state, day, emit);
        if (!project || isExampleProject(project)) return;
        start(state, emit);
        const designed = state.projects[localKey(project)]?.designed;
        if (designed !== undefined && designed < day) record('design_reopened');
      });
    },
    copied(project: Project) {
      update(state => { (state.projects[localKey(project)] ??= {}).copy = true; });
    },
    edited(before: Project, after: Project) {
      if (!enabled()) return;
      const edit = designEdit(before, after, record);
      if (edit) activity(after, 'edit', edit);
    },
    connected(project: Project) {
      activity(project, 'cable');
    },
    exported(project: Project, event: Event) {
      activity(project, event === 'proposal_exported' ? 'proposal' : 'export');
    },
    validated(project: Project) {
      if (isExampleProject(project) || !stripCount(project)) return;
      update((state, _, emit) => {
        if (state.projects[localKey(project)]?.designed === undefined || state.firsts.includes('first_clean_design')) return;
        state.firsts.push('first_clean_design');
        emit('first_clean_design');
      });
    },
  };
}

export type WorkspaceUsage = ReturnType<typeof createWorkspaceUsage>;
