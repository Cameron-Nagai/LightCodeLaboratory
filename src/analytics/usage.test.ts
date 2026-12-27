import { afterEach, describe, expect, it, vi } from 'vitest';
import { memoryRepository } from '../data/repository';
import { newLightingModule } from '../engine/lighting';
import { createAppStore } from '../store/useAppStore';
import { progressKey } from './designs';
import { usageSchema, type Usage } from './schema';
import { createUsageClient } from './usage';

function storage() {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => items.set(key, value),
    removeItem: (key: string) => items.delete(key),
  };
}

function browser(search = '', navigator = {}) {
  return {
    location: { search, hash: '#private-link' }, innerWidth: 480, navigator,
    sessionStorage: storage(), localStorage: storage(),
    fetch: vi.fn(async (_url: string, _init: RequestInit) => new Response(null, { status: 204 })),
  };
}

function planner(tab = browser(), mode: 'guest' | 'account' = 'guest') {
  const client = createUsageClient(tab as unknown as Window);
  const metrics = client.workspace(mode)!;
  const store = createAppStore(memoryRepository(), metrics);
  const actions = store.getState();
  const project = () => store.getState().projects.find(p => p.id === store.getState().activeProjectId)!;
  const events = () => tab.fetch.mock.calls.map(([, init]) => usageSchema.parse(JSON.parse(String(init.body))).event);
  return { tab, client, metrics, actions, project, events };
}

describe('product usage', () => {
  afterEach(() => vi.useRealTimers());

  it('counts once across reloads, without passing identifiers, and detects a later day locally', () => {
    vi.useFakeTimers();
    vi.setSystemTime('2026-12-24T19:00:00Z');
    const tab = browser('?guest=1&unrelated=private');
    const open = () => createUsageClient(tab as unknown as Window).record('workspace_opened', 'guest');
    open();
    open();
    expect(tab.fetch).toHaveBeenCalledTimes(1);
    const [url, init] = tab.fetch.mock.calls[0];
    expect(url).toBe('/lew/api/usage');
    expect(init).toMatchObject({ credentials: 'omit', referrerPolicy: 'origin', keepalive: true });
    expect(JSON.parse(String(init.body))).toEqual({ event: 'workspace_opened', mode: 'guest', screen: 'compact' });
    vi.advanceTimersByTime(86_400_000);
    open();
    open();
    expect(tab.fetch.mock.calls.map(([, req]) => JSON.parse(String(req.body)).event))
      .toEqual(['workspace_opened', 'workspace_opened', 'returning_browser']);
  });

  it('persists testing opt-out before the first event and respects browser privacy signals', () => {
    const tab = browser('?analytics=off');
    createUsageClient(tab as unknown as Window).record('landing_viewed', 'public');
    tab.location.search = '';
    const next = createUsageClient(tab as unknown as Window);
    next.record('workspace_opened', 'account');
    expect(tab.fetch).not.toHaveBeenCalled();
    next.setEnabled(true);
    next.record('project_created', 'account');
    expect(tab.fetch).toHaveBeenCalledTimes(1);
    for (const signal of [{ webdriver: true }, { doNotTrack: '1' }, { globalPrivacyControl: true }]) {
      const other = browser('', signal);
      createUsageClient(other as unknown as Window).record('landing_viewed', 'public');
      expect(other.fetch).not.toHaveBeenCalled();
    }
  });

  it('never blocks work or attempts tracking when storage is inaccessible', () => {
    const tab = browser();
    Object.defineProperty(tab, 'localStorage', { get() { throw new Error('denied'); } });
    createUsageClient(tab as unknown as Window).record('strip_added', 'guest');
    expect(tab.fetch).not.toHaveBeenCalled();
  });

  it('keeps the optional role local across tabs, hides questions for examples and clears progress on opt-out', () => {
    const { tab, actions, metrics, client, project, events } = planner();
    actions.loadExampleProject();
    metrics.opened(project());
    expect(metrics.question(project())).toBeUndefined();
    actions.updateProject(project().id, { markupPercent: 61 });
    expect(events()).toEqual(['example_loaded']);
    actions.createProject();
    expect(metrics.question(project())).toBe('role');
    metrics.answer(project(), 'skip');
    expect(planner(tab, 'account').metrics.question(project())).toBeUndefined();
    expect(events().some(event => event.startsWith('role_'))).toBe(false);
    client.setEnabled(false);
    expect(tab.localStorage.getItem(progressKey)).toBeNull();
    const count = tab.fetch.mock.calls.length;
    actions.addRun(project().id);
    metrics.opened(project());
    expect(tab.fetch).toHaveBeenCalledTimes(count);
    expect(tab.localStorage.getItem(progressKey)).toBeNull();
    expect(metrics.question(project())).toBeUndefined();
    client.setEnabled(true);
    expect(metrics.question(project())).toBe('role');
    metrics.answer(project(), 'role_home');
    expect(metrics.question(project())).toBeUndefined();
    tab.location.search = '?analytics=off';
    planner(tab);
    expect(tab.localStorage.getItem(progressKey)).toBeNull();
  });

  it('does not infer customer work from billing, drafts or names; measures edits without sending any detail', () => {
    const { tab, actions, metrics, project, events } = planner();
    const id = actions.createProject({ name: 'Private job', client: 'Private customer' });
    metrics.opened(project());
    metrics.answer(project(), 'role_owner');
    metrics.answer(project(), 'new');
    actions.updateProject(id, { markupPercent: 20 });
    expect(events()).not.toContain('markup_changed');
    actions.updateProject(id, { markupPercent: 22, laborRate: 177, laborHours: 15, depositPercent: 66, taxPercent: 8 });
    actions.setBomOverride(id, 'private-part', { pricePerFoot: 3.71, supplierLink: 'https://private.example' });
    actions.updateProject(id, { markupPercent: 23 });
    expect(events().filter(event => event === 'markup_changed')).toHaveLength(1);
    expect(events()).toEqual(expect.arrayContaining(['labor_rate_changed', 'labor_hours_changed', 'deposit_changed',
      'tax_changed', 'bom_price_changed', 'supplier_link_changed']));
    const run = actions.addRun(id);
    actions.updateRun(id, run, { name: 'Private strip' });
    actions.recordUsage('backup_exported');
    metrics.validated(project());
    expect(events()).toContain('first_strip');
    expect(events()).not.toContain('first_design');
    expect(events()).not.toContain('job_pricing_d0');
    actions.addProjectController(id);
    actions.addProjectPsu(id);
    actions.updateProject(id, { laborHours: 2 });
    expect(events().filter(event => event === 'job_pricing_d0')).toHaveLength(1);
    metrics.connected(project());
    metrics.validated(project());
    metrics.validated(project());
    expect(events()).toEqual(expect.arrayContaining(['first_controller', 'first_psu', 'first_cable', 'first_design',
      'first_customer_design', 'reached_design_d0', 'design_under_15m']));
    expect(events().filter(event => event === 'first_clean_design')).toHaveLength(1);
    expect(events()).not.toContain('first_deliverable');
    for (const [url, req] of tab.fetch.mock.calls) {
      expect(url).toBe('/lew/api/usage');
      expect(req).toMatchObject({ credentials: 'omit', referrerPolicy: 'origin' });
      const payload = JSON.parse(String(req.body)) as Usage;
      expect(Object.keys(payload).sort()).toEqual(['event', 'mode', 'screen']);
      expect(String(req.body)).not.toContain(id);
    }
    expect(tab.localStorage.getItem(progressKey)).not.toMatch(/private|3\.71|laborRate|supplierLink/i);
    expect(actions.exportProjectJson(id)).not.toMatch(/role_owner|purpose|first_customer_design/);
  });

  it('counts distinct new, worked jobs and proposals, never copies alone, revisions, reopens or undo/redo', () => {
    vi.useFakeTimers();
    vi.setSystemTime('2026-11-23T23:59:00Z');
    const { tab, actions, metrics, project, events } = planner();
    const first = actions.createProject();
    metrics.opened(project());
    metrics.answer(project(), 'role_installer');
    metrics.answer(project(), 'new');
    const run = actions.addRun(first);
    actions.updateRun(first, run, { lengthMeters: 8 });
    actions.undo();
    actions.redo();
    vi.advanceTimersByTime(20 * 60_000);
    actions.recordUsage('proposal_exported', first);
    actions.recordUsage('proposal_exported', first);
    expect(events()).toContain('export_under_hour');
    expect(events()).toContain('job_proposal_d1');
    const account = planner(tab, 'account').metrics;
    account.opened(project());
    account.opened(project());
    expect(account.question(project())).toBeUndefined();
    expect(events().filter(event => event === 'installer_return_d1')).toHaveLength(1);
    const copy = actions.duplicateProject(first)!;
    metrics.answer(project(), 'other');
    actions.updateRun(copy, run, { lengthMeters: 9 });
    actions.recordUsage('proposal_exported', copy);
    vi.advanceTimersByTime(30 * 86_400_000);
    const template = actions.duplicateProject(first)!;
    metrics.answer(project(), 'new');
    actions.updateProject(template, { name: 'Copy has a new name' });
    actions.recordUsage('proposal_exported', template);
    expect(events().filter(event => event === 'customer_design')).toHaveLength(1);
    actions.updateRun(template, run, { lengthMeters: 11 });
    actions.recordUsage('proposal_exported', template);
    expect(events()).toContain('second_job_d31');
    expect(events()).toContain('repeat_proposal_d31');
    expect(events().filter(event => event === 'template_job')).toHaveLength(1);
    expect(events().filter(event => event === 'customer_proposal')).toHaveLength(2);
    expect(events().filter(event => event === 'first_customer_design')).toHaveLength(1);
    expect(events().filter(event => event === 'first_design')).toHaveLength(1);
    expect(events()).toContain('design_reopened');
    expect(events()).toContain('installer_active_d1');
    vi.advanceTimersByTime(59 * 86_400_000);
    const third = actions.createProject();
    const strip = newLightingModule('pwmLed', []);
    if (strip.kind !== 'pwmLed') throw new Error('Expected a PWM strip');
    actions.updateProject(third, { lightingModules: [strip] });
    actions.updateProject(third, { lightingModules: [{ ...strip, lengthMeters: 8 }] });
    metrics.answer(project(), 'new');
    expect(events()).toContain('third_job_d90');
  });

  it('does not lose same-day jobs to the per-tab dedupe or count late second jobs as on-time', () => {
    vi.useFakeTimers();
    for (const age of [0, 30, 60, 61]) {
      const { actions, metrics, project, events } = planner();
      for (let index = 0; index < 2; index++) {
        const id = actions.createProject();
        if (index === 0) metrics.answer(project(), 'role_owner');
        metrics.answer(project(), 'new');
        actions.addRun(id);
        actions.recordUsage('proposal_exported', id);
        vi.advanceTimersByTime(age * 86_400_000);
      }
      expect(events().filter(event => event === 'customer_design')).toHaveLength(2);
      expect(events().filter(event => event.startsWith('second_job'))).toEqual(age <= 60 ? [`second_job_d${age}`] : []);
      expect(events().filter(event => event.startsWith('repeat_proposal'))).toEqual(age <= 60 ? [`repeat_proposal_d${age}`] : []);
      expect(events().filter(event => event.startsWith('design_active'))).toHaveLength(age === 0 ? 1 : 2);
    }
  });
});
