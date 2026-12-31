import { describe, expect, it } from 'vitest';
import { memoryRepository } from '../../data/repository';
import { createSeedLibraries } from '../../data/seedLibraries';
import { calculateProjectPlan } from '../../engine';
import { testProject, testRun } from '../../engine/__tests__/helpers';
import { pixLiteReceivers, pixLiteSenders } from '../../engine/pixLite';
import { createAppStore } from '../../store/useAppStore';
import type { Project, ProjectController, ProjectReceiver } from '../../types/models';
import { applyClockHardware, clockChecksForEdit, clockHardwareRequest } from '../controllers/clockedPixels';
import { replaceReceivers, senderChoices, senderPatch } from '../controllers/senderChoices';
import { editorGraph } from '../diagram/editorGraph';
import { hardwareCablePatch } from '../diagram/reconnectCable';

const libraries = createSeedLibraries();
const { t8, t16x, mk2 } = pixLiteSenders;
const { r1f, r2f, r4d } = pixLiteReceivers;
const single = libraries.leds.find(led => led.protocol === 'single_wire')!.id;
const spi = libraries.leds.find(led => led.protocol === 'spi')!.id;

function board(id: string, model: { id: string }, senderPort?: number): ProjectReceiver {
  return { id, label: id, receiverProductId: model.id, senderPort };
}

function fixture(receivers: ProjectReceiver[], controllerLibraryId = t8.id, expandedMode = false) {
  const controller = {
    ...testProject().controllers[0], id: 'sender', label: 'Porch', controllerLibraryId, receivers, expandedMode,
  };
  return testProject({ controllers: [controller], runs: [] });
}

function strip(id: string, controllerPort: number, ledProductId = single) {
  return testRun({ id, name: id, controllerInstanceId: 'sender', controllerPort, ledProductId, inputMode: 'pixels', pixelCount: 10 });
}

function diagram(project: Project) {
  return { project, libraries, plan: calculateProjectPlan(project, libraries), unitSystem: 'metric' as const };
}

function commit(project: Project, choice: ProjectController) {
  const store = createAppStore(memoryRepository({ projects: [project], libraries }));
  const before = store.getState().projects[0];
  const { patch, lost } = senderPatch(before, libraries, choice);
  expect(store.getState().projects[0]).toBe(before);
  expect(store.getState().canUndo).toBe(false);
  store.getState().updateProject(before.id, patch);
  const after = store.getState().projects[0];
  const plan = calculateProjectPlan(after, libraries);
  expect(plan.validationIssues.some(issue => issue.code === 'receiver-incompatible')).toBe(false);
  expect(store.getState().undo()).toBe(true);
  expect(store.getState().projects[0]).toEqual(before);
  expect(store.getState().canUndo).toBe(false);
  return { after, plan, lost };
}

describe('compatible hardware for sender warnings', () => {
  it.each([
    { receiver: r1f, expanded: false },
    { receiver: r4d, expanded: true },
  ])('can switch to expanded=$expanded and connect the requested jack without selecting new hardware', ({ receiver, expanded }) => {
    const project = fixture([board('Roof', r2f, 1), board('Spare', receiver)], t8.id, !expanded);
    const [controller] = project.controllers;
    const request = { controller, receiver: controller.receivers![1], port: 5, expanded };
    const choices = senderChoices(project, libraries, request)!;
    expect(choices.modeSwitch).toBeDefined();
    const { after } = commit(project, choices.modeSwitch!);
    expect(after.controllers[0].controllerLibraryId).toBe(t8.id);
    expect(Boolean(after.controllers[0].expandedMode)).toBe(expanded);
    expect(after.controllers[0].receivers).toEqual([board('Roof', r2f, 1), board('Spare', receiver, 5)]);
    expect(controller.receivers![1].senderPort).toBeUndefined();
    expect(senderChoices(project, libraries, { ...request, port: 1 })?.modeSwitch).toBeUndefined();
  });

  it('distinguishes a mode-only switch from an edit that also changes the selected receiver model', () => {
    const project = fixture([board('Roof', r2f, 1)], t8.id, true);
    const controller = project.controllers[0];
    const choices = senderChoices(project, libraries, { controller, receiver: board('Roof', r1f, 1), expanded: false })!;
    expect(choices.controllers.length).toBeGreaterThan(0);
    expect(choices.modeSwitch).toBeUndefined();
  });

  it('offers a T16X-S for the T8-S/R1F-S warning and keeps the entire RJ45 layout, including a spare', () => {
    const receivers = [board('Main', r2f, 1), board('Roof', r1f, 2), board('Spare', r4d)];
    const project = fixture(receivers);
    project.runs = [{ ...strip('Window', 4), powerReceiverId: 'Roof', receiverPowerOutput: 1 }];
    const controller = project.controllers[0];
    const choices = senderChoices(project, libraries, { controller, expanded: true })!;
    expect(choices.controllers.map(item => item.controllerLibraryId)).toEqual([t16x.id]);
    expect(choices.replacements.map(item => item.board.label)).toEqual(['Roof']);
    expect(choices.replacements[0].models.map(model => model.id)).toEqual([r4d.id, r2f.id]);
    const { after, lost, plan } = commit(project, choices.controllers[0]);
    expect(after.controllers[0]).toEqual({ ...controller, controllerLibraryId: t16x.id, expandedMode: true });
    expect(after.runs).toEqual(project.runs);
    expect(lost).toEqual([]);
    expect(plan.dataPlan.cables).toMatchObject([{ sourceId: 'Roof', output: 2 }]);
  });

  it('requires an explicit, valid selection for every conflicting receiver and remaps surviving cables by socket', () => {
    const project = fixture([board('Porch', r1f, 1), board('Roof', r1f, 3), board('Yard', r2f, 5)]);
    project.runs = [strip('Window', 6), strip('Fence', 9)];
    const choices = senderChoices(project, libraries, { controller: project.controllers[0], expanded: true })!;
    expect(replaceReceivers(choices, { Roof: r4d.id })).toBeUndefined();
    expect(replaceReceivers(choices, { Porch: r1f.id, Roof: r4d.id })).toBeUndefined();
    const next = replaceReceivers(choices, { Porch: r4d.id, Roof: r2f.id, Yard: r4d.id })!;
    const { after, plan } = commit(project, next);
    expect(after.controllers[0].expandedMode).toBe(true);
    expect(after.controllers[0].receivers).toEqual([board('Porch', r4d, 1), board('Roof', r2f, 3), board('Yard', r2f, 5)]);
    expect(plan.dataPlan.cables).toMatchObject([{ sourceId: 'Roof', output: 2 }, { sourceId: 'Yard', output: 1 }]);
    expect(after.runs.map(run => run.controllerPort)).toEqual([10, 17]);
  });

  it('keeps a 48V R1F-S feed and updates the default product label without renaming custom controllers', () => {
    const project = fixture([board('Roof', r1f, 2)]);
    const [controller] = project.controllers;
    controller.label = libraries.controllers.find(item => item.id === t8.id)!.name;
    project.runs = [{ ...strip('Window', 3), voltageOverride: 48, powerReceiverId: 'Roof', receiverPowerOutput: 1 }];
    const choices = senderChoices(project, libraries, { controller, expanded: true })!;
    expect(choices.canReplace).toBe(false);
    const { after } = commit(project, choices.controllers[0]);
    expect(after.controllers[0].label).toBe(libraries.controllers.find(item => item.id === t16x.id)!.name);
    expect(after.runs[0]).toMatchObject({ powerReceiverId: 'Roof', receiverPowerOutput: 1 });
  });

  it('only offers a replacement controller if it can serve all jacks and the requested mode', () => {
    const project = fixture([board('Side', r2f, 8)], t16x.id, true);
    const controller = project.controllers[0];
    const choices = () => senderChoices(project, libraries, { controller, expanded: false })!;
    expect(choices().controllers.map(candidate => candidate.controllerLibraryId)).toEqual([t8.id]);
    controller.receivers!.push(board('High', r1f, 12));
    expect(choices().controllers).toEqual([]);
    expect(choices().canReplace).toBe(true);
    controller.receivers!.push(board('Duplicate', r1f, 12));
    expect(choices().canReplace).toBe(false);
    expect(choices().controllers).toEqual([]);
  });

  it('allows either compatible library model, but not a mismatched supply, protocol or undersized sender', () => {
    const project = fixture([board('Side', r1f, 5)]);
    const base = libraries.controllers.find(item => item.id === t16x.id)!;
    const custom = { ...base, id: 'other', name: 'Custom alternative', isCustom: true };
    const catalog = { ...libraries, controllers: [...libraries.controllers, custom,
      { ...custom, id: 'dc', acInput: undefined },
      { ...custom, id: 'wrong-protocol', protocolsSupported: [] },
      { ...custom, id: 'small', longRange: { ...custom.longRange!, maxReceivers: 4 } },
    ] };
    const choices = senderChoices(project, catalog, { controller: project.controllers[0], expanded: true })!;
    expect(choices.controllers.map(item => item.controllerLibraryId)).toEqual([t16x.id, custom.id]);
    for (const next of choices.controllers) {
      const store = createAppStore(memoryRepository({ projects: [project], libraries: catalog }));
      const before = store.getState().projects[0];
      store.getState().updateProject(project.id, senderPatch(before, catalog, next).patch);
      expect(store.getState().projects[0].controllers[0]).toMatchObject({
        ...project.controllers[0], expandedMode: true, controllerLibraryId: next.controllerLibraryId,
      });
      expect(store.getState().undo()).toBe(true);
      expect(store.getState().projects[0]).toEqual(before);
    }
  });

  it.each([3, 4])('respects the expanded %i-channel pixel budget on every candidate board', channels => {
    const project = fixture([board('Roof', r1f, 1)]);
    const led = libraries.leds.find(item => item.protocol === 'single_wire' && item.channelsPerPixel === channels)!;
    const request = { controller: project.controllers[0], expanded: true };
    project.runs = [{ ...strip('Long', 1, led.id), pixelCount: channels === 3 ? 510 : 384 }];
    expect(senderChoices(project, libraries, request)?.canReplace).toBe(true);
    project.runs[0].pixelCount += 1;
    const choices = senderChoices(project, libraries, request)!;
    expect(choices.controllers).toEqual([]);
    expect(choices.canReplace).toBe(false);
  });

  it('does not offer a way around a wired clocked strip or suggest missing catalog products', () => {
    const project = fixture([board('Side', r1f, 2), board('Front', r2f, 1)]);
    const request = { controller: project.controllers[0], expanded: true };
    project.runs = [strip('Clocked', 1, spi)];
    const blocked = senderChoices(project, libraries, request)!;
    expect(blocked.controllers).toEqual([]);
    expect(blocked.canReplace).toBe(false);
    project.runs = [];
    const limited = { ...libraries, controllers: libraries.controllers.filter(p => p.id !== t16x.id), receivers: libraries.receivers.filter(p => p.id !== r4d.id) };
    const choices = senderChoices(project, limited, request)!;
    expect(choices.controllers).toEqual([]);
    expect(choices.replacements[0].models.map(model => model.id)).toEqual([r2f.id]);
  });

  it('warns about expanded-only data and rejects replacements that would remove connected power or ground pins', () => {
    const project = fixture([board('Garage', r4d, 2)], t8.id, true);
    project.runs = [strip('D2', 6), strip('D4', 8)];
    const choices = () => senderChoices(project, libraries, { controller: project.controllers[0], expanded: false })!;
    expect(choices().controllers).toEqual([]);
    const { lost, after } = commit(project, replaceReceivers(choices(), { Garage: r2f.id })!);
    expect(lost).toEqual(['D4']);
    expect(after.runs[0].controllerPort).toBe(4);
    expect(after.runs[1].dataDisconnected).toBe(true);
    project.runs[0].pixelSignalGround = { receiverId: 'Garage', port: 2 };
    expect(choices().replacements[0].models.map(model => model.id)).toEqual([r2f.id]);
    Object.assign(project.runs[0], { powerReceiverId: 'Garage', receiverPowerOutput: 3 });
    expect(choices().canReplace).toBe(false);
  });

  it('keeps the requested cable on its selected jack while fixing another receiver', () => {
    const project = fixture([board('Roof', r4d, 1), board('New', r1f)], t8.id, true);
    const controller = project.controllers[0];
    const request = { controller, receiver: controller.receivers![1], port: 4, expanded: false };
    const choices = senderChoices(project, libraries, request)!;
    expect(choices.modeSwitch).toBeUndefined();
    const { after } = commit(project, replaceReceivers(choices, { Roof: r2f.id })!);
    expect(after.controllers[0].expandedMode).toBeUndefined();
    expect(after.controllers[0].receivers).toEqual([board('Roof', r2f, 1), board('New', r1f, 4)]);
    const occupied = senderChoices(project, libraries, { ...request, port: 1 })!;
    expect(occupied.controllers).toEqual([]);
    expect(occupied.canReplace).toBe(false);
  });

  it('keeps the cable length and receiver wiring on a cross-sender RJ45 move', () => {
    const remote = board('Roof', r4d, 2);
    const project = fixture([remote], t8.id, true);
    const target = { ...fixture([board('Porch', r2f, 1)], t16x.id, true).controllers[0], id: 'second' };
    project.controllers.push(target);
    project.runs = [strip('Trim', 6)];
    const previous = editorGraph(diagram(project)).edges.find(edge => edge.target === 'receiver:Roof' && edge.data.kind === 'rj45')!;
    project.cableLengthsMeters = { [previous.id]: 31 };
    const request = { controller: target, receiver: remote, port: 4, expanded: true };
    const next = senderChoices(project, libraries, request)!.controllers[0];
    const { patch } = senderPatch(project, libraries, next);
    const connection = { source: 'controller:second', sourceHandle: 'rj45:4', target: 'receiver:Roof', targetHandle: 'rj45' };
    const result = hardwareCablePatch(diagram(project), patch, connection, previous)!;
    const store = createAppStore(memoryRepository({ projects: [project], libraries }));
    store.getState().updateProject(project.id, result);
    const after = store.getState().projects[0];
    expect(after.controllers[0].receivers).toEqual([]);
    expect(after.controllers[1].controllerLibraryId).toBe(t8.id);
    expect(after.runs[0]).toMatchObject({ controllerInstanceId: 'second', controllerPort: 14 });
    const moved = editorGraph(diagram(after)).edges.find(edge => edge.target === 'receiver:Roof' && edge.data.kind === 'rj45')!;
    expect(moved).toMatchObject(connection);
    expect(after.cableLengthsMeters).toEqual({ [moved.id]: 31 });
    expect(store.getState().undo()).toBe(true);
    expect(store.getState().projects[0]).toEqual(project);
  });

  it('does not suggest unrelated PixLite senders for Mk2 receivers', () => {
    const project = fixture([board('Legacy', pixLiteReceivers.mk2, 1)], mk2.id);
    const choices = senderChoices(project, libraries, { controller: project.controllers[0], expanded: true })!;
    expect(choices.controllers.map(item => item.controllerLibraryId)).toEqual([mk2.id]);
    expect(choices.canReplace).toBe(false);
  });
});

describe('clocked LED hardware choices', () => {
  function forEdit(project: Project, controllerPort?: number) {
    const runs = [project.runs[0]];
    const updates = { controllerInstanceId: 'sender', controllerPort };
    const checks = clockChecksForEdit(project, libraries, runs, updates);
    const request = clockHardwareRequest(project, libraries, checks, runs, updates)!;
    return { request, updates, choices: senderChoices(project, libraries, request)! };
  }

  it.each([1, 2])('matches the receiver socket, not the old logical address, for R1F-S output %i', pin => {
    const project = fixture([board('Roof', r1f, 3)]);
    project.runs = [{ ...strip('Trim', 1, spi), controllerInstanceId: undefined, controllerPort: undefined, dataDisconnected: true }];
    const { request, choices, updates } = forEdit(project, 4 + pin);
    expect(choices.controllers.map(item => item.controllerLibraryId)).toEqual(pin === 1 ? [t16x.id] : []);
    expect(choices.replacements[0].models.map(model => model.id)).toEqual([r2f.id]);
    for (const next of [...choices.controllers, replaceReceivers(choices, { Roof: r2f.id })!]) {
      const store = createAppStore(memoryRepository({ projects: [project], libraries }));
      const { patch } = senderPatch(project, libraries, next);
      applyClockHardware(store.getState(), project.id, patch, request.clock, updates,
        change => store.getState().updateRun(project.id, 'Trim', change));
      const after = store.getState().projects[0];
      expect(after.runs[0].controllerPort).toBe(next.controllerLibraryId === t16x.id ? 3 : 4 + pin);
      expect(diagram(after).plan.dataPlan.cables).toMatchObject([{ sourceId: 'Roof', output: pin, runId: 'Trim' }]);
      expect(store.getState().undo()).toBe(true);
      expect(store.getState().projects[0]).toEqual(project);
      expect(store.getState().canUndo).toBe(false);
    }
  });

  it('excludes a sender that drops an existing cable, and keeps manual clockless-only jacks unavailable for SPI', () => {
    const project = fixture([board('Roof', r1f, 3)]);
    project.runs = [strip('Trim', 5, spi), strip('Side', 6)];
    const { choices } = forEdit(project, 5);
    expect(choices.controllers).toEqual([]);
    expect(choices.canReplace).toBe(true);
    const other = fixture([board('Garage', r4d, 1)], t8.id, true);
    other.runs = [strip('House', 3, spi)];
    const blocked = forEdit(other, 3).choices;
    expect(blocked.controllers).toEqual([]);
    expect(blocked.canReplace).toBe(false);
  });

  it('filters direct choices by capacity, clock, protocol and connected power and signal pins', () => {
    const project = fixture([], 'ctrl-advatek-pixlite-a4-s-mk3', true);
    project.controllers[0].receivers = undefined;
    project.runs = [strip('Trim', 5, spi)];
    const candidates = () => forEdit(project, 5).choices.controllers.map(item => item.controllerLibraryId);
    expect(candidates()).toEqual(['ctrl-advatek-pixlite-16-mkii', 'ctrl-advatek-pixlite-e16-s-mk3']);
    project.runs[0].powerControllerId = 'sender';
    project.runs[0].controllerPowerOutput = 3;
    expect(candidates()).toEqual(['ctrl-advatek-pixlite-16-mkii']);
    project.controllers[0].protocol = 'WLED';
    expect(candidates()).toEqual([]);
    project.controllers[0].protocol = 'Art-Net';
    project.runs[0].pixelCount = 1100;
    expect(candidates()).toEqual([]);
  });

  it('checks the whole bulk assignment even when only one selected strip requires a clock', () => {
    const project = fixture([board('Roof', r1f, 2)]);
    project.runs = [strip('Clocked', 1, spi), { ...strip('Long', 2), pixelCount: 1100 }];
    const updates = { controllerInstanceId: 'sender', controllerPort: 3 };
    const checks = clockChecksForEdit(project, libraries, project.runs, updates);
    const request = clockHardwareRequest(project, libraries, checks, project.runs, updates)!;
    const choices = senderChoices(project, libraries, request)!;
    expect(choices.controllers).toEqual([]);
    expect(choices.canReplace).toBe(false);
  });

  it('completes a rejected data drop on the selected hardware and never applies a stale socket', () => {
    const project = fixture([board('Remote', r1f, 3)]);
    project.runs = [{ ...strip('Trim', 1, spi), controllerInstanceId: undefined, controllerPort: undefined, dataDisconnected: true }];
    const input = diagram(project);
    const next = forEdit(project, 5).choices.controllers[0];
    const { patch } = senderPatch(project, libraries, next);
    const connection = { source: 'receiver:Remote', sourceHandle: 'data:1', target: 'run:Trim', targetHandle: 'data' };
    expect(hardwareCablePatch(input, patch, { ...connection, sourceHandle: 'data:2' })).toBeUndefined();
    const result = hardwareCablePatch(input, patch, connection)!;
    expect(result.controllers?.[0].controllerLibraryId).toBe(t16x.id);
    expect(editorGraph(diagram({ ...project, ...result })).edges).toContainEqual(expect.objectContaining(connection));
    expect(project.runs[0].dataDisconnected).toBe(true);
  });

  it('moves a data cable end rather than adding a second lead when changing controllers', () => {
    const project = fixture([board('Porch', r1f, 1)]);
    project.runs = [{ ...strip('Trim', 1, spi), dataDisconnected: true, controllerPort: undefined, controllerInstanceId: undefined }, strip('Original', 1)];
    const input = diagram(project);
    const previous = editorGraph(input).edges.find(edge => edge.data.kind === 'data')!;
    const { patch } = senderPatch(project, libraries, forEdit(project, 1).choices.controllers[0]);
    const connection = { source: 'receiver:Porch', sourceHandle: 'data:1', target: 'run:Trim', targetHandle: 'data' };
    const result = hardwareCablePatch(input, patch, connection, previous)!;
    expect(result.runs?.[1].dataDisconnected).toBe(true);
    const final = editorGraph(diagram({ ...project, ...result })).edges.filter(edge => edge.data.kind === 'data');
    expect(final).toMatchObject([connection]);
  });
});
