import { describe, expect, it, vi } from 'vitest';
import { memoryRepository } from '../../data/repository';
import { createSeedLibraries } from '../../data/seedLibraries';
import { calculateProjectPlan } from '../../engine';
import { testProject, testRun } from '../../engine/__tests__/helpers';
import { pixLiteReceivers, pixLiteSenders } from '../../engine/pixLite';
import { controllerOutputs } from '../../engine/receivers';
import { createAppStore } from '../../store/useAppStore';
import type { Project, ProjectController } from '../../types/models';
import { applyClockEdit, clockChecksForEdit, lostClockSwitchConnections, receiverClockCheck } from '../controllers/clockedPixels';
import { dataPortOptions } from '../controllers/DataPortOptions';
import { approveSenderMode } from '../controllers/senderMode';
import { cableChoices } from '../diagram/cableChoices';
import { connectionAction, editorGraph, pixelClockCheck, receiverCableWarning } from '../diagram/editorGraph';
import { reconnectCable, validateCableReconnect } from '../diagram/reconnectCable';

const libraries = createSeedLibraries();
const spi = libraries.leds.find(led => led.protocol === 'spi')!.id;
const single = libraries.leds.find(led => led.protocol === 'single_wire')!.id;
const { t8, t16x, mk2 } = pixLiteSenders;
const { r1f, r2f, r4d, isolated } = pixLiteReceivers;
const direct = libraries.controllers.filter(product => product.name.startsWith('Advatek PixLite') && !product.longRange);

function fixture(controllerLibraryId: string, expandedMode: boolean, receiverProductId?: string, senderPort = 3) {
  const controller: ProjectController = {
    ...testProject().controllers[0], id: 'sender', label: 'Porch', controllerLibraryId, expandedMode,
    receivers: receiverProductId ? [{ id: 'board', label: 'Garage', receiverProductId, senderPort }] : undefined,
  };
  const strip = testRun({ id: 'strip', name: 'Trim', ledProductId: spi, dataDisconnected: true });
  return testProject({ controllers: [controller], runs: [strip] });
}

function diagram(project: Project) {
  const props = { project, libraries, unitSystem: 'metric' as const, plan: calculateProjectPlan(project, libraries) };
  return { ...props, ...editorGraph(props) };
}

function storeFor(project: Project) {
  return createAppStore(memoryRepository({ projects: [project], libraries }));
}

// Expected usable outputs per jack, in receiver order. R1F-S on the T8-S has two
// data lines in Normal Mode, but neither can supply a clock.
const receivers = [r1f, r2f, r4d, pixLiteReceivers.mk2, isolated];
const senders = [
  { sender: t8, jack: 8, normal: [2, 2, 0, 0, 0], expanded: [0, 4, 4, 0, 0], clocks: [0, 2, 0, 0, 0] },
  { sender: t16x, jack: 16, normal: [1, 0, 0, 0, 0], expanded: [2, 2, 0, 0, 0], clocks: [1, 0, 0, 0, 0] },
  { sender: mk2, jack: 8, normal: [0, 0, 0, 2, 2], expanded: [0, 0, 0, 4, 4], clocks: [0, 0, 0, 2, 2] },
];
const matrix = [false, true].flatMap(expandedMode => [
  ...senders.flatMap(({ sender, jack, normal, expanded, clocks }) => receivers.map((receiver, i) => ({
    model: sender.id, receiver: receiver.id, jack, expandedMode, count: (expandedMode ? expanded : normal)[i], clocks: clocks[i],
  }))),
  ...direct.map(product => ({
    model: product.id, receiver: undefined, jack: 1, expandedMode, count: product.ports * (expandedMode ? 2 : 1), clocks: product.ports,
  })),
]);

describe('PixLite clock compatibility', () => {
  it.each(matrix)('$model, $receiver, expanded=$expandedMode', ({ model, receiver, jack, expandedMode, count, clocks }) => {
    const project = fixture(model, expandedMode, receiver, jack);
    const [controller] = project.controllers;
    const graph = diagram(project);
    const source = graph.nodes.find(node => node.id === (receiver ? 'receiver:board' : 'controller:sender'))!;
    const strip = graph.nodes.find(node => node.id === 'run:strip')!;
    const outputs = controllerOutputs(controller, libraries);
    expect(outputs).toHaveLength(count);
    expect(source.data.outputCount).toBe(count);
    if (!count) {
      expect(graph.plan.validationIssues.some(issue => issue.code === 'receiver-incompatible')).toBe(true);
      const connect = connectionAction(project, graph.nodes, {
        source: 'controller:sender', sourceHandle: `rj45:${jack}`, target: source.id, targetHandle: 'rj45',
      });
      if (model === t8.id && expandedMode && receiver === r1f.id) {
        expect(connect!(storeFor(project).getState())).toBe(false);
      } else {
        expect(connect).toBeUndefined();
        expect(receiverCableWarning(graph, graph.nodes, source.id, 'controller:sender')?.message).toMatch(/requires Expanded Mode|not compatible/);
      }
      return;
    }

    const ports = dataPortOptions([controller], libraries, true);
    const senderSockets = { node: source, outputs: outputs.map(output => `data:${output.output}`), inputs: [] };
    const choices = cableChoices(project, graph.nodes, graph.edges, graph.plan.powerPlan.mains.feeds,
      { node: strip, outputs: [], inputs: ['data'] }, senderSockets);
    expect(choices.map(c => c.sourceHandle)).toEqual(senderSockets.outputs.slice(0, clocks));
    for (const [index, output] of outputs.entries()) {
      const expected = index >= clocks ? 'blocked' : expandedMode ? 'switch' : undefined;
      const patch = { controllerInstanceId: controller.id, controllerPort: output.port };
      const issue = clockChecksForEdit(project, libraries, project.runs, patch)[0]?.issue;
      expect(issue?.kind).toBe(expected);
      expect(ports[index].clock).toBe(expected);
      expect(pixelClockCheck(source.data, output.output, strip.data)?.issue).toEqual(issue);
      expect(clockChecksForEdit(project, libraries, project.runs, { ...patch, ledProductId: single })).toEqual([]);
    }

    // The planner must still reject an unconfirmed pin even when the UI can repair it.
    const pinned = { ...project.runs[0], dataDisconnected: undefined, controllerInstanceId: controller.id, controllerPort: outputs[0].port };
    const assigned = (ledProductId: string) => calculateProjectPlan({ ...project, runs: [{ ...pinned, ledProductId }] }, libraries).dataPlan.assignments[0].assigned;
    expect(assigned(spi)).toBe(!expandedMode && clocks > 0);
    expect(assigned(single)).toBe(true);
    if (!clocks) return;

    const store = storeFor(project);
    const before = store.getState().projects[0];
    const connect = connectionAction(project, graph.nodes, choices[clocks - 1])!;
    const decline = vi.fn(() => false);
    if (expandedMode) {
      expect(connect(store.getState(), decline)).toBe(false);
      expect(decline).toHaveBeenCalledOnce();
      expect(store.getState().projects[0]).toBe(before);
      expect(store.getState().canUndo).toBe(false);
      connect(store.getState(), () => true);
    } else {
      connect(store.getState(), decline);
      expect(decline).not.toHaveBeenCalled();
    }
    const after = store.getState().projects[0];
    expect(after.controllers[0].expandedMode).toBeFalsy();
    expect(after.controllers[0].receivers).toEqual(controller.receivers);
    expect(after.runs[0].controllerPort).toBe(jack * clocks);
    expect(diagram(after).edges.some(edge => edge.source === source.id && edge.sourceHandle === `data:${clocks}` && edge.target === strip.id)).toBe(true);
    expect(store.getState().undo()).toBe(true);
    expect(store.getState().projects[0]).toEqual(before);
    expect(store.getState().canUndo).toBe(false);
  });

  it('warns about lost outputs, follows the chosen receiver on edits and protects the new clocked cable', () => {
    const project = fixture(t8.id, true, r2f.id);
    const first = { ...project.runs[0], controllerInstanceId: 'sender', controllerPort: 10, ledProductId: single, dataDisconnected: undefined };
    project.runs = [first, { ...first, id: 'other', name: 'Tree', controllerPort: 11 }];
    const patch = { ledProductId: spi };
    const checks = clockChecksForEdit(project, libraries, [first], patch);
    expect(checks[0].issue).toMatchObject({ kind: 'switch', normalPort: 6 });
    expect(lostClockSwitchConnections(project, libraries, checks)).toEqual(['Tree']);
    const store = storeFor(project);
    applyClockEdit(store.getState(), project.id, checks, patch, updates => store.getState().updateRun(project.id, first.id, updates));
    const after = store.getState().projects[0];
    expect(after.runs[0]).toMatchObject({ controllerPort: 6, ledProductId: spi });
    expect(after.runs[1].dataDisconnected).toBe(true);
    const controller = after.controllers[0];
    const alert = vi.fn();
    vi.stubGlobal('window', { alert });
    try {
      expect(approveSenderMode({ project: after, controller, libraries, expanded: true })).toBe(false);
      expect(alert).toHaveBeenCalledWith(expect.stringMatching(/Expanded Mode.*clocked LEDs[\s\S]*Trim/));
    } finally {
      vi.unstubAllGlobals();
    }
    const replacement = { ...controller.receivers![0], receiverProductId: r1f.id };
    expect(receiverClockCheck(after, libraries, controller, replacement, controller)?.issue.kind).toBe('blocked');
    expect(store.getState().undo()).toBe(true);
    expect(store.getState().projects[0]).toEqual(project);
  });

  it('asks before a manual switch removes a socket, not when it just renumbers one', () => {
    const project = fixture(t8.id, true, r2f.id);
    const controller = project.controllers[0];
    const request = { project, controller, libraries, expanded: false };
    project.runs = [testRun({ name: 'Porch trim', ledProductId: single, controllerInstanceId: controller.id, controllerPort: 10 })];
    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    vi.stubGlobal('window', { confirm });
    try {
      expect(approveSenderMode(request)).toBe(true);
      expect(confirm).not.toHaveBeenCalled();
      project.runs.push({ ...project.runs[0], id: 'tree', name: 'Tree', controllerPort: 11 });
      expect(approveSenderMode(request)).toBe(false);
      expect(confirm.mock.calls[0][0]).toMatch(/Normal Mode[\s\S]*Tree/);
      expect(confirm.mock.calls[0][0]).not.toContain('Porch trim');
      expect(approveSenderMode(request)).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('repairs a saved SPI strip on a disappearing port when only the port selector changes', () => {
    const project = fixture(t8.id, true, r2f.id);
    Object.assign(project.runs[0], { dataDisconnected: undefined, controllerInstanceId: 'sender', controllerPort: 12 });
    const patch = { controllerPort: 10 };
    const checks = clockChecksForEdit(project, libraries, project.runs, patch);
    const store = storeFor(project);
    applyClockEdit(store.getState(), project.id, checks, patch, updates => store.getState().updateRun(project.id, 'strip', updates));
    const after = store.getState().projects[0];
    expect(after.runs[0]).toMatchObject({ controllerInstanceId: 'sender', controllerPort: 6 });
    expect(diagram(after).plan.dataPlan.cables).toMatchObject([{ sourceId: 'board', output: 2, runId: 'strip' }]);
  });

  it('distinguishes a bulk reassignment from an unrelated strip losing a data output', () => {
    const project = fixture(t8.id, true, r2f.id);
    const other = testRun({ id: 'other', name: 'Tree', ledProductId: single, controllerInstanceId: 'sender', controllerPort: 11 });
    project.runs.push(other, { ...other, id: 'roof', name: 'Roof', controllerPort: 12 });
    const selected = project.runs.slice(0, 2);
    const patch = { controllerInstanceId: 'sender', controllerPort: 9 };
    const checks = clockChecksForEdit(project, libraries, selected, patch);
    expect(lostClockSwitchConnections(project, libraries, checks, selected)).toEqual(['Roof']);
    const store = storeFor(project);
    applyClockEdit(store.getState(), project.id, checks, patch, updates =>
      store.getState().bulkUpdateRuns(project.id, selected.map(run => run.id), updates));
    const after = store.getState().projects[0];
    expect(after.runs.map(run => run.controllerPort)).toEqual([5, 5, undefined]);
    expect(after.runs[2].dataDisconnected).toBe(true);
    expect(store.getState().undo()).toBe(true);
    expect(store.getState().projects[0]).toEqual(project);
  });

  it('does not let a single-wire strip supply a clock, including when changing either end of a chain', () => {
    const project = fixture(t8.id, false, r2f.id);
    const [strip] = project.runs;
    const source = testRun({ id: 'source', name: 'Feed', ledProductId: single, controllerInstanceId: 'sender', controllerPort: 5 });
    project.runs.push(source);
    expect(clockChecksForEdit(project, libraries, [strip], { dataFromRunId: source.id })[0].issue.kind).toBe('blocked');
    const graph = diagram(project);
    expect(connectionAction(project, graph.nodes, {
      source: 'run:source', sourceHandle: 'data:1', target: 'run:strip', targetHandle: 'data',
    })).toBeUndefined();
    source.ledProductId = spi;
    Object.assign(strip, { dataFromRunId: source.id, dataDisconnected: undefined });
    expect(clockChecksForEdit(project, libraries, [source], { ledProductId: single })[0]).toMatchObject({
      runId: 'strip', issue: { kind: 'blocked', reason: expect.stringContaining('Feed') },
    });
    expect(clockChecksForEdit(project, libraries, project.runs, { ledProductId: single })).toEqual([]);
  });

  it('blocks a mixed bulk edit instead of switching one controller before discovering another needs an R4D-S', () => {
    const project = fixture(t8.id, true, r2f.id);
    const [sender] = project.controllers;
    sender.receivers!.push({ id: 'b', receiverProductId: r4d.id, label: 'Roof', senderPort: 1 });
    project.controllers.push({ ...sender, id: 'direct', label: 'Other', controllerLibraryId: direct[0].id, receivers: undefined });
    project.runs = ['direct', 'sender'].map((controllerInstanceId, i) => testRun({
      id: String(i), ledProductId: single, controllerInstanceId, controllerPort: i ? 9 : 1,
    }));
    const patch = { ledProductId: spi };
    const checks = clockChecksForEdit(project, libraries, project.runs, patch);
    expect(checks[0].issue.kind).toBe('switch');
    expect(checks[1].issue).toMatchObject({ kind: 'blocked', reason: expect.stringMatching(/RJ45 1: Roof \(R4D-S/) });
    const store = storeFor(project);
    const apply = vi.fn();
    applyClockEdit(store.getState(), project.id, checks, patch, apply);
    expect(apply).not.toHaveBeenCalled();
    expect(store.getState().canUndo).toBe(false);
  });

  it('uses a clock-capable auto port when available and never offers a mode switch on clockless hardware', () => {
    const project = fixture(t8.id, false, r1f.id);
    const [sender] = project.controllers;
    const select = () => clockChecksForEdit(project, libraries, project.runs, { controllerInstanceId: 'sender' });
    expect(select()[0].issue).toMatchObject({ kind: 'blocked', reason: expect.stringMatching(/R1F-S.*data-only.*R2F-S/) });
    sender.receivers!.push({ id: 'dual', label: 'Dual', receiverProductId: r2f.id, senderPort: 1 });
    expect(select()).toEqual([]);
    sender.receivers = undefined;
    sender.controllerLibraryId = 'ctrl-falcon-f48v5';
    expect(select()[0].issue).toMatchObject({ kind: 'blocked', reason: expect.stringContaining('data-only') });
    sender.controllerLibraryId = direct[0].id;
    sender.expandedMode = true;
    expect(select()[0].issue.kind).toBe('switch');
  });

  it('checks the attached SPI strip when moving its receiver to a new sender', () => {
    const project = fixture(t8.id, false, r2f.id);
    const [owner] = project.controllers;
    const target = { ...owner, id: 'second', label: 'Back', receivers: [], expandedMode: true };
    project.controllers.push(target);
    Object.assign(project.runs[0], { controllerInstanceId: owner.id, controllerPort: 6, dataDisconnected: undefined });
    const move = () => connectionAction(project, diagram(project).nodes, {
      source: 'controller:second', sourceHandle: 'rj45:4', target: 'receiver:board', targetHandle: 'rj45',
    })!;
    const store = storeFor(project);
    expect(move()(store.getState(), () => false)).toBe(false);
    expect(store.getState().canUndo).toBe(false);
    move()(store.getState(), request => 'issue' in request && request.issue.kind === 'switch');
    const after = store.getState().projects[0];
    expect(after.controllers[1].expandedMode).toBeUndefined();
    expect(after.runs[0]).toMatchObject({ controllerInstanceId: 'second', controllerPort: 8 });
    expect(calculateProjectPlan(after, libraries).dataPlan.assignments[0].assigned).toBe(true);

    target.controllerLibraryId = t16x.id;
    const other = storeFor(project);
    const review = vi.fn(() => true);
    expect(move()(other.getState(), review)).toBe(false);
    expect(review).toHaveBeenCalledWith(expect.objectContaining({ issue: expect.objectContaining({ kind: 'blocked' }) }));
    expect(other.getState().canUndo).toBe(false);
  });

  it.each(['source', 'target'])('moves the %s end of a data cable only after approval', end => {
    const project = fixture(t8.id, true, r2f.id);
    project.controllers.push({ ...project.controllers[0], id: 'local', controllerLibraryId: direct[0].id, expandedMode: undefined, receivers: undefined });
    const moveSource = end === 'source';
    const wired = testRun({
      id: 'wired', ledProductId: moveSource ? spi : single, controllerInstanceId: moveSource ? 'local' : 'sender',
      controllerPort: moveSource ? 1 : 10, dataDirect: true,
    });
    project.runs.push(wired);
    const graph = diagram(project);
    const edge = graph.edges.find(item => item.data.kind === 'data' && item.target === 'run:wired')!;
    const target = moveSource ? edge.target : 'run:strip';
    const connection = { source: 'receiver:board', sourceHandle: 'data:2', target, targetHandle: 'data' };
    const move = { ...graph, edgeId: edge.id, connection };
    const before = structuredClone(project);
    expect(validateCableReconnect(move)).toBe(true);
    expect(reconnectCable(move, () => false)).toBeUndefined();
    expect(project).toEqual(before);
    const result = reconnectCable(move, request => 'issue' in request && request.issue.kind === 'switch')!;
    const after = { ...project, ...result.patch };
    expect(after.controllers[0].expandedMode).toBeUndefined();
    expect(diagram(after).edges.find(item => item.id === result.edgeId)).toMatchObject(connection);
    if (!moveSource) expect(after.runs[1].dataDisconnected).toBe(true);
  });
});
