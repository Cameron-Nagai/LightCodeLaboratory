import { describe, expect, it } from 'vitest';
import { calculateProjectPlan } from '../index';
import { appendAcMain, editMains, projectMains, setMainSource } from '../mains';
import { projectSchema } from '../../types/schemas';
import type { AcMain, Project } from '../../types/models';
import { testLibraries, testProject, testRun } from './helpers';

const mains: AcMain[] = [
  { id: 'main-120', name: 'Garage 120', voltage: 120, breakerRatingAmps: 15 },
  { id: 'main-240', name: ' rack 240 ', voltage: 240, breakerRatingAmps: 20 },
];

function wattRun(id: string, watts: number, psuInstanceId?: string, extra: Partial<Project['runs'][number]> = {}) {
  return testRun({
    id,
    name: id,
    inputMode: 'pixels',
    pixelCount: 100,
    lengthMeters: 2,
    wattageMode: 'custom',
    customWattsPerPixel: watts / 100,
    psuInstanceId,
    ...extra,
  });
}

function twoSupplyProject(overrides: Partial<Project> = {}): Project {
  return testProject({
    controllers: [],
    psus: [
      { id: 'psu-a', psuProductId: 'psu-100-5', label: 'PSU A' },
      { id: 'psu-b', psuProductId: 'psu-100-5', label: 'PSU B' },
    ],
    runs: [wattRun('run-a', 200, 'psu-a'), wattRun('run-b', 200, 'psu-b')],
    ...overrides,
  });
}

function orderedInstanceProject(wattages: number[], overrides: Partial<Project> = {}): Project {
  const psuIds = wattages.map((_, i) => ['psu-z', 'psu-m', 'psu-y', 'psu-a'][i] ?? `psu-${i}`);
  return testProject({
    controllers: [],
    acMains: [
      { id: 'main-1', name: 'Main 1', voltage: 120, breakerRatingAmps: 15 },
      { id: 'main-2', name: 'Main 2', voltage: 120, breakerRatingAmps: 15 },
    ],
    psus: wattages.map((_, index) => ({ id: psuIds[index], psuProductId: 'psu-100-5', label: `PSU ${index}` })),
    runs: wattages.map((watts, index) => wattRun(`ordered-run-${index}`, watts, psuIds[index])),
    ...overrides,
  });
}

function instanceMainIds(project: Project) {
  return calculateProjectPlan(project, testLibraries()).powerPlan.mains.feeds
    .filter((feed) => feed.key.startsWith('instance:'))
    .map((feed) => feed.mainId);
}

describe('AC mains planning', () => {
  it('retries fragmented loads before suggesting an unnecessary third AC circuit', () => {
    const project = orderedInstanceProject([800, 700, 600, 500, 400].map(watts => watts * 0.8));
    project.assumptions.autoMainsEnabled = true;
    project.assumptions.psuEfficiency = 0.85;
    const mainsPlan = calculateProjectPlan({ ...project, optimizeAutoPower: true }, testLibraries()).powerPlan.mains;
    expect(mainsPlan.autoCircuitsNeeded).toBe(0);
    expect(mainsPlan.overloaded).toBe(false);
    for (const circuit of mainsPlan.circuits) expect(circuit.acWatts).toBeCloseTo(1200 / 0.85);
  });

  it('uses the legacy project voltage and breaker as one automatic main', () => {
    const project = testProject({ controllers: [] });
    const plan = calculateProjectPlan(project, testLibraries()).powerPlan.mains;
    expect(plan.circuits).toHaveLength(1);
    expect(plan.circuits[0]).toMatchObject({ id: 'ac', name: 'Mains AC Supply', voltage: 120, breakerRatingAmps: 15 });
    expect(plan.feeds).toHaveLength(1);
    expect(plan.feeds[0]).toMatchObject({ key: 'voltage:5', mainId: 'ac' });
    expect(plan.acWatts).toBeCloseTo(plan.circuits[0].acWatts);
    expect(plan.circuits[0].mainsAmps).toBeCloseTo(plan.circuits[0].acWatts / 120);
  });

  it('honors manual assignment first, then sequentially places automatic feeds with efficiency in utilization', () => {
    const project = twoSupplyProject({
      acMains: mains,
      mainsAssignments: { 'instance:psu-a': 'main-120' },
      runs: [wattRun('run-a', 700, 'psu-a'), wattRun('run-b', 700, 'psu-b')],
    });
    const plan = calculateProjectPlan(project, testLibraries()).powerPlan.mains;
    expect(plan.feeds.find((feed) => feed.key === 'instance:psu-a')?.mainId).toBe('main-120');
    expect(plan.feeds.find((feed) => feed.key === 'instance:psu-b')?.mainId).toBe('main-240');
    const first = plan.circuits.find((main) => main.id === 'main-120')!;
    const second = plan.circuits.find((main) => main.id === 'main-240')!;
    expect(first.acWatts).toBeCloseTo(700 / project.assumptions.psuEfficiency, 5);
    expect(first.mainsAmps).toBeCloseTo(first.acWatts / 120, 5);
    expect(second.acWatts).toBeCloseTo(700 / project.assumptions.psuEfficiency, 5);
    expect(second.mainsAmps).toBeCloseTo(second.acWatts / 240, 5);
  });

  it('balances nine equal supplies across three breakers with automatic mains enabled', () => {
    const project = orderedInstanceProject(Array(9).fill(274.14));
    project.assumptions.autoMainsEnabled = true;
    project.acMains!.push({ ...project.acMains![0], id: 'main-3', name: 'Main 3' });
    const plan = calculateProjectPlan(project, testLibraries()).powerPlan.mains;
    expect(plan.autoCircuitsNeeded).toBe(0);
    for (const circuit of plan.circuits) {
      expect(plan.feeds.filter(feed => feed.mainId === circuit.id)).toHaveLength(3);
      expect(circuit.loadPercent).toBeCloseTo(51.92, 1);
      expect(circuit.overloaded).toBe(false);
    }
  });

  it('groups automatic PSUs by numeric label without moving pins or raising peak utilization', () => {
    const project = orderedInstanceProject([200, 200, 200, 200, 200, 100]);
    project.assumptions.autoMainsEnabled = true;
    project.mainsAssignments = { 'instance:psu-z': 'main-2' };
    const numbers = [1, 10, 3, 2, 11, 4];
    project.psus.forEach((psu, i) => { psu.label = `PSU ${numbers[i]}`; });
    expect(instanceMainIds(project)).toEqual(['main-2', 'main-2', 'main-1', 'main-1', 'main-2', 'main-1']);
  });

  it('keeps unequal loads balanced if consecutive labels would concentrate the heavy loads', () => {
    const project = orderedInstanceProject([600, 600, 100, 100]);
    project.assumptions.autoMainsEnabled = true;
    expect(instanceMainIds(project)).toEqual(['main-1', 'main-2', 'main-1', 'main-2']);
  });

  it('keeps sequential feed order when automatic mains is disabled', () => {
    expect(instanceMainIds(orderedInstanceProject([500, 600, 300, 500]))).toEqual(['main-1', 'main-1', 'main-2', 'main-2']);
  });

  it('keeps filling the current circuit after advancing before moving on', () => {
    expect(instanceMainIds(orderedInstanceProject([600, 800, 100]))).toEqual(['main-1', 'main-2', 'main-2']);
  });

  it('backfills earlier capacity without moving the sequence backward or spawning', () => {
    const plan = calculateProjectPlan(orderedInstanceProject([600, 1100, 300, 100]), testLibraries()).powerPlan.mains;
    expect(plan.feeds.filter((feed) => feed.key.startsWith('instance:')).map((feed) => feed.mainId)).toEqual(['main-1', 'main-2', 'main-1', 'main-2']);
    expect(plan.autoCircuitsNeeded).toBe(0);
  });

  it('replays simulation after spawned circuits change forward packing choices', () => {
    const wattages = [600, 1100, 300, 1000];
    const initialPlan = calculateProjectPlan(orderedInstanceProject(wattages), testLibraries()).powerPlan.mains;
    expect(initialPlan.autoCircuitsNeeded).toBe(2);

    const project = orderedInstanceProject(wattages, {
      acMains: [
        { id: 'main-1', name: 'Main 1', voltage: 120, breakerRatingAmps: 15 },
        { id: 'main-2', name: 'Main 2', voltage: 120, breakerRatingAmps: 15 },
        { id: 'main-3', name: 'Main 3', voltage: 120, breakerRatingAmps: 15 },
        { id: 'main-4', name: 'Main 4', voltage: 120, breakerRatingAmps: 15 },
      ],
    });
    const plan = calculateProjectPlan(project, testLibraries()).powerPlan.mains;
    expect(plan.feeds.filter((feed) => feed.key.startsWith('instance:')).map((feed) => feed.mainId)).toEqual(['main-1', 'main-2', 'main-3', 'main-4']);
    expect(plan.circuits.every((circuit) => !circuit.overloaded)).toBe(true);
    expect(plan.autoCircuitsNeeded).toBe(0);
  });

  it('keeps overloaded circuits independent and omits disconnected supply load', () => {
    const project = twoSupplyProject({
      acMains: mains,
      mainsAssignments: { 'instance:psu-a': 'main-120', 'instance:psu-b': 'missing-main' },
      disconnectedMains: ['instance:psu-b'],
      runs: [wattRun('run-a', 1600, 'psu-a'), wattRun('run-b', 200, 'psu-b')],
    });
    const fullPlan = calculateProjectPlan(project, testLibraries());
    const plan = fullPlan.powerPlan.mains;
    expect(plan.feeds.find((feed) => feed.key === 'instance:psu-b')?.mainId).toBeUndefined();
    const overloaded = plan.circuits.find((main) => main.id === 'main-120')!;
    const independent = plan.circuits.find((main) => main.id === 'main-240')!;
    expect(overloaded.overloaded).toBe(true);
    expect(independent.overloaded).toBe(false);
    expect(independent.acWatts).toBe(0);
    expect(plan.acWatts).toBeCloseTo(overloaded.acWatts);
    const breakerWarnings = fullPlan.validationIssues.filter((issue) => issue.code === 'breaker-overload');
    expect(breakerWarnings).toHaveLength(1);
    expect(breakerWarnings[0].message).toContain('Garage 120');
    expect(fullPlan.validationIssues.some((issue) => issue.code === 'disconnected-mains' && issue.message.includes('PSU B'))).toBe(true);
  });

  it('counts direct, automatic, and dedicated-distro feeds once', () => {
    const distro = { id: 'distro-d', distroLibraryId: 'distro-1', label: 'Dedicated board', psuProductId: 'psu-100-5' };
    const project = testProject({
      controllers: [],
      psus: [{ id: 'psu-a', psuProductId: 'psu-100-5', label: 'PSU A' }],
      distros: [distro],
      runs: [
        wattRun('run-a', 100, 'psu-a'),
        wattRun('run-b', 200),
        wattRun('run-c', 300, undefined, { distroInstanceId: 'distro-d' }),
      ],
    });
    const plan = calculateProjectPlan(project, testLibraries()).powerPlan.mains;
    expect(plan.feeds.map((feed) => feed.key).sort()).toEqual(['distro:distro-d', 'instance:psu-a', 'voltage:5']);
    expect(plan.feeds.reduce((sum, feed) => sum + feed.dcWatts, 0)).toBeCloseTo(600);
    expect(plan.feeds.find((feed) => feed.key === 'instance:psu-a')?.runIds).toEqual(['run-a']);
    expect(plan.feeds.find((feed) => feed.key === 'distro:distro-d')?.runIds).toEqual(['run-c']);
  });

  it('round trips mains and assignments through the project schema', () => {
    const project = twoSupplyProject({ acMains: mains, mainsAssignments: { 'instance:psu-a': 'main-240' } });
    const parsed = projectSchema.parse(JSON.parse(JSON.stringify(project)));
    expect(parsed.acMains).toEqual(mains);
    expect(parsed.mainsAssignments).toEqual({ 'instance:psu-a': 'main-240' });
  });
});

describe('AC mains helpers', () => {
  it('sets manual, disconnected, and automatic modes without retaining stale state', () => {
    const project = twoSupplyProject();
    const manual = setMainSource(project, 'instance:psu-a', 'main-120');
    expect(manual.mainsAssignments).toEqual({ 'instance:psu-a': 'main-120' });
    expect(manual.disconnectedMains).toBeUndefined();
    const off = setMainSource({ ...project, ...manual }, 'instance:psu-a', 'off');
    expect(off.mainsAssignments).toBeUndefined();
    expect(off.disconnectedMains).toEqual(['instance:psu-a']);
    const auto = setMainSource({ ...project, ...off }, 'instance:psu-a', 'auto');
    expect(auto).toEqual({ disconnectedMains: undefined, mainsAssignments: undefined });
  });

  it('removes stale assignments and mains positions while syncing legacy fields to the first main', () => {
    const project = twoSupplyProject({
      acMains: mains,
      mainsAssignments: { 'instance:psu-a': 'main-240' },
      disconnectedMains: ['instance:psu-b'],
      diagramPositions: { 'mains:main-120': { x: 1, y: 2 }, 'mains:main-240': { x: 3, y: 4 }, 'psu:psu-a': { x: 5, y: 6 } },
    });
    const patch = editMains(project, [{ ...mains[0], voltage: 240, breakerRatingAmps: 20 }]);
    expect(patch.mainsVoltage).toBe(240);
    expect(patch.breakerRatingAmps).toBe(20);
    expect(patch.mainsAssignments).toBeUndefined();
    expect(patch.disconnectedMains).toBeUndefined();
    expect(patch.diagramPositions).toEqual({ 'mains:main-120': { x: 1, y: 2 }, 'psu:psu-a': { x: 5, y: 6 } });
    expect(editMains(project, [])).toEqual({});
    expect(projectMains(testProject({ acMains: undefined }))[0].id).toBe('ac');
  });

  it('chooses the next free default mains name after removals', () => {
    const project = twoSupplyProject({
      acMains: [mains[0], { ...mains[1], name: 'AC mains 3' }],
    });
    const added = appendAcMain(project);
    expect(added.patch.acMains?.[added.patch.acMains.length - 1]?.name).toBe('AC mains 4');
  });

});

describe('automatic mains circuits', () => {
  // Continuous capacity of the legacy default circuit: 120 V x 15 A x 0.8 = 1440 W.
  // A 1000 W DC feed is 1000 / 0.88 = 1136 VA, so one fits but two do not.
  function autoProject(wattages: number[], overrides: Partial<Project> = {}): Project {
    return testProject({
      controllers: [],
      psus: wattages.map((_, index) => ({ id: `psu-${index}`, psuProductId: 'psu-100-5', label: `PSU ${index}` })),
      runs: wattages.map((watts, index) => wattRun(`run-${index}`, watts, `psu-${index}`)),
      ...overrides,
    });
  }

  it('needs no additional circuits when auto feeds fit the configured circuits', () => {
    const plan = calculateProjectPlan(autoProject([1000]), testLibraries()).powerPlan.mains;
    expect(plan.circuits[0].overloaded).toBe(false);
    expect(plan.autoCircuitsNeeded).toBe(0);
  });

  it('counts one additional circuit when two large feeds overflow the continuous limit', () => {
    const plan = calculateProjectPlan(autoProject([1000, 1000]), testLibraries()).powerPlan.mains;
    // Unmaterialized, the single legacy circuit overloads; the simulation says one more circuit absorbs it.
    expect(plan.circuits[0].overloaded).toBe(true);
    expect(plan.autoCircuitsNeeded).toBe(1);
  });

  it('lets medium feeds share spawned circuits instead of spawning one per feed', () => {
    // 500 W DC = 568 VA each. Legacy circuit holds two (1136 VA); the third and fourth need just one more circuit.
    const plan = calculateProjectPlan(autoProject([500, 500, 500, 500]), testLibraries()).powerPlan.mains;
    expect(plan.autoCircuitsNeeded).toBe(1);
  });

  it('counts several circuits when the load genuinely needs them', () => {
    // Five 600 W feeds (682 VA each): two per 1440 VA circuit -> three circuits total, two spawned.
    const plan = calculateProjectPlan(autoProject([600, 600, 600, 600, 600]), testLibraries()).powerPlan.mains;
    expect(plan.autoCircuitsNeeded).toBe(2);
  });

  it('never spawns for an oversized single feed no circuit could hold', () => {
    // 2000 W DC = 2273 VA — over even a completely empty 1440 VA circuit.
    const plan = calculateProjectPlan(autoProject([2000]), testLibraries()).powerPlan.mains;
    expect(plan.circuits[0].overloaded).toBe(true);
    expect(plan.autoCircuitsNeeded).toBe(0);
  });

  it('does not spawn for overloads caused purely by manual pins', () => {
    // The pinned feed overloads main-120 by itself; the auto feed fits fine on the same circuit's
    // remainder in reality? No — pinning is the user's explicit choice: auto feeds still pack normally,
    // and the unfixable manual overload must not spawn circuits.
    const project = autoProject([1600, 200], {
      acMains: mains,
      mainsAssignments: { 'instance:psu-0': 'main-120' },
    });
    const plan = calculateProjectPlan(project, testLibraries()).powerPlan.mains;
    expect(plan.circuits.find((main) => main.id === 'main-120')?.overloaded).toBe(true);
    expect(plan.autoCircuitsNeeded).toBe(0);
  });

  it('uses the preferred voltage and breaker specs when sizing fresh circuits', () => {
    // At 240 V x 20 A x 0.8 = 3840 VA continuous, three 1000 W feeds (3409 VA total) fit one spawned circuit.
    const project = autoProject([1000, 1000, 1000], {
      assumptions: { ...testProject().assumptions, autoMainsEnabled: true, autoMainsVoltage: 240, autoMainsBreakerAmps: 20 },
    });
    const plan = calculateProjectPlan(project, testLibraries()).powerPlan.mains;
    expect(plan.autoCircuitsNeeded).toBe(1);
    // At the legacy 120 V x 15 A specs the same load would have needed two.
    expect(calculateProjectPlan(autoProject([1000, 1000, 1000]), testLibraries()).powerPlan.mains.autoCircuitsNeeded).toBe(2);
  });

  it('ignores disconnected feeds when counting circuits', () => {
    const project = autoProject([1000, 1000], { disconnectedMains: ['instance:psu-1'] });
    const plan = calculateProjectPlan(project, testLibraries()).powerPlan.mains;
    expect(plan.autoCircuitsNeeded).toBe(0);
  });
});
