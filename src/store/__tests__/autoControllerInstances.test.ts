import { describe, expect, it } from 'vitest';
import { calculateProjectPlan } from '../../engine';
import { DEFAULT_ASSUMPTIONS } from '../../engine/constants';
import { controllerProduct, ledProduct, psuProduct, testLibraries } from '../../engine/__tests__/helpers';
import { createSeedLibraries } from '../../data/seedLibraries';
import type { Project, Run } from '../../types/models';
import { createAppStore } from '../useAppStore';
import { droppedRunSettings, editorGraph, nodeId, type DiagramProps } from '../../components/diagram/editorGraph';
import { duplicateDiagramHardware } from '../../components/diagram/duplicateHardware';

/** 4-port controller, 100 px/port, 400 px total — small caps so capacity tests need few runs. */
const ctrl = controllerProduct({ id: 'ctrl-4p', name: 'OctaTest', ports: 4, maxPixelsPerPort: 100, maxPixelsTotal: 400 });
const supply = psuProduct({ id: 'psu-300', voltage: 12, wattage: 300 });
const libraries = testLibraries({
  leds: [ledProduct({ voltage: 12 })],
  controllers: [ctrl],
  powerSupplies: [supply],
});
const strip = (pixels = 50, patch: Partial<Run> = {}): Partial<Run> => ({
  name: 'Strip', inputMode: 'pixels', pixelCount: pixels, feedWireLengthMeters: 0, wattageMode: 'custom',
  customWattsPerPixel: 0.1, injectionModeOverride: 'manual', ...patch,
});
const autoAssumptions = {
  ...DEFAULT_ASSUMPTIONS,
  autoControllerScope: 'global' as const,
  preferredControllerId: ctrl.id,
  preferredPsuId: supply.id,
};

function setup(overrides: Partial<Project> = {}, known = libraries) {
  const store = createAppStore({
    loadProjects: () => [], loadLibraries: () => known, loadUiPrefs: () => ({ theme: 'dark', unitSystem: 'metric' }),
    saveProjects: () => {}, saveLibraries: () => {}, saveUiPrefs: () => {},
  });
  const id = store.getState().createProject({ assumptions: autoAssumptions, ...overrides });
  const project = () => store.getState().projects.find((candidate) => candidate.id === id)!;
  const plan = () => calculateProjectPlan(project(), known);
  const add = (input: Partial<Run> = strip()) => store.getState().addRun(id, input);
  return { store, id, project, plan, add };
}

describe('automatic controller instance creation', () => {
  it('creates a real controller on the first automatic run and wires data, power, and BOM', () => {
    const { project, plan, add } = setup();
    const first = add();
    expect(project().controllers).toHaveLength(1);
    const instance = project().controllers[0];
    expect(instance).toMatchObject({
      controllerLibraryId: ctrl.id, label: 'OctaTest', protocol: 'Art-Net', ipAddress: '',
      startUniverse: DEFAULT_ASSUMPTIONS.defaultStartUniverse,
    });
    // Data assignment flows through the new instance; the run itself stays automatic.
    const patch = plan().dataPlan.patchTable.find((entry) => entry.runId === first);
    expect(patch).toMatchObject({ controllerId: instance.id, port: 1 });
    expect(project().runs[0].controllerInstanceId).toBeUndefined();
    // The controller is powered by the automatic PSU system and counted in the BOM.
    expect(plan().powerPlan.psuGroups.flatMap((group) => group.poweredControllerIds)).toContain(instance.id);
    expect(plan().bom.lines.find((line) => line.category === 'controller')?.quantity).toBe(1);
  });

  it('fills existing instances before spawning more, and spawns on total pixel capacity', () => {
    const { project, add } = setup();
    // 100 px/port × 4 ports but only 400 px total: run pairs share ports up to 400 px.
    for (let i = 0; i < 8; i += 1) add();
    // 8 × 50 px = 400 px — everything still fits one controller.
    expect(project().controllers).toHaveLength(1);
    add();
    expect(project().controllers).toHaveLength(2);
    expect(project().controllers[1].label).toBe('OctaTest 2');
    expect(project().controllers[1].id).not.toBe(project().controllers[0].id);
  });

  it('spawns per output count in separate-output mode', () => {
    const { project, plan, add } = setup({ assumptions: { ...autoAssumptions, autoControllerPortMode: 'onePerOutput' as const } });
    for (let i = 0; i < 4; i += 1) add();
    expect(project().controllers).toHaveLength(1);
    const fifth = add();
    expect(project().controllers).toHaveLength(2);
    const second = project().controllers[1];
    expect(plan().dataPlan.patchTable.find((entry) => entry.runId === fifth)).toMatchObject({ controllerId: second.id, port: 1 });
  });

  it('uses manually added instances before creating any', () => {
    const { store, id, project, add } = setup();
    const manualId = store.getState().addProjectController(id, { controllerLibraryId: ctrl.id, label: 'Mine' });
    add();
    add();
    expect(project().controllers).toHaveLength(1);
    expect(project().controllers[0]).toMatchObject({ id: manualId, label: 'Mine' });
  });

  it('never creates controllers when automatic assignment is off or no model is resolvable', () => {
    const off = setup({ assumptions: { ...autoAssumptions, autoControllerEnabled: false } });
    off.add();
    expect(off.project().controllers).toHaveLength(0);
    const noModel = setup({ assumptions: { ...autoAssumptions, autoControllerScope: 'auto' as const, preferredControllerId: undefined } });
    noModel.add();
    expect(noModel.project().controllers).toHaveLength(0);
    expect(noModel.plan().dataPlan.unassignedRunIds).toHaveLength(1);
    const missing = setup({ assumptions: { ...autoAssumptions, preferredControllerId: 'ctrl-missing' } });
    missing.add();
    expect(missing.project().controllers).toHaveLength(0);
  });

  it('discards candidates that cannot absorb impossible units', () => {
    // 150 px exceeds the 100 px per-port cap — no number of controllers can ever fit it.
    const { project, plan, add } = setup();
    add(strip(150));
    expect(project().controllers).toHaveLength(0);
    expect(plan().dataPlan.unassignedRunIds).toHaveLength(1);
    // A second fitting run still creates exactly one controller for itself.
    add(strip(50));
    expect(project().controllers).toHaveLength(1);
    const patches = plan().dataPlan.patchTable;
    expect(patches).toHaveLength(1);
    expect(project().runs.filter((run) => run.pixelCount === 50)).toHaveLength(1);
  });

  it('grows capacity when runs are edited larger', () => {
    const roomy = controllerProduct({ id: 'ctrl-roomy', ports: 4, maxPixelsPerPort: 150, maxPixelsTotal: 400 });
    const known = testLibraries({ leds: libraries.leds, controllers: [roomy], powerSupplies: [supply], receivers: libraries.receivers });
    const { store, id, project, add } = setup({ assumptions: { ...autoAssumptions, preferredControllerId: roomy.id } }, known);
    const first = add(strip(100));
    add(strip(100));
    add(strip(100));
    add(strip(100));
    expect(project().controllers).toHaveLength(1);
    store.getState().updateRun(id, first, { pixelCount: 150 });
    // 150 + 100 + 100 + 100 = 450 px exceeds the 400 px controller total.
    expect(project().controllers).toHaveLength(2);
  });

  it('populates in the default automatic scope once a project-wide preference is set', () => {
    // Automatic scope never guesses hardware — but with a preferred controller chosen the
    // creation fallback is unambiguous, so capacity appears without any scope switching.
    const { store, id, project, plan, add } = setup({ assumptions: { ...autoAssumptions, autoControllerScope: 'auto' as const, preferredControllerId: undefined } });
    add();
    expect(project().controllers).toHaveLength(0);
    store.getState().updateProject(id, { assumptions: { ...project().assumptions, preferredControllerId: ctrl.id } });
    expect(project().controllers).toHaveLength(1);
    expect(project().controllers[0].controllerLibraryId).toBe(ctrl.id);
    expect(plan().dataPlan.unassignedRunIds).toHaveLength(0);
    // Assignment still uses any compatible existing capacity first — automatic scope is not restrictive.
    store.getState().updateProject(id, { assumptions: { ...project().assumptions, autoControllerScope: 'auto' } });
    add();
    expect(project().controllers).toHaveLength(1);
  });

  it('creates instances in expanded mode when the option is on and the model supports it', () => {
    const expandable = controllerProduct({ id: 'ctrl-exp', name: 'ExpandTest', ports: 4, maxPixelsPerPort: 100, maxPixelsTotal: 1600, supportsExpandedMode: true });
    const known = testLibraries({ leds: libraries.leds, controllers: [expandable], powerSupplies: [supply], receivers: libraries.receivers });
    const { project, plan, add } = setup({ assumptions: { ...autoAssumptions, preferredControllerId: expandable.id, autoControllerExpandedMode: true } }, known);
    add();
    expect(project().controllers).toHaveLength(1);
    expect(project().controllers[0].expandedMode).toBe(true);
    // Expanded: 8 ports at half capacity (50 px/port). A 60 px run can never fit one port,
    // while the 50 px run patches fine — proving halved per-port capacity is in effect.
    const sixty = add(strip(60));
    expect(plan().dataPlan.unassignedRunIds).toContain(sixty);
    expect(project().controllers).toHaveLength(1);
  });

  it('never expands models without expanded mode support, and defaults off', () => {
    const { project, add } = setup({ assumptions: { ...autoAssumptions, autoControllerExpandedMode: true } });
    add();
    expect(project().controllers[0].expandedMode).toBeUndefined();
    const off = setup();
    off.add();
    expect(off.project().controllers[0].expandedMode).toBeUndefined();
  });

  it('populates existing unassigned runs when the setting is enabled afterwards', () => {
    const { store, id, project, plan, add } = setup({ assumptions: { ...autoAssumptions, preferredControllerId: undefined, autoControllerScope: 'auto' as const } });
    add();
    expect(project().controllers).toHaveLength(0);
    store.getState().updateProject(id, { assumptions: { ...project().assumptions, autoControllerScope: 'global', preferredControllerId: ctrl.id } });
    expect(project().controllers).toHaveLength(1);
    expect(plan().dataPlan.unassignedRunIds).toHaveLength(0);
  });

  it('undoes the run and its auto-created controller in one step', () => {
    const { store, project, add } = setup();
    add();
    expect(project().controllers).toHaveLength(1);
    expect(store.getState().undo()).toBe(true);
    expect(project().runs).toHaveLength(0);
    expect(project().controllers).toHaveLength(0);
    expect(store.getState().redo()).toBe(true);
    expect(project().controllers).toHaveLength(1);
  });

  it('honors per-run preferences and falls back to the project-wide model', () => {
    const other = controllerProduct({ id: 'ctrl-2p', name: 'DuoTest', ports: 2, maxPixelsPerPort: 100, maxPixelsTotal: 200 });
    const known = testLibraries({ leds: libraries.leds, controllers: [ctrl, other], powerSupplies: [supply], receivers: libraries.receivers });
    const { project, add } = setup({ assumptions: { ...autoAssumptions, autoControllerScope: 'perRun' as const } }, known);
    for (let i = 0; i < 4; i += 1) add(strip(50, { preferredControllerId: other.id }));
    expect(project().controllers.map((instance) => instance.controllerLibraryId)).toEqual([other.id]);
    // ctrl-2p is now full (200/200 px). An unpreferred run fits any compatible controller —
    // none have capacity, so the project-wide preferred model is the creation fallback.
    const free = add();
    expect(project().controllers.map((instance) => instance.controllerLibraryId)).toEqual([other.id, ctrl.id]);
    expect(project().runs.find((run) => run.id === free)?.preferredControllerId).toBeUndefined();
  });

  it('duplicating runs grows controller capacity like adding them', () => {
    const { store, id, project, add } = setup({ assumptions: { ...autoAssumptions, autoControllerPortMode: 'onePerOutput' as const } });
    const first = add();
    for (let i = 0; i < 3; i += 1) store.getState().duplicateRun(id, first);
    expect(project().controllers).toHaveLength(1);
    store.getState().duplicateRun(id, first);
    expect(project().runs).toHaveLength(5);
    expect(project().controllers).toHaveLength(2);
  });

  it('initializes receivers on auto-created long-range senders like manual adds', () => {
    const seeds = createSeedLibraries();
    const t8 = seeds.controllers.find((product) => product.id === 'ctrl-advatek-pixlite-t8-s-mk3')!;
    const { project, plan, add } = setup({ assumptions: { ...autoAssumptions, preferredPsuId: undefined, preferredControllerId: t8.id } }, seeds);
    add();
    expect(project().controllers).toHaveLength(1);
    const instance = project().controllers[0];
    expect(instance.receivers?.length).toBeGreaterThan(0);
    expect(plan().dataPlan.unassignedRunIds).toHaveLength(0);
  });

  it.each([
    ['ctrl-advatek-pixlite-t8-s-mk3', true, 'rcvr-advatek-pixlite-r1f-s', 'rcvr-advatek-pixlite-r4d-s'],
    ['ctrl-advatek-pixlite-t16x-s-mk3', false, 'rcvr-advatek-pixlite-r2f-s', 'rcvr-advatek-pixlite-r1f-s'],
    ['ctrl-sheet-advatek-pixlite-16-long-range-mk2', true, 'rcvr-advatek-pixlite-r4d-s', 'rcvr-advatek-pixlite-mk2-long-range-receiver'],
  ] as const)('ignores unsupported automatic preferences on %s (expanded: %s) on both new and existing jacks', (sender, expanded, savedReceiver, expected) => {
    const seeds = createSeedLibraries();
    const product = seeds.controllers.find(p => p.id === sender)!;
    product.longRange!.receiverProductIds = product.longRange!.expandedReceiverProductIds = [savedReceiver];
    const assumptions = { ...autoAssumptions, preferredControllerId: sender, autoControllerPortMode: 'onePerOutput' as const,
      autoControllerExpandedMode: expanded, preferredReceiverBySender: { [sender]: savedReceiver } };
    const { project, add, plan } = setup({ assumptions }, seeds);
    for (let i = 0; i < 5; i++) add();
    expect(project().controllers).toHaveLength(1);
    const boards = project().controllers[0].receivers!;
    expect(boards.length).toBeGreaterThan(1);
    expect(boards.every(board => board.receiverProductId === expected)).toBe(true);
    expect(plan().dataPlan.unassignedRunIds).toEqual([]);
  });

  it.each([false, true])('fills all eight T8-S jacks before adding another sender (expanded: %s)', expanded => {
    const sender = 'ctrl-advatek-pixlite-t8-s-mk3';
    const receiver = expanded ? 'rcvr-advatek-pixlite-r2f-s' : 'rcvr-advatek-pixlite-r1f-s';
    const assumptions = { ...autoAssumptions, preferredControllerId: sender, autoControllerPortMode: 'onePerOutput' as const,
      autoControllerExpandedMode: expanded, preferredReceiverBySender: { [sender]: receiver } };
    const { store, id, project, add, plan } = setup({ assumptions }, createSeedLibraries());
    const first = add();
    const capacity = expanded ? 32 : 16;
    for (let i = 1; i < capacity; i++) store.getState().duplicateRun(id, first);
    expect(project().controllers).toHaveLength(1);
    const [original] = project().controllers;
    expect(original.receivers?.map(board => board.senderPort)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(original.receivers?.every(board => board.receiverProductId === receiver)).toBe(true);
    expect(plan().dataPlan.assignments.map(a => a.port)).toEqual(Array.from({ length: capacity }, (_, i) => i + 1));
    add();
    expect(project().controllers).toHaveLength(2);
    expect(project().controllers[0]).toEqual(original);
    expect(project().controllers[1].receivers).toMatchObject([{ senderPort: 1, receiverProductId: receiver }]);
    expect(plan().dataPlan.unassignedRunIds).toEqual([]);
  });

  it.each([
    ['ctrl-advatek-pixlite-t8-s-mk3', 2, 2],
    ['ctrl-advatek-pixlite-t16x-s-mk3', 1, 1],
  ] as const)('numbers automatic receivers through 10 across the project on %s', (sender, outputsPerBoard, senderCount) => {
    const assumptions = { ...autoAssumptions, preferredControllerId: sender, autoControllerPortMode: 'onePerOutput' as const,
      preferredReceiverBySender: { [sender]: 'rcvr-advatek-pixlite-r1f-s' } };
    const { project, add } = setup({ assumptions }, createSeedLibraries());
    for (let i = 0; i < 11 * outputsPerBoard; i++) add();
    expect(project().controllers).toHaveLength(senderCount);
    const labels = project().controllers.flatMap(c => c.receivers?.map(board => board.label) ?? []);
    expect(labels).toEqual(Array.from({ length: 11 }, (_, i) => `Receiver ${i + 1}`));
  });

  it('fills a gap between wired PixLite jacks and does not add boards for oversized runs', () => {
    const sender = 'ctrl-advatek-pixlite-t8-s-mk3';
    const boards = [1, 3].map(senderPort => ({ id: `board-${senderPort}`, label: `Receiver ${senderPort}`,
      receiverProductId: 'rcvr-advatek-pixlite-r2f-s', senderPort }));
    const { store, id, project, add, plan } = setup({
      assumptions: { ...autoAssumptions, preferredControllerId: sender },
    }, createSeedLibraries());
    const controllerInstanceId = store.getState().addProjectController(id, { controllerLibraryId: sender, receivers: boards });
    for (const controllerPort of [1, 2, 5, 6]) add(strip(1020, { controllerInstanceId, controllerPort }));
    add();
    expect(plan().dataPlan.assignments.map(a => a.port)).toEqual([1, 2, 5, 6, 3]);
    const oversized = add(strip(1021));
    expect(plan().dataPlan.unassignedRunIds).toEqual([oversized]);
    expect(project().controllers).toHaveLength(1);
    expect(project().controllers[0].receivers).toEqual([...boards, expect.objectContaining({ senderPort: 2, label: 'Receiver 2' })]);
  });

  it('uses the preferred receiver on new senders without replacing existing boards when the mode changes', () => {
    const sender = 'ctrl-advatek-pixlite-t8-s-mk3';
    const receiver = 'rcvr-advatek-pixlite-r1f-s';
    const assumptions = { ...autoAssumptions, preferredControllerId: sender, autoControllerPortMode: 'onePerOutput' as const,
      preferredReceiverBySender: { [sender]: receiver } };
    const { store, id, project, add, plan } = setup({ assumptions }, createSeedLibraries());
    add();
    expect(project().controllers[0].receivers?.[0].receiverProductId).toBe(receiver);
    expect(JSON.parse(store.getState().exportProjectJson(id)!).assumptions.preferredReceiverBySender).toEqual({ [sender]: receiver });
    store.getState().updateProject(id, { assumptions: { ...assumptions, autoControllerExpandedMode: true } });
    add();
    add();
    expect(project().controllers.map(controller => controller.receivers?.[0].receiverProductId))
      .toEqual([receiver, 'rcvr-advatek-pixlite-r4d-s']);
    expect(plan().dataPlan.unassignedRunIds).toEqual([]);
  });

  it('duplicating a manually pinned run gives every copy its own output in separate-output mode', () => {
    const { store, id, project, plan, add } = setup({ assumptions: { ...autoAssumptions, autoControllerPortMode: 'onePerOutput' as const } });
    const first = add();
    const controllerId = project().controllers[0].id;
    store.getState().updateRun(id, first, { controllerInstanceId: controllerId, controllerPort: 1 });
    // Four copies push past the 4-port controller — every copy must get its own output.
    for (let i = 0; i < 4; i += 1) store.getState().duplicateRun(id, first);
    expect(project().runs).toHaveLength(5);
    expect(project().controllers).toHaveLength(2);
    const patches = plan().dataPlan.patchTable;
    expect(patches).toHaveLength(5);
    const pairs = new Set(patches.map((patch) => `${patch.controllerId}:${patch.port}`));
    expect(pairs.size).toBe(5);
    expect(patches.some((patch) => patch.controllerId === project().controllers[1].id)).toBe(true);
    // The original keeps its explicit pin; the copies carry no manual wiring at all.
    expect(project().runs.find((run) => run.id === first)).toMatchObject({ controllerInstanceId: controllerId, controllerPort: 1 });
    expect(project().runs.filter((run) => run.id !== first)
      .every((run) => run.controllerInstanceId === undefined && run.controllerPort === undefined && run.dataDisconnected === undefined)).toBe(true);
  });

  it('a data-disconnected source duplicates into automatic assignment in separate-output mode', () => {
    const { store, id, project, plan, add } = setup({ assumptions: { ...autoAssumptions, autoControllerPortMode: 'onePerOutput' as const } });
    const first = add(strip(50, { dataDisconnected: true }));
    const copyId = store.getState().duplicateRun(id, first)!;
    const copy = project().runs.find((run) => run.id === copyId)!;
    expect(copy.dataDisconnected).toBeUndefined();
    expect(copy.controllerInstanceId).toBeUndefined();
    expect(copy.controllerPort).toBeUndefined();
    expect(plan().dataPlan.patchTable.find((entry) => entry.runId === copyId)).toBeDefined();
    expect(project().runs.find((run) => run.id === first)?.dataDisconnected).toBe(true);
  });

  it('duplicates keep the previous pin in daisy mode and with automatic controllers off', () => {
    const daisy = setup({ assumptions: { ...autoAssumptions, autoControllerPortMode: 'daisyChain' as const } });
    const daisyFirst = daisy.add();
    const daisyControllerId = daisy.project().controllers[0].id;
    daisy.store.getState().updateRun(daisy.id, daisyFirst, { controllerInstanceId: daisyControllerId, controllerPort: 2 });
    const daisyCopy = daisy.store.getState().duplicateRun(daisy.id, daisyFirst)!;
    expect(daisy.project().runs.find((run) => run.id === daisyCopy)).toMatchObject({ controllerInstanceId: daisyControllerId, controllerPort: 2 });

    const off = setup({ assumptions: { ...autoAssumptions, autoControllerEnabled: false } });
    const manualId = off.store.getState().addProjectController(off.id, { controllerLibraryId: ctrl.id, label: 'Mine' });
    const pinned = off.add(strip(50, { controllerInstanceId: manualId, controllerPort: 2 }));
    const copy = off.store.getState().duplicateRun(off.id, pinned)!;
    expect(off.project().runs.find((run) => run.id === copy)).toMatchObject({ controllerInstanceId: manualId, controllerPort: 2 });
  });

  it('diagram drops and Alt copies take their own outputs with auto-connect on, and stay off with it off', () => {
    const { store, id, project, plan, add } = setup({ assumptions: { ...autoAssumptions, autoControllerPortMode: 'onePerOutput' as const } });
    store.getState().updateProject(id, { autoConnectDroppedRuns: true });
    const first = add();
    // Dropping a run sourced from the previous run forces neither a chain link nor a pin.
    const settings = droppedRunSettings(project(), libraries, { power: { kind: 'run', id: first }, data: { kind: 'run', id: first } });
    expect(settings.dataFromRunId).toBeUndefined();
    expect(settings.controllerInstanceId).toBeUndefined();
    expect(settings.dataDisconnected).toBeUndefined();
    const dropped = store.getState().addRun(id, { ...strip(), ...settings });
    const patches = () => plan().dataPlan.patchTable;
    const pair = (runId: string) => {
      const patch = patches().find((entry) => entry.runId === runId)!;
      return `${patch.controllerId}:${patch.port}`;
    };
    expect(pair(dropped)).not.toBe(pair(first));

    // Alt-drag run copy with auto-connect on takes its own output too.
    const props = (): DiagramProps => ({ project: project(), libraries, plan: plan(), unitSystem: 'metric' });
    const nodes = () => editorGraph(props()).nodes;
    const copyId = duplicateDiagramHardware(store.getState(), props(), nodes().find((node) => node.id === nodeId('run', first))!, { x: 0, y: 0 }, nodes())!.split(':')[1];
    const copy = project().runs.find((run) => run.id === copyId)!;
    expect(copy.dataDisconnected).toBeUndefined();
    expect(copy.powerFromRunId).toBeUndefined();
    expect(copy.powerDisconnected).toBeUndefined();
    expect(pair(copyId)).not.toBe(pair(first));
    expect(pair(copyId)).not.toBe(pair(dropped));

    // Off must bypass the allocator even when every strip normally gets its own output.
    store.getState().updateProject(id, { autoConnectDroppedRuns: false });
    const offCopyId = duplicateDiagramHardware(store.getState(), props(), nodes().find((node) => node.id === nodeId('run', first))!, { x: 10, y: 10 }, nodes())!.split(':')[1];
    const offCopy = project().runs.find((run) => run.id === offCopyId)!;
    expect(offCopy.dataDisconnected).toBe(true);
    expect(offCopy.powerDisconnected).toBe(true);
    expect(patches().some(entry => entry.runId === offCopyId)).toBe(false);
  });

  it('manual assignments are never rewritten and disconnected runs spawn nothing', () => {
    const { store, id, project, plan, add } = setup();
    const manualId = store.getState().addProjectController(id, { controllerLibraryId: ctrl.id, label: 'Mine' });
    const pinned = add(strip(50, { controllerInstanceId: manualId, controllerPort: 2 }));
    const disconnected = add(strip(50, { dataDisconnected: true }));
    const automatic = add(strip(50));
    // The manual instance has ample spare capacity, so the automatic run shares it —
    // no new controller is created, and neither manual wiring nor disconnects are touched.
    expect(project().controllers).toHaveLength(1);
    expect(plan().dataPlan.patchTable.find((entry) => entry.runId === automatic)).toMatchObject({ controllerId: manualId });
    const pinnedRun = project().runs.find((run) => run.id === pinned)!;
    expect(pinnedRun).toMatchObject({ controllerInstanceId: manualId, controllerPort: 2 });
    expect(project().runs.find((run) => run.id === disconnected)?.dataDisconnected).toBe(true);
  });
});
