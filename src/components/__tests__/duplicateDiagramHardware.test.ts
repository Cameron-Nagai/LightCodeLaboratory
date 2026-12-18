import { describe, expect, it } from 'vitest';
import { memoryRepository } from '../../data/repository';
import { calculateProjectPlan } from '../../engine';
import { projectMains } from '../../engine/mains';
import { createAppStore } from '../../store/useAppStore';
import { beginCopyDrag, duplicateDiagramHardware, settleCopyDrag } from '../diagram/duplicateHardware';
import { editorGraph, nodeId, recordDrop, type DiagramProps, type DropSources, type HardwareNode, type Kind } from '../diagram/editorGraph';

function setup() {
  const store = createAppStore(memoryRepository());
  const projectId = store.getState().loadExampleProject();
  const current = () => store.getState().projects.find(candidate => candidate.id === projectId)!;
  const props = (): DiagramProps => ({
    project: current(),
    libraries: store.getState().libraries,
    plan: calculateProjectPlan(current(), store.getState().libraries),
    unitSystem: 'imperial',
  });
  const nodes = () => editorGraph(props()).nodes;
  const nodeOf = (kind: Kind, key: string): HardwareNode => {
    const node = nodes().find(candidate => candidate.id === nodeId(kind, key));
    expect(node, `node ${kind}:${key}`).toBeDefined();
    return node!;
  };
  const duplicate = (kind: Kind, key: string, position = { x: 40, y: 60 }, sources?: DropSources) =>
    duplicateDiagramHardware(store.getState(), props(), nodeOf(kind, key), position, nodes(), sources);
  return { store, projectId, current, props, nodes, nodeOf, duplicate };
}

describe('duplicateDiagramHardware', () => {
  it('copies a run with config but no wiring, keeps the original wired, and undoes in one step', () => {
    const { store, current, duplicate } = setup();
    const before = current();
    const source = before.runs[0];
    const addedId = duplicate('run', source.id);
    expect(addedId).toBeTruthy();
    const addedKey = addedId!.split(':')[1];
    expect(addedKey).not.toBe(source.id);
    const after = current();
    expect(after.runs).toHaveLength(before.runs.length + 1);
    // Original wiring untouched.
    expect(after.runs.find(run => run.id === source.id)).toEqual(source);
    const copy = after.runs.find(run => run.id === addedKey)!;
    expect(copy.name).toBe(`${source.name} copy`);
    expect(copy.ledProductId).toBe(source.ledProductId);
    expect(copy.pixelCount).toBe(source.pixelCount);
    expect(copy.group).toBe(source.group);
    expect(copy.feedWireLengthMeters).toBe(source.feedWireLengthMeters);
    expect(copy.powerDisconnected).toBe(true);
    expect(copy.dataDisconnected).toBe(true);
    expect(copy.controllerInstanceId).toBeUndefined();
    expect(copy.controllerPort).toBeUndefined();
    expect(copy.distroInstanceId).toBeUndefined();
    expect(copy.psuInstanceId).toBeUndefined();
    expect(copy.injectionOutputs).toBeUndefined();
    // Position snapshot covers the copy and keeps visible modules placed.
    expect(after.diagramPositions?.[addedId!]).toEqual({ x: 40, y: 60 });
    expect(Object.keys(after.diagramPositions ?? {}).length).toBeGreaterThan(1);
    expect(store.getState().undo()).toBe(true);
    expect(current()).toEqual(before);
  });

  it('copies a PSU with product and notes, disconnected from mains', () => {
    const { store, current, duplicate } = setup();
    const before = current();
    const source = before.psus[0];
    const addedId = duplicate('psu', source.id);
    const addedKey = addedId!.split(':')[1];
    const after = current();
    expect(after.psus).toHaveLength(2);
    const copy = after.psus.find(psu => psu.id === addedKey)!;
    expect(copy.psuProductId).toBe(source.psuProductId);
    expect(copy.notes).toBe(source.notes);
    expect(copy.label).toBe(`${source.label} copy`);
    expect(after.disconnectedMains).toContain(`instance:${addedKey}`);
    expect(after.psus.find(psu => psu.id === source.id)).toEqual(source);
    expect(store.getState().undo()).toBe(true);
    expect(current()).toEqual(before);
  });

  it('copies a distro using its library model and notes only', () => {
    const { store, current, duplicate } = setup();
    const before = current();
    const source = before.distros[0];
    const addedId = duplicate('distro', source.id);
    const addedKey = addedId!.split(':')[1];
    const after = current();
    expect(after.distros).toHaveLength(2);
    const copy = after.distros.find(distro => distro.id === addedKey)!;
    expect(copy.distroLibraryId).toBe(source.distroLibraryId);
    expect(copy.notes).toBe(source.notes);
    expect(copy.label).toBe(`${source.label} copy`);
    expect(copy.psuInstanceId).toBeUndefined();
    expect(copy.controllerInstanceId).toBeUndefined();
    expect(store.getState().undo()).toBe(true);
    expect(current()).toEqual(before);
  });

  it('copies a step-down converter with its rating and efficiency', () => {
    const { store, current, projectId, duplicate } = setup();
    const stepDownId = store.getState().addProjectStepDown(projectId);
    store.getState().updateProjectStepDown(projectId, stepDownId, { label: 'Bench converter', ratedOutputWatts: 240, efficiencyPercent: 94 });
    const before = current();
    const addedId = duplicate('stepDown', stepDownId);
    const addedKey = addedId!.split(':')[1];
    const after = current();
    expect(after.stepDowns).toHaveLength(2);
    const copy = after.stepDowns!.find(stepDown => stepDown.id === addedKey)!;
    expect(copy.ratedOutputWatts).toBe(240);
    expect(copy.efficiencyPercent).toBe(94);
    expect(copy.label).toBe('Bench converter copy');
    expect(copy.psuInstanceId).toBeUndefined();
    expect(store.getState().undo()).toBe(true);
    // Undo covers the duplicate only; the seeded converter stays.
    expect(current().stepDowns).toHaveLength(1);
    expect(current()).toEqual(before);
  });

  it('copies a controller with model and protocol but clears IP, power and receivers', () => {
    const { store, current, duplicate } = setup();
    const before = current();
    const source = before.controllers[0];
    const addedId = duplicate('controller', source.id);
    const addedKey = addedId!.split(':')[1];
    const after = current();
    expect(after.controllers).toHaveLength(2);
    const copy = after.controllers.find(controller => controller.id === addedKey)!;
    expect(copy.controllerLibraryId).toBe(source.controllerLibraryId);
    expect(copy.protocol).toBe(source.protocol);
    expect(copy.label).toBe(`${source.label} copy`);
    expect(copy.ipAddress).toBe('');
    expect(copy.powerDisconnected).toBe(true);
    expect(copy.powerPsuInstanceId).toBeUndefined();
    expect(copy.powerDistroInstanceId).toBeUndefined();
    expect(copy.receivers).toEqual([]);
    // Every existing run keeps its original controller assignment.
    expect(after.runs.map(run => [run.id, run.controllerInstanceId])).toEqual(before.runs.map(run => [run.id, run.controllerInstanceId]));
    expect(store.getState().undo()).toBe(true);
    expect(current()).toEqual(before);
  });

  it('copies an AC main with source voltage and breaker while pinning existing feeds', () => {
    const { store, current, props, duplicate } = setup();
    const before = current();
    const source = projectMains(before)[0];
    const addedId = duplicate('mains', source.id);
    const addedKey = addedId!.split(':')[1];
    const after = current();
    const mains = projectMains(after);
    expect(mains).toHaveLength(2);
    const copy = mains.find(main => main.id === addedKey)!;
    expect(copy.voltage).toBe(source.voltage);
    expect(copy.breakerRatingAmps).toBe(source.breakerRatingAmps);
    // Existing feeds stay on their current mains; nothing is moved to the new circuit.
    const feeds = props().plan.powerPlan.mains.feeds.filter(feed => feed.mainId);
    for (const feed of feeds) expect(after.mainsAssignments?.[feed.key]).toBe(feed.mainId);
    expect(after.mainsAssignments?.[addedKey]).toBeUndefined();
    expect(store.getState().undo()).toBe(true);
    expect(current()).toEqual(before);
  });
});

describe('copy drag gesture helpers', () => {
  const node = { id: 'run:one', position: { x: 10, y: 20 } } as HardwareNode;

  it('latches copy intent only when Alt/Option is held at drag start', () => {
    expect(beginCopyDrag({ altKey: true }, node)).toEqual({ nodeId: 'run:one', start: { x: 10, y: 20 }, cancelled: false });
    expect(beginCopyDrag({ altKey: false }, node)).toBeUndefined();
    expect(beginCopyDrag({}, node)).toBeUndefined();
  });

  it('commits on movement, never on zero movement or after cancellation, and ignores other nodes', () => {
    const drag = beginCopyDrag({ altKey: true }, node)!;
    expect(settleCopyDrag(drag, { ...node, position: { x: 30, y: 20 } })).toBe('copy');
    expect(settleCopyDrag(drag, node)).toBe('cancelled');
    expect(settleCopyDrag({ ...drag, cancelled: true }, { ...node, position: { x: 30, y: 20 } })).toBe('cancelled');
    expect(settleCopyDrag(drag, { ...node, id: 'run:other', position: { x: 30, y: 20 } })).toBe('ignore');
    expect(settleCopyDrag(undefined, node)).toBe('ignore');
  });
});

describe('run copy auto-connect parity', () => {
  it('chains power off the last run like a drop, and recordDrop sources chain repeated copies', () => {
    const { store, projectId, current, duplicate } = setup();
    store.getState().updateProject(projectId, { autoConnectDroppedRuns: true });
    const source = current().runs[0];
    const last = current().runs.at(-1)!;
    const firstId = duplicate('run', source.id, { x: 10, y: 10 })!;
    const first = current().runs.find(run => run.id === firstId.split(':')[1])!;
    expect(first.powerFromRunId).toBe(last.id);
    expect(first.powerDisconnected).toBeUndefined();
    // recordDrop treats the copy as the most recent drop: next copy chains from it.
    const sources = recordDrop({}, 'run', first.id);
    const secondId = duplicate('run', source.id, { x: 20, y: 20 }, sources)!;
    const second = current().runs.find(run => run.id === secondId.split(':')[1])!;
    expect(second.powerFromRunId).toBe(first.id);
    expect(second.dataFromRunId).toBe(first.id);
  });

  it('wires explicit PSU/controller drop sources with compatible voltage and never copies pins', () => {
    const { store, projectId, current, duplicate } = setup();
    store.getState().updateProject(projectId, { autoConnectDroppedRuns: true });
    const source = current().runs[0];
    const sources: DropSources = {
      power: { kind: 'psu', id: current().psus[0].id },
      data: { kind: 'controller', id: current().controllers[0].id },
    };
    const addedId = duplicate('run', source.id, { x: 10, y: 10 }, sources)!;
    const copy = current().runs.find(run => run.id === addedId.split(':')[1])!;
    expect(copy.psuInstanceId).toBe(sources.power!.id);
    expect(copy.controllerInstanceId).toBe(sources.data!.id);
    expect(copy.powerDisconnected).toBeUndefined();
    expect(copy.dataDisconnected).toBeUndefined();
    // Pins/ports are never carried over or assigned by the copy.
    expect(copy.psuOutput).toBeUndefined();
    expect(copy.distroOutput).toBeUndefined();
    expect(copy.controllerPort).toBeUndefined();
    expect(copy.distroInstanceId).toBeUndefined();
  });

  it('keeps data wiring on a power voltage mismatch and stays disconnected when auto-connect is off', () => {
    const { store, projectId, current, duplicate } = setup();
    store.getState().updateProject(projectId, { autoConnectDroppedRuns: true });
    const source = current().runs[0];
    store.getState().updateRun(projectId, source.id, { voltageOverride: 5 });
    const sources: DropSources = {
      power: { kind: 'psu', id: current().psus[0].id },
      data: { kind: 'controller', id: current().controllers[0].id },
    };
    const addedId = duplicate('run', source.id, { x: 10, y: 10 }, sources)!;
    const copy = current().runs.find(run => run.id === addedId.split(':')[1])!;
    expect(copy.voltageOverride).toBe(5);
    // 5V copy vs 12V PSU: power disconnects, data still wires like a drop.
    expect(copy.powerDisconnected).toBe(true);
    expect(copy.psuInstanceId).toBeUndefined();
    expect(copy.controllerInstanceId).toBe(sources.data!.id);

    store.getState().updateProject(projectId, { autoConnectDroppedRuns: false });
    const before = current();
    const offId = duplicate('run', source.id, { x: 20, y: 20 }, sources)!;
    const off = current().runs.find(run => run.id === offId.split(':')[1])!;
    expect(off.powerDisconnected).toBe(true);
    expect(off.dataDisconnected).toBe(true);
    expect(off.controllerInstanceId).toBeUndefined();
    expect(store.getState().undo()).toBe(true);
    expect(current()).toEqual(before);
  });
});
