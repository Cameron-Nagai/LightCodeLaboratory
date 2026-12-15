import { describe, expect, it } from 'vitest';
import { calculateProjectPlan } from '../../engine';
import { DEFAULT_ASSUMPTIONS } from '../../engine/constants';
import { ledProduct, psuProduct, testLibraries } from '../../engine/__tests__/helpers';
import type { Project, Run } from '../../types/models';
import { createAppStore } from '../useAppStore';

/**
 * 1000 W / 12 V supply (800 W usable at the 80% factor) so each 600 W run fills its own
 * automatic group -> one independent 682 VA mains feed per run. The legacy 120 V / 15 A
 * circuit holds 1440 VA continuous: two feeds fit, the third must spawn a circuit.
 */
const supply = psuProduct({ id: 'psu-1000', voltage: 12, wattage: 1000 });
const libraries = testLibraries({
  leds: [ledProduct({ voltage: 12 })],
  controllers: [],
  powerSupplies: [supply],
});
const bigRun = (watts = 600): Partial<Run> => ({
  name: 'Big strip', inputMode: 'pixels', pixelCount: 100, feedWireLengthMeters: 0,
  wattageMode: 'custom', customWattsPerPixel: watts / 100, injectionModeOverride: 'manual',
});
const autoAssumptions = {
  ...DEFAULT_ASSUMPTIONS,
  autoMainsEnabled: true,
  autoControllerEnabled: false,
  preferredPsuId: supply.id,
};

function setup(overrides: Partial<Project> = {}) {
  const store = createAppStore({
    loadProjects: () => [], loadLibraries: () => libraries, loadUiPrefs: () => ({ theme: 'dark', unitSystem: 'metric' }),
    saveProjects: () => {}, saveLibraries: () => {}, saveUiPrefs: () => {},
  });
  const id = store.getState().createProject({ assumptions: autoAssumptions, ...overrides });
  const project = () => store.getState().projects.find((candidate) => candidate.id === id)!;
  const plan = () => calculateProjectPlan(project(), libraries);
  const add = (input: Partial<Run> = bigRun()) => store.getState().addRun(id, input);
  return { store, id, project, plan, add };
}

describe('automatic AC mains materialization', () => {
  it('adds real AC mains entries as loads outgrow the continuous capacity', () => {
    const { project, add } = setup();
    add();
    add();
    // Two 682 VA feeds fit the 1440 VA legacy circuit — nothing spawned yet.
    expect(project().acMains ?? []).toHaveLength(0);
    add();
    const mains = project().acMains ?? [];
    expect(mains).toHaveLength(2);
    // The legacy synthesized circuit is materialized first, then the spawned circuit.
    expect(mains[1]).toMatchObject({ name: 'AC mains 2', voltage: 120, breakerRatingAmps: 15 });
    expect(mains[1].id).not.toBe(mains[0].id);
  });

  it('balances supplies onto the spawned circuits', () => {
    const { project, plan, add } = setup();
    for (let i = 0; i < 3; i += 1) add();
    const mains = projectMainsOf(project());
    expect(mains).toHaveLength(2);
    const circuits = plan().powerPlan.mains.circuits;
    expect(circuits.every((circuit) => !circuit.overloaded)).toBe(true);
    // Feeds really did land on the spawned circuit.
    const spawned = circuits.find((circuit) => circuit.id === mains[1].id)!;
    expect(plan().powerPlan.mains.feeds.some((feed) => feed.mainId === spawned.id)).toBe(true);
  });

  it('spawns additional circuits on later mutations as the load keeps growing', () => {
    const { project, add } = setup();
    for (let i = 0; i < 3; i += 1) add();
    expect(projectMainsOf(project())).toHaveLength(2);
    // Five 682 VA feeds need three circuits (two per circuit).
    add();
    add();
    expect(projectMainsOf(project())).toHaveLength(3);
    expect(projectMainsOf(project())[2].name).toBe('AC mains 3');
  });

  it('uses the preferred voltage and breaker for spawned circuits', () => {
    const store = createAppStore({
      loadProjects: () => [], loadLibraries: () => libraries, loadUiPrefs: () => ({ theme: 'dark', unitSystem: 'metric' }),
      saveProjects: () => {}, saveLibraries: () => {}, saveUiPrefs: () => {},
    });
    const id = store.getState().createProject({
      assumptions: { ...autoAssumptions, autoMainsVoltage: 240, autoMainsBreakerAmps: 20 },
    });
    const project = () => store.getState().projects.find((candidate) => candidate.id === id)!;
    for (let i = 0; i < 3; i += 1) store.getState().addRun(id, bigRun());
    // 240 V x 20 A x 0.8 = 3840 VA continuous: all three feeds fit ONE spawned circuit.
    const mains = projectMainsOf(project());
    expect(mains).toHaveLength(2);
    expect(mains[1]).toMatchObject({ voltage: 240, breakerRatingAmps: 20 });
  });

  it('stays off by default: overloaded legacy circuits never spawn entries', () => {
    const store = createAppStore({
      loadProjects: () => [], loadLibraries: () => libraries, loadUiPrefs: () => ({ theme: 'dark', unitSystem: 'metric' }),
      saveProjects: () => {}, saveLibraries: () => {}, saveUiPrefs: () => {},
    });
    const id = store.getState().createProject({
      assumptions: { ...DEFAULT_ASSUMPTIONS, autoControllerEnabled: false, preferredPsuId: supply.id },
    });
    const project = () => store.getState().projects.find((candidate) => candidate.id === id)!;
    for (let i = 0; i < 3; i += 1) store.getState().addRun(id, bigRun());
    expect(project().acMains ?? []).toHaveLength(0);
    expect(calculateProjectPlan(project(), libraries).powerPlan.mains.circuits[0].overloaded).toBe(true);
  });

  it('never spawns for oversized single feeds and does not duplicate on later mutations', () => {
    const { store, id, project, add } = setup();
    // 1500 W DC = 1705 VA — over even a completely empty preferred circuit.
    add(bigRun(1500));
    // Nothing spawns, and with no spawn the legacy circuit is never materialized either.
    expect(projectMainsOf(project())).toHaveLength(0);
    // A fitting pair of runs spawns exactly one circuit, once; re-saving the project adds nothing.
    add();
    add();
    const count = projectMainsOf(project()).length;
    expect(count).toBe(2);
    store.getState().updateProject(id, { siteNotes: 'unrelated edit' });
    expect(projectMainsOf(project())).toHaveLength(count);
  });

  it('keeps materialized circuits pin-able like manually added ones', () => {
    const { store, id, project, plan, add } = setup();
    for (let i = 0; i < 3; i += 1) add();
    const spawned = projectMainsOf(project())[1];
    const feed = plan().powerPlan.mains.feeds[0];
    store.getState().updateProject(id, {
      mainsAssignments: { ...(project().mainsAssignments ?? {}), [feed.key]: spawned.id },
    });
    expect(plan().powerPlan.mains.feeds.find((candidate) => candidate.key === feed.key)?.mainId).toBe(spawned.id);
    // No additional circuits appear from repacking after the pin.
    expect(projectMainsOf(project()).length).toBeGreaterThanOrEqual(2);
  });
});

function projectMainsOf(project: Project) {
  return project.acMains ?? [];
}
