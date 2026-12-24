import { describe, expect, it } from 'vitest';
import { memoryRepository } from '../../data/repository';
import { calculateProjectPlan } from '../../engine';
import { projectMains } from '../../engine/mains';
import { createAppStore } from '../../store/useAppStore';
import { beginCopyDrag, duplicateDiagramHardware, duplicateDiagramSelection, settleCopyDrag } from '../diagram/duplicateHardware';
import { editorGraph, nodeId, type DiagramProps, type HardwareNode, type Kind } from '../diagram/editorGraph';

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
  const duplicate = (kind: Kind, key: string, position = { x: 40, y: 60 }) =>
    duplicateDiagramHardware(store.getState(), props(), nodeOf(kind, key), position, nodes());
  return { store, projectId, current, props, nodes, nodeOf, duplicate };
}

describe('duplicateDiagramHardware', () => {
  it('rebuilds only internal power, data, returns and mains, even with auto-connect enabled', () => {
    const { store, projectId, current, props, nodes } = setup();
    const state = store.getState();
    const [, second] = current().runs;
    state.updateProject(projectId, { autoConnectDroppedRuns: true });
    const before = current();
    const all = nodes();
    const selection = all.filter(n => n.data.kind !== 'run' || n.data.key === second.id);
    const targets = selection.map(node => ({ node, position: node.position }));
    const ids = duplicateDiagramSelection(store.getState, props(), targets, all);
    const edges = editorGraph(props()).edges.filter(e => ids.includes(e.source) || ids.includes(e.target));
    expect(edges.every(e => ids.includes(e.source) && ids.includes(e.target))).toBe(true);
    expect(edges.map(e => e.data.kind)).toEqual(expect.arrayContaining(['power', 'negative', 'data', 'ac']));
    expect(current().runs.at(-1)).toMatchObject({
      controllerInstanceId: current().controllers.at(-1)!.id, controllerPort: 2,
      distroInstanceId: current().distros.at(-1)!.id,
    });
    const psu = ids[selection.findIndex(n => n.id === `psu:${before.psus[0].id}`)];
    expect(`psu:${current().distros.at(-1)?.psuInstanceId}`).toBe(psu);
    state.undo();
    expect(current()).toEqual(before);
  });

  it('keeps strip-to-strip connections but excludes the source PSU and controller', () => {
    const { store, projectId, current, props, nodes } = setup();
    const [first, second] = current().runs;
    store.getState().updateProject(projectId, { autoConnectDroppedRuns: true, runs: current().runs.map(run =>
      run.id === second.id ? { ...run, controllerInstanceId: undefined, controllerPort: undefined, distroInstanceId: undefined,
        dataFromRunId: first.id, powerFromRunId: first.id } : run) });
    const all = nodes();
    const targets = all.filter(n => [first.id, second.id].includes(n.data.key)).map(node => ({ node, position: node.position }));
    const ids = duplicateDiagramSelection(store.getState, props(), targets, all);
    const edges = editorGraph(props()).edges.filter(e => ids.includes(e.source) || ids.includes(e.target));
    expect(edges.map(e => e.data.kind).sort()).toEqual(['data', 'negative', 'power']);
    expect(edges.every(e => e.source === ids[0] && e.target === ids[1])).toBe(true);
  });

  it('pastes the captured settings after edits or deletion, using live names and one undo step', () => {
    const { store, projectId, current, props, nodes } = setup();
    const state = store.getState();
    state.updateProject(projectId, { autoConnectDroppedRuns: false });
    const original = props();
    const strip = original.project.runs[0];
    const psu = original.project.psus[0];
    const copies = nodes().filter(node => node.id === `run:${strip.id}` || node.id === `psu:${psu.id}`)
      .map(node => ({ node, position: { x: node.position.x + 500, y: node.position.y + 100 } }));
    state.deleteRun(projectId, strip.id);
    state.updateProjectPsu(projectId, psu.id, { label: 'Renamed panel', notes: 'Edited after copying' });
    state.addRun(projectId, { name: `${strip.name} 2` });
    const before = current();
    const ids = duplicateDiagramSelection(store.getState, props(), copies, nodes(), original);
    expect(ids).toHaveLength(2);
    expect(current().runs.at(-1)).toMatchObject({ name: `${strip.name} 3`, pixelCount: strip.pixelCount, dataDisconnected: true });
    expect(current().psus.at(-1)?.label).toBe('Garage LRS-350-13');
    expect(current().psus.at(-1)?.notes).toBe(psu.notes);
    expect(ids.map(id => current().diagramPositions?.[id])).toEqual(copies.map(copy => copy.position));
    state.undo();
    expect(current()).toEqual(before);
  });

  it('keeps padding, skips occupied numbers and reserves names during a group drag', () => {
    const { store, projectId, current, props, nodes, duplicate } = setup();
    const state = store.getState();
    const original = current().psus[0];
    state.updateProjectPsu(projectId, original.id, { label: 'Stage-009' });
    state.addProjectPsu(projectId, { label: 'Stage-010', psuProductId: original.psuProductId });
    const all = nodes();
    const copies = all.filter(node => node.data.kind === 'psu').map(node => ({ node, position: node.position }));
    duplicateDiagramSelection(store.getState, props(), copies, all);
    expect(current().psus.map(p => p.label)).toEqual(['Stage-009', 'Stage-010', 'Stage-011', 'Stage-012']);
    duplicate('psu', current().psus[3].id);
    expect(current().psus[4].label).toBe('Stage-013');
  });

  it('duplicates mixed selections without replacing earlier copies and undoes the group in one step', () => {
    const { store, projectId, current, props, nodes } = setup();
    const state = store.getState();
    const first = projectMains(current())[0];
    state.updateProject(projectId, { acMains: [first, { ...first, id: 'second', name: 'Second' }] });
    const before = current();
    const all = nodes();
    const copies = all.filter(n => n.data.kind === 'mains' || n.data.kind === 'run').map(node => ({
      node, position: { x: node.position.x + 400, y: node.position.y - 110 },
    }));
    const ids = duplicateDiagramSelection(store.getState, props(), copies, all);
    expect(ids).toHaveLength(copies.length);
    expect(projectMains(current())).toHaveLength(4);
    expect(current().runs).toHaveLength(before.runs.length * 2);
    const after = nodes();
    for (const [index, id] of ids.entries()) {
      expect(after.find(n => n.id === id)?.position).toEqual(copies[index].position);
      expect(after.find(n => n.id === copies[index].node.id)?.position).toEqual(copies[index].node.position);
    }
    state.undo();
    expect(current()).toEqual(before);
  });

  it('keeps the original wired and undoes the copy and its placement in one step', () => {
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
    expect(copy.name).toBe(`${source.name} 2`);
    expect(copy.ledProductId).toBe(source.ledProductId);
    expect(copy.pixelCount).toBe(source.pixelCount);
    expect(copy.group).toBe(source.group);
    expect(copy.feedWireLengthMeters).toBe(source.feedWireLengthMeters);
    expect(copy.powerFromRunId).toBeUndefined();
    expect(copy.dataFromRunId).toBeUndefined();
    expect(copy.distroOutput).toBeUndefined();
    expect(copy.psuOutput).toBeUndefined();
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
    expect(copy.label).toBe('Garage LRS-350-13');
    expect(after.disconnectedMains).toContain(`instance:${addedKey}`);
    expect(after.psus.find(psu => psu.id === source.id)).toEqual(source);
    expect(store.getState().undo()).toBe(true);
    expect(current()).toEqual(before);
  });

  it('connects a duplicated PSU to AC mains only when both auto mains and auto-connect on drop are on', () => {
    const { store, current, duplicate } = setup();
    const source = current().psus[0];

    store.getState().updateProject(current().id, {
      autoConnectDroppedRuns: false,
      assumptions: { ...current().assumptions, autoMainsEnabled: true },
    });
    const offDropKey = duplicate('psu', source.id)!.split(':')[1];
    expect(current().disconnectedMains).toContain(`instance:${offDropKey}`);

    store.getState().updateProject(current().id, {
      autoConnectDroppedRuns: true,
      assumptions: { ...current().assumptions, autoMainsEnabled: false },
    });
    const offMainsKey = duplicate('psu', source.id)!.split(':')[1];
    expect(current().disconnectedMains).toContain(`instance:${offMainsKey}`);

    store.getState().updateProject(current().id, {
      autoConnectDroppedRuns: true,
      assumptions: { ...current().assumptions, autoMainsEnabled: true },
    });
    const connectedKey = duplicate('psu', source.id)!.split(':')[1];
    expect(current().disconnectedMains ?? []).not.toContain(`instance:${connectedKey}`);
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
    expect(copy.label).toBe('Garage Power-6');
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
    expect(copy.label).toBe('Bench converter 2');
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
    expect(copy.label).toBe(`${source.label} 2`);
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
    expect(copy.name).toBe(`${source.name} 2`);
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
  it.each([false, undefined])('leaves repeated run copies unwired with auto-connect %s', autoConnectDroppedRuns => {
    const { store, projectId, current, duplicate, props } = setup();
    store.getState().updateProject(projectId, { autoConnectDroppedRuns });
    const source = current().runs[0];
    const ids = [duplicate('run', source.id)!, duplicate('run', source.id)!];
    expect(current().runs.slice(-2).map(run => run.name)).toEqual([`${source.name} 2`, `${source.name} 3`]);
    const { edges } = editorGraph(props());
    expect(edges.filter(edge => ids.includes(edge.source) || ids.includes(edge.target))).toEqual([]);
    for (const copy of current().runs.slice(-2)) {
      expect(copy).toMatchObject({ powerDisconnected: true, dataDisconnected: true, ledProductId: source.ledProductId });
      expect(copy.controllerInstanceId).toBeUndefined();
      expect(copy.distroInstanceId).toBeUndefined();
    }
  });

  it('matches Project Setup for repeated copies with drop auto-connect enabled', () => {
    const { store, projectId, current, duplicate, props } = setup();
    store.getState().updateProject(projectId, { autoConnectDroppedRuns: true });
    const source = current().runs[0];
    const snapshot = (id: string) => {
      const run = current().runs.find(r => r.id === id)!;
      const feeds = editorGraph(props()).edges.filter(edge => edge.target === nodeId('run', id))
        .map(edge => [
          current().runs.find(r => nodeId('run', r.id) === edge.source)?.name ?? edge.source,
          edge.sourceHandle, edge.targetHandle,
        ]);
      return { run: { ...run, id: undefined }, feeds };
    };
    const expected = [1, 2].map(() => snapshot(store.getState().duplicateRun(projectId, source.id)!));
    store.getState().undo();
    store.getState().undo();
    const actual = [1, 2].map(() => snapshot(duplicate('run', source.id)!.slice(4)));
    expect(actual).toEqual(expected);
  });
});
