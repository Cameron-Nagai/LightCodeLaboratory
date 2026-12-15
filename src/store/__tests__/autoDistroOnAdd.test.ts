import { describe, expect, it } from 'vitest';
import { calculateProjectPlan } from '../../engine';
import { DEFAULT_ASSUMPTIONS } from '../../engine/constants';
import { distroProduct, ledProduct, psuProduct, testLibraries } from '../../engine/__tests__/helpers';
import { addDiagramHardware } from '../../components/diagram/addHardware';
import { editorGraph, nodeId } from '../../components/diagram/editorGraph';
import { buildNewRunInput } from '../../components/runs/runDefaults';
import { projectSchema } from '../../types/schemas';
import type { Project, Run } from '../../types/models';
import { createAppStore } from '../useAppStore';

const supply = psuProduct({ id: 'psu-300', voltage: 12, wattage: 300 });
const libraries = testLibraries({ leds: [ledProduct({ voltage: 12 })], powerSupplies: [supply], distros: [distroProduct()] });
const board = { id: 'board-a', label: 'Default board', distroLibraryId: 'distro-1' };
const otherBoard = { ...board, id: 'board-b', label: 'Other board' };
const strip = (watts = 32.16, patch: Partial<Run> = {}): Partial<Run> => ({
  name: 'Strip', inputMode: 'pixels', pixelCount: 100, feedWireLengthMeters: 0, wattageMode: 'custom',
  customWattsPerPixel: watts / 100, injectionModeOverride: 'manual', ...patch,
});
function setup(overrides: Partial<Project> = {}, known = libraries) {
  const store = createAppStore({
    loadProjects: () => [], loadLibraries: () => known, loadUiPrefs: () => ({ theme: 'dark', unitSystem: 'metric' }),
    saveProjects: () => {}, saveLibraries: () => {}, saveUiPrefs: () => {},
  });
  const id = store.getState().createProject({
    distros: [otherBoard, board], autoAssignDistroEnabled: true, autoAssignDistroId: board.id,
    assumptions: { ...DEFAULT_ASSUMPTIONS, preferredPsuId: supply.id }, ...overrides,
  });
  const project = () => store.getState().projects.find((candidate) => candidate.id === id)!;
  const props = () => ({ project: project(), plan: calculateProjectPlan(project(), known), libraries: known, unitSystem: 'metric' as const });
  const add = (input: Partial<Run> = strip()) => store.getState().addRun(id, input);
  return { store, id, project, props, add };
}

describe('default distro for new runs', () => {
  it('uses the chosen board, sizes its first PSU, and adds independently fed planned boards as load grows', () => {
    const { store, id, project, props, add } = setup();
    const first = add();
    expect(project().runs[0]).toMatchObject({ id: first, distroInstanceId: board.id });
    expect(project().distros).toEqual([otherBoard, { ...board, autoSupply: { groupId: 'voltage:12', voltage: 12 } }]);
    expect(props().plan.powerPlan.psuGroups[0]).toMatchObject({ count: 1, fedDistroIds: [board.id], powerSupply: { id: supply.id } });
    expect(store.getState().undo()).toBe(true);
    expect(project().runs).toEqual([]);
    expect(project().distros).toEqual([otherBoard, board]);
    expect(store.getState().redo()).toBe(true);
    for (let i = 0; i < 9; i += 1) add();
    expect(project().runs.every((run) => run.distroInstanceId === board.id)).toBe(true);
    const { powerPlan } = props().plan;
    const family = powerPlan.distroPlans.filter(({ distro, autoSplitFrom }) => distro.id === board.id || autoSplitFrom === board.id);
    expect(family).toHaveLength(2);
    expect(powerPlan.psuGroups).toHaveLength(2);
    expect(family.flatMap(({ runIds }) => runIds).sort()).toEqual(project().runs.map(({ id: key }) => key).sort());
    const edges = editorGraph(props()).edges;
    for (const part of family) {
      expect(part.autoPsu?.groupWatts).toBeLessThanOrEqual(240);
      expect(edges.filter((edge) => edge.target === nodeId('distro', part.distro.id) && edge.data!.kind === 'power').map((edge) => edge.source))
        .toEqual([nodeId('group', part.autoPsu!.groupId)]);
    }
    const imported = projectSchema.parse(JSON.parse(store.getState().exportProjectJson(id)!));
    expect(imported).toMatchObject({ autoAssignDistroEnabled: true, autoAssignDistroId: board.id });
    expect(imported.runs).toHaveLength(10);
  });

  it('uses the default for templated new runs, not for existing or explicitly fed runs', () => {
    const { store, id, project, add } = setup({ autoAssignDistroEnabled: false });
    const old = add();
    expect(project().runs[0].distroInstanceId).toBeUndefined();
    store.getState().updateProject(id, { autoAssignDistroEnabled: true });
    const explicit = add(strip(25, { distroInstanceId: otherBoard.id, distroOutput: 4 }));
    const next = add(buildNewRunInput(project(), libraries, explicit));
    expect(project().runs.map(({ id: key, distroInstanceId }) => [key, distroInstanceId])).toEqual([[old, undefined], [explicit, otherBoard.id], [next, board.id]]);
    expect(project().runs[1].distroOutput).toBe(4);
    expect(project().distros[0]).toEqual(otherBoard);
    store.getState().updateProjectDistro(id, board.id, { autoSupply: undefined });
    expect(project().autoAssignDistroId).toBeUndefined();
    add();
    expect(project().runs.at(-1)?.distroInstanceId).toBeUndefined();
    expect(project().distros[1].autoSupply).toBeUndefined();
  });

  it('uses a fixed PSU only within its shared headroom and the board ratings, with automatic PSUs off', () => {
    const known = { ...libraries, powerSupplies: [{ ...supply, wattage: 100 }] };
    const fixedBoard = { ...board, psuInstanceId: 'fixed' };
    const { add, project, props } = setup({ distros: [fixedBoard], psus: [{ id: 'fixed', psuProductId: supply.id, label: 'Fixed supply' }],
      assumptions: { ...DEFAULT_ASSUMPTIONS, autoPsuEnabled: false } }, known);
    add(strip(40, { psuInstanceId: 'fixed' }));
    const fitting = add(strip(30, { manualInjectionPositionsMeters: [0.5] }));
    const overflow = add(strip(12));
    const wrongVoltage = add(strip(8, { voltageOverride: 5 }));
    expect(project().runs.map(({ distroInstanceId }) => distroInstanceId)).toEqual([undefined, board.id, undefined, undefined]);
    expect(project().distros).toEqual([fixedBoard]);
    const { powerPlan } = props().plan;
    expect(powerPlan.psuGroups).toEqual([]);
    expect(powerPlan.psuInstancePlans[0].totalWatts).toBeCloseTo(70);
    expect(powerPlan.distroPlans[0].outputAssignments.map(({ runId, kind }) => [runId, kind])).toEqual([[fitting, 'primary'], [fitting, 'injection']]);
    expect(props().plan.validationIssues.filter(({ code }) => code === 'unassigned-run-power').map(({ runId }) => runId)).toEqual([overflow, wrongVoltage]);
  });

  it('does not save a proposed feed when its mains is disconnected or automatic PSUs are off', () => {
    const offline = setup({ disconnectedMains: ['voltage:12'] });
    const manualOnly = setup({ assumptions: { ...DEFAULT_ASSUMPTIONS, autoPsuEnabled: false } });
    for (const fixture of [offline, manualOnly]) {
      fixture.add();
      expect(fixture.project().runs[0].distroInstanceId).toBeUndefined();
      expect(fixture.project().distros).toEqual([otherBoard, board]);
    }
  });

  it('checks capacity when duplicating a strip assigned to the default board', () => {
    const known = { ...libraries, powerSupplies: [{ ...supply, wattage: 100 }] };
    const fixedBoard = { ...board, psuInstanceId: 'fixed' };
    const { store, id, add, project, props } = setup({ distros: [fixedBoard],
      psus: [{ id: 'fixed', psuProductId: supply.id, label: 'Fixed supply' }],
      assumptions: { ...DEFAULT_ASSUMPTIONS, autoPsuEnabled: false } }, known);
    const first = add(strip(30));
    const fits = store.getState().duplicateRun(id, first);
    const overflow = store.getState().duplicateRun(id, first);
    expect(project().runs.map(({ id: key, distroInstanceId }) => [key, distroInstanceId])).toEqual([[first, board.id], [fits, board.id], [overflow, undefined]]);
    expect(props().plan.powerPlan.psuInstancePlans[0].totalWatts).toBeCloseTo(60);
  });

  it.each([null, 'psu:missing'])('does not add load over an overridden default board return (%s)', (source) => {
    const fixedBoard = { ...board, psuInstanceId: 'fixed' };
    const dcReturns = { [JSON.stringify([`distro:${board.id}`, null])]: source };
    const { add, project } = setup({ distros: [fixedBoard], dcReturns,
      psus: [{ id: 'fixed', psuProductId: supply.id, label: 'Fixed supply' }] });
    add();
    expect(project().runs[0].distroInstanceId).toBeUndefined();
    expect(project().dcReturns).toEqual(dcReturns);
    expect(project().distros).toEqual([fixedBoard]);
  });

  it('honors the diagram switch and uses the default instead of power daisy-chaining when on', () => {
    const { store, id, project, props } = setup({ autoConnectDroppedRuns: false });
    const clickOff = addDiagramHardware(store.getState(), props(), 'run');
    const dropOff = addDiagramHardware(store.getState(), props(), 'run', {});
    const before = editorGraph(props());
    expect(before.edges.some(({ target }) => target === nodeId('run', clickOff) || target === nodeId('run', dropOff))).toBe(false);
    expect(project().distros).toEqual([otherBoard, board]);
    store.getState().updateProject(id, { autoConnectDroppedRuns: true });
    const clickOn = addDiagramHardware(store.getState(), props(), 'run');
    const dropOn = addDiagramHardware(store.getState(), props(), 'run', { power: { kind: 'run', id: clickOn }, data: { kind: 'run', id: clickOn } });
    expect(project().runs.find(({ id: key }) => key === dropOn)).toMatchObject({ distroInstanceId: board.id, dataFromRunId: clickOn });
    expect(project().runs.find(({ id: key }) => key === dropOn)?.powerFromRunId).toBeUndefined();
    const edges = editorGraph(props()).edges;
    for (const added of [clickOn, dropOn]) {
      // A default dropped strip needs one injection, so compare distinct power sources rather than raw edges.
      expect([...new Set(edges.filter((edge) => edge.target === nodeId('run', added) && edge.data!.kind === 'power').map(({ source }) => source))]).toEqual([nodeId('distro', board.id)]);
    }
  });
});
