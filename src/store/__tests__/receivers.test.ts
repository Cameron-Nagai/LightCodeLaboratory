import { describe, expect, it } from 'vitest';
import type { Libraries, Project } from '../../types/models';
import type { StorageRepository, UiPrefs } from '../../data/repository';
import { createSeedLibraries } from '../../data/seedLibraries';
import { calculateProjectPlan } from '../../engine';
import { validateProjectPlan } from '../../engine/validation';
import { createAppStore } from '../useAppStore';

const T8 = 'ctrl-advatek-pixlite-t8-s-mk3';
const T16X = 'ctrl-advatek-pixlite-t16x-s-mk3';
const R1F = 'rcvr-advatek-pixlite-r1f-s';
const R2F = 'rcvr-advatek-pixlite-r2f-s';
const R4D = 'rcvr-advatek-pixlite-r4d-s';

class MemoryRepository implements StorageRepository {
  projects: Project[] = [];
  libraries: Libraries = createSeedLibraries();
  prefs: UiPrefs = { theme: 'dark', unitSystem: 'imperial' };
  loadProjects(): Project[] { return structuredClone(this.projects); }
  saveProjects(projects: Project[]): void { this.projects = structuredClone(projects); }
  loadLibraries(): Libraries { return structuredClone(this.libraries); }
  saveLibraries(libraries: Libraries): void { this.libraries = structuredClone(libraries); }
  loadUiPrefs(): UiPrefs { return { ...this.prefs }; }
  saveUiPrefs(prefs: UiPrefs): void { this.prefs = { ...prefs }; }
}

function setup() {
  const repository = new MemoryRepository();
  const store = createAppStore(repository);
  const projectId = store.getState().createProject({ name: 'Long Range Test' });
  return { repository, store, projectId };
}

function controllerOf(store: ReturnType<typeof createAppStore>, projectId: string, controllerId: string) {
  return store.getState().projects.find((p) => p.id === projectId)?.controllers.find((c) => c.id === controllerId);
}

describe('long-range receivers in the store', () => {
  it('auto-creates exactly one compatible receiver when adding a long-range sender', () => {
    const { store, projectId } = setup();
    const controllerId = store.getState().addProjectController(projectId, { controllerLibraryId: T8 });
    const ctrl = controllerOf(store, projectId, controllerId);
    expect(ctrl?.receivers).toHaveLength(1);
    expect(ctrl?.receivers?.[0].receiverProductId).toBe(R2F);
    expect(ctrl?.receivers?.[0].senderPort).toBe(1);
  });

  it('does not create receivers for direct controllers', () => {
    const { store, projectId } = setup();
    const controllerId = store.getState().addProjectController(projectId);
    expect(controllerOf(store, projectId, controllerId)?.receivers).toBeUndefined();
  });

  it('switches to a hybrid and reloads with no receiver, then adds one when switched to a receiver-only model', () => {
    const { repository, store, projectId } = setup();
    const controllerId = store.getState().addProjectController(projectId);
    store.getState().updateProjectController(projectId, controllerId, { controllerLibraryId: 'ctrl-falcon-f16v5' });
    expect(controllerOf(store, projectId, controllerId)?.receivers ?? []).toHaveLength(0);
    const reloaded = createAppStore(repository);
    expect(controllerOf(reloaded, projectId, controllerId)?.receivers ?? []).toHaveLength(0);
    reloaded.getState().updateProjectController(projectId, controllerId, { controllerLibraryId: T8 });
    expect(controllerOf(reloaded, projectId, controllerId)?.receivers).toMatchObject([{ receiverProductId: R2F, senderPort: 1 }]);
  });

  it('keeps a receiver manually added to a hybrid across reload', () => {
    const { repository, store, projectId } = setup();
    const controllerId = store.getState().addProjectController(projectId, { controllerLibraryId: 'ctrl-falcon-f16v5' });
    const receiverId = store.getState().addReceiver(projectId, controllerId);
    expect(receiverId).toBeDefined();
    const reloaded = createAppStore(repository);
    expect(controllerOf(reloaded, projectId, controllerId)?.receivers).toMatchObject([{ id: receiverId, receiverProductId: 'rcvr-falcon-srx1-v5', senderPort: 1 }]);
  });

  it('deleting the last receiver leaves an explicit empty array that survives reload with a warning', () => {
    const { repository, store, projectId } = setup();
    const controllerId = store.getState().addProjectController(projectId, { controllerLibraryId: T8 });
    const receiverId = controllerOf(store, projectId, controllerId)!.receivers![0].id;
    store.getState().deleteProjectReceiver(projectId, controllerId, receiverId);
    expect(controllerOf(store, projectId, controllerId)?.receivers).toEqual([]);

    // reload from persistence: the empty array must not be regenerated
    const reloaded = createAppStore(repository);
    const persisted = reloaded.getState().projects.find((p) => p.id === projectId)
      ?.controllers.find((c) => c.id === controllerId);
    expect(persisted?.receivers).toEqual([]);

    const project = reloaded.getState().projects.find((p) => p.id === projectId)!;
    const plan = calculateProjectPlan(project, reloaded.getState().libraries);
    const issues = validateProjectPlan(project, reloaded.getState().libraries, plan);
    expect(issues.some((issue) => issue.code === 'sender-without-receiver')).toBe(true);
  });

  it('initializes legacy projects missing the receivers array on load', () => {
    const repository = new MemoryRepository();
    const seedStore = createAppStore(repository);
    const projectId = seedStore.getState().createProject({ name: 'Legacy' });
    const controllerId = seedStore.getState().addProjectController(projectId, { controllerLibraryId: T8 });
    // simulate a legacy project written before receivers existed
    repository.projects = repository.projects.map((project) => ({
      ...project,
      controllers: project.controllers.map((controller) => {
        const { receivers: _dropped, ...rest } = controller;
        return rest;
      }),
    }));
    const store = createAppStore(repository);
    const ctrl = store.getState().projects.find((p) => p.id === projectId)?.controllers.find((c) => c.id === controllerId);
    expect(ctrl?.receivers?.length).toBeGreaterThanOrEqual(1);
  });

  it('manual runs follow the same receiver local output when the board moves RJ45 ports', () => {
    const { store, projectId } = setup();
    const controllerId = store.getState().addProjectController(projectId, { controllerLibraryId: T8 });
    const ctrl = controllerOf(store, projectId, controllerId)!;
    const receiverId = ctrl.receivers![0].id;
    const runId = store.getState().addRun(projectId, { name: 'Manual', pixelCount: 100, inputMode: 'pixels' });
    // manual assignment on RJ45 1 local output 2 -> global port 2
    store.getState().updateRun(projectId, runId, { controllerInstanceId: controllerId, controllerPort: 2 });
    // move board to RJ45 3: output 2 becomes global port (3-1)*2+2 = 6
    store.getState().updateReceiver(projectId, controllerId, receiverId, { senderPort: 3 });
    const run = store.getState().projects[0].runs.find((r) => r.id === runId);
    expect(run?.controllerPort).toBe(6);
  });

  it('disconnecting a board drops manual runs with dataDisconnected instead of silent repatch', () => {
    const { store, projectId } = setup();
    const controllerId = store.getState().addProjectController(projectId, { controllerLibraryId: T8 });
    const receiverId = controllerOf(store, projectId, controllerId)!.receivers![0].id;
    const runId = store.getState().addRun(projectId, { name: 'Manual', pixelCount: 100, inputMode: 'pixels' });
    store.getState().updateRun(projectId, runId, { controllerInstanceId: controllerId, controllerPort: 1 });
    store.getState().updateReceiver(projectId, controllerId, receiverId, { senderPort: undefined });
    const run = store.getState().projects[0].runs.find((r) => r.id === runId);
    expect(run?.controllerPort).toBeUndefined();
    expect(run?.controllerInstanceId).toBeUndefined();
    expect(run?.dataDisconnected).toBe(true);
  });

  it('atomic mode switch to T16X expanded R2F-S and back preserves output 1 and disconnects manual output 2', () => {
    const { store, projectId } = setup();
    const controllerId = store.getState().addProjectController(projectId, { controllerLibraryId: T16X });
    const ctrl = controllerOf(store, projectId, controllerId)!;
    // normal mode first compatible receiver is the R1F-S
    expect(ctrl.receivers?.[0].receiverProductId).toBe(R1F);
    const board = ctrl.receivers![0];
    const run1 = store.getState().addRun(projectId, { name: 'Out1', pixelCount: 100, inputMode: 'pixels' });
    store.getState().updateRun(projectId, run1, { controllerInstanceId: controllerId, controllerPort: 1 });

    // atomic: enable expanded mode and set the board to the expanded-only R2F-S in one update
    store.getState().updateProjectController(projectId, controllerId, {
      expandedMode: true,
      receivers: [{ ...board, receiverProductId: R2F }],
    });
    const expanded = controllerOf(store, projectId, controllerId)!;
    expect(expanded.expandedMode).toBe(true);
    expect(expanded.receivers).toHaveLength(1);
    expect(expanded.receivers?.[0].receiverProductId).toBe(R2F);
    // output 1 maps to global port 1 in both modes: the run is preserved exactly
    const preserved = store.getState().projects[0].runs.find((r) => r.id === run1);
    expect(preserved?.controllerInstanceId).toBe(controllerId);
    expect(preserved?.controllerPort).toBe(1);
    expect(preserved?.dataDisconnected).toBeUndefined();

    // manual run on expanded-only output 2 (global port 2)
    const run2 = store.getState().addRun(projectId, { name: 'Out2', pixelCount: 100, inputMode: 'pixels' });
    store.getState().updateRun(projectId, run2, { controllerInstanceId: controllerId, controllerPort: 2 });
    expect(store.getState().projects[0].runs.find((r) => r.id === run2)?.controllerPort).toBe(2);

    // switching back to normal mode swaps the board to R1F-S; output 2 no longer exists
    store.getState().updateProjectController(projectId, controllerId, { expandedMode: undefined });
    const normal = controllerOf(store, projectId, controllerId)!;
    expect(normal.expandedMode).toBeUndefined();
    expect(normal.receivers?.[0].receiverProductId).toBe(R1F);
    const out1 = store.getState().projects[0].runs.find((r) => r.id === run1);
    expect(out1?.controllerPort).toBe(1);
    expect(out1?.dataDisconnected).toBeUndefined();
    const out2 = store.getState().projects[0].runs.find((r) => r.id === run2);
    expect(out2?.controllerInstanceId).toBeUndefined();
    expect(out2?.controllerPort).toBeUndefined();
    expect(out2?.dataDisconnected).toBe(true);
  });

  it('T8 expanded mode preserves compatible R2F-S boards but swaps incompatible R1F-S to R4D-S', () => {
    const { store, projectId } = setup();
    const controllerId = store.getState().addProjectController(projectId, { controllerLibraryId: T8 });
    // Default R2F-S board is compatible in expanded mode: preserved, not swapped.
    store.getState().updateProjectController(projectId, controllerId, { expandedMode: true });
    expect(controllerOf(store, projectId, controllerId)?.receivers?.[0].receiverProductId).toBe(R2F);
    // R1F-S is normal-mode-only on the T8: swapped to the first expanded-compatible model.
    store.getState().updateProjectController(projectId, controllerId, { expandedMode: undefined });
    const boardId = controllerOf(store, projectId, controllerId)!.receivers![0].id;
    store.getState().updateReceiver(projectId, controllerId, boardId, { receiverProductId: R1F });
    expect(controllerOf(store, projectId, controllerId)?.receivers?.[0].receiverProductId).toBe(R1F);
    store.getState().updateProjectController(projectId, controllerId, { expandedMode: true });
    expect(controllerOf(store, projectId, controllerId)?.receivers?.[0].receiverProductId).toBe(R4D);
  });

  it('unchecking expanded mode with undefined swaps incompatible R4D-S boards back to R2F-S', () => {
    const { store, projectId } = setup();
    const controllerId = store.getState().addProjectController(projectId, { controllerLibraryId: T8 });
    store.getState().updateProjectController(projectId, controllerId, { expandedMode: true });
    const boardId = controllerOf(store, projectId, controllerId)!.receivers![0].id;
    store.getState().updateReceiver(projectId, controllerId, boardId, { receiverProductId: R4D });
    expect(controllerOf(store, projectId, controllerId)?.receivers?.[0].receiverProductId).toBe(R4D);
    store.getState().updateProjectController(projectId, controllerId, { expandedMode: undefined });
    expect(controllerOf(store, projectId, controllerId)?.receivers?.[0].receiverProductId).toBe(R2F);
  });

  it('auto-generated labels are model-neutral and never duplicate after delete and re-add', () => {
    const { store, projectId } = setup();
    const controllerId = store.getState().addProjectController(projectId, { controllerLibraryId: T8 });
    const first = controllerOf(store, projectId, controllerId)!.receivers![0];
    expect(first.label).toBe('Receiver 1');
    store.getState().deleteProjectReceiver(projectId, controllerId, first.id);
    const addedId = store.getState().addReceiver(projectId, controllerId);
    const labels = controllerOf(store, projectId, controllerId)!.receivers!.map((board) => board.label);
    expect(labels).toEqual(['Receiver 1']);
    store.getState().addReceiver(projectId, controllerId);
    const labelsAfter = controllerOf(store, projectId, controllerId)!.receivers!.map((board) => board.label);
    expect(new Set(labelsAfter).size).toBe(labelsAfter.length);
    expect(labelsAfter).toEqual(['Receiver 1', 'Receiver 2']);
    expect(addedId).toBeTruthy();
  });

  it('switching to another sender model swaps incompatible boards to the first compatible model', () => {
    const { store, projectId } = setup();
    const controllerId = store.getState().addProjectController(projectId, { controllerLibraryId: T8 });
    store.getState().updateProjectController(projectId, controllerId, { controllerLibraryId: 'ctrl-sheet-advatek-pixlite-16-long-range-mk2' });
    const board = controllerOf(store, projectId, controllerId)?.receivers?.[0];
    expect(board?.receiverProductId).toBe('rcvr-advatek-pixlite-mk2-long-range-receiver');
  });

  it('switching models disconnects boards left outside the new RJ45 range', () => {
    const { store, projectId } = setup();
    // T16X has 16 RJ45; fill a high port then switch to T8 (8 RJ45)
    const controllerId = store.getState().addProjectController(projectId, { controllerLibraryId: 'ctrl-advatek-pixlite-t16x-s-mk3' });
    const board = controllerOf(store, projectId, controllerId)!.receivers![0];
    store.getState().updateReceiver(projectId, controllerId, board.id, { senderPort: 12 });
    store.getState().updateProjectController(projectId, controllerId, { controllerLibraryId: T8 });
    expect(controllerOf(store, projectId, controllerId)?.receivers?.[0].senderPort).toBeUndefined();
  });

  it('does not retain two chained receivers on one PixLite jack after changing sender models', () => {
    const { store, projectId } = setup();
    const controllerId = store.getState().addProjectController(projectId, { controllerLibraryId: 'ctrl-falcon-f16v5' });
    const first = store.getState().addReceiver(projectId, controllerId);
    const second = store.getState().addReceiver(projectId, controllerId);
    store.getState().updateProjectController(projectId, controllerId, { controllerLibraryId: T8 });
    const boards = controllerOf(store, projectId, controllerId)!.receivers!;
    expect(boards.map(board => [board.id, board.receiverProductId, board.senderPort])).toEqual([
      [first, R2F, 1], [second, R2F, undefined],
    ]);
  });

  it('does not silently replace a newly requested wrong-mode model during a mode change', () => {
    const { store, projectId } = setup();
    const controllerId = store.getState().addProjectController(projectId, { controllerLibraryId: T8 });
    const before = controllerOf(store, projectId, controllerId)!;
    store.getState().updateProjectController(projectId, controllerId, {
      expandedMode: true, receivers: [{ ...before.receivers![0], receiverProductId: R1F }],
    });
    expect(controllerOf(store, projectId, controllerId)).toEqual(before);
  });

  it('rejects explicit moves onto occupied or nonexistent jacks without choosing a different jack', () => {
    const { store, projectId } = setup();
    const source = store.getState().addProjectController(projectId, { controllerLibraryId: T8 });
    const target = store.getState().addProjectController(projectId, { controllerLibraryId: T8, expandedMode: true });
    const before = store.getState().projects[0].controllers;
    const board = before[0].receivers![0];
    for (const senderPort of [1, 9]) {
      store.getState().updateReceiver(projectId, source, board.id, { senderPort }, target);
      expect(store.getState().projects[0].controllers).toEqual(before);
      const receivers = [...before[1].receivers!, { ...board, id: 'extra', senderPort }];
      store.getState().updateProjectController(projectId, target, { receivers });
      expect(store.getState().projects[0].controllers).toEqual(before);
    }
  });

  it('cross-sender moves are rejected when the target sender is full', () => {
    const { store, projectId } = setup();
    const sourceId = store.getState().addProjectController(projectId, { controllerLibraryId: T8 });
    const targetId = store.getState().addProjectController(projectId, { controllerLibraryId: T8 });
    for (let i = 0; i < 7; i += 1) store.getState().addReceiver(projectId, targetId);
    expect(controllerOf(store, projectId, targetId)?.receivers).toHaveLength(8);
    const board = controllerOf(store, projectId, sourceId)!.receivers![0];
    store.getState().updateReceiver(projectId, sourceId, board.id, {}, targetId);
    // rejected: board stays on the source sender
    expect(controllerOf(store, projectId, sourceId)?.receivers).toHaveLength(1);
    expect(controllerOf(store, projectId, targetId)?.receivers?.some((candidate) => candidate.id === board.id)).toBeFalsy();
  });

  it('cross-sender dropdown moves pick the first free RJ45 on the new sender', () => {
    const { store, projectId } = setup();
    const sourceId = store.getState().addProjectController(projectId, { controllerLibraryId: T8 });
    const targetId = store.getState().addProjectController(projectId, { controllerLibraryId: T8 });
    const board = controllerOf(store, projectId, sourceId)!.receivers![0];
    // target already has a board on RJ45 1; the moved board should land on RJ45 2
    store.getState().updateReceiver(projectId, sourceId, board.id, {}, targetId);
    const targetBoards = controllerOf(store, projectId, targetId)!.receivers!;
    const moved = targetBoards.find((candidate) => candidate.id === board.id);
    expect(moved).toBeDefined();
    expect(moved?.senderPort).toBe(2);
    expect(controllerOf(store, projectId, sourceId)?.receivers).toHaveLength(0);
  });

  it('legacy Mk2 projects with high port assignments initialize in expanded mode', () => {
    const repository = new MemoryRepository();
    const seedStore = createAppStore(repository);
    const projectId = seedStore.getState().createProject({ name: 'Legacy Mk2' });
    const controllerId = seedStore.getState().addProjectController(projectId, { controllerLibraryId: 'ctrl-sheet-advatek-pixlite-16-long-range-mk2' });
    const runId = seedStore.getState().addRun(projectId, { name: 'High Port Run', pixelCount: 100, inputMode: 'pixels' });
    seedStore.getState().updateRun(projectId, runId, { controllerInstanceId: controllerId, controllerPort: 20 });
    // simulate a legacy project written before receivers existed
    repository.projects = repository.projects.map((project) => ({
      ...project,
      controllers: project.controllers.map((controller) => {
        const { receivers: _dropped, ...rest } = controller;
        return rest;
      }),
    }));
    const store = createAppStore(repository);
    const ctrl = store.getState().projects[0].controllers.find((candidate) => candidate.id === controllerId);
    expect(ctrl?.expandedMode).toBe(true);
    // expanded width 4 -> port 20 = RJ45 5 output 4; board coverage must exist for RJ45 5
    expect(ctrl?.receivers?.some((board) => board.senderPort === 5)).toBe(true);
  });

  it('addReceiver enforces capacity and first free RJ45 port', () => {
    const { store, projectId } = setup();
    const controllerId = store.getState().addProjectController(projectId, { controllerLibraryId: T8 });
    const secondId = store.getState().addReceiver(projectId, controllerId);
    expect(secondId).toBeTruthy();
    expect(controllerOf(store, projectId, controllerId)?.receivers).toHaveLength(2);
    expect(controllerOf(store, projectId, controllerId)?.receivers?.[1].senderPort).toBe(2);
    // fill to capacity 8
    for (let i = 0; i < 6; i += 1) store.getState().addReceiver(projectId, controllerId);
    expect(controllerOf(store, projectId, controllerId)?.receivers).toHaveLength(8);
    expect(store.getState().addReceiver(projectId, controllerId)).toBeUndefined();
    expect(controllerOf(store, projectId, controllerId)?.receivers).toHaveLength(8);
  });

  it.each([
    [T8, false, R4D],
    [T8, true, R1F],
    [T16X, false, R2F],
    [T16X, false, R4D],
    [T16X, true, R4D],
    [T8, false, 'rcvr-advatek-pixlite-mk2-long-range-receiver'],
    ['ctrl-sheet-advatek-pixlite-16-long-range-mk2', true, R2F],
  ] as const)('refuses unsupported additions and swaps on %s (expanded: %s, receiver: %s)', (controllerLibraryId, expandedMode, receiverProductId) => {
    const { store, projectId } = setup();
    const controllerId = store.getState().addProjectController(projectId, { controllerLibraryId, expandedMode });
    const before = controllerOf(store, projectId, controllerId)!;
    const board = before.receivers![0];
    expect(store.getState().addReceiver(projectId, controllerId, { receiverProductId })).toBeUndefined();
    expect(store.getState().addReceiver(projectId, controllerId, { receiverProductId, disconnected: true })).toBeUndefined();
    store.getState().updateReceiver(projectId, controllerId, board.id, { receiverProductId, senderPort: 2 });
    expect(controllerOf(store, projectId, controllerId)).toEqual(before);
    const receivers = [{ ...board, receiverProductId }];
    store.getState().updateProjectController(projectId, controllerId, { receivers });
    expect(controllerOf(store, projectId, controllerId)).toEqual(before);
    store.getState().updateProject(projectId, { controllers: [{ ...before, receivers }] });
    expect(controllerOf(store, projectId, controllerId)).toEqual(before);
  });

  it('allows a wrong-mode legacy board to be unplugged and repaired, but not reconnected while incompatible', () => {
    const { repository, store, projectId } = setup();
    const controllerId = store.getState().addProjectController(projectId, { controllerLibraryId: T16X });
    const saved = repository.projects[0].controllers[0].receivers![0];
    saved.receiverProductId = R2F;
    const restored = createAppStore(repository);
    const board = () => controllerOf(restored, projectId, controllerId)!.receivers![0];
    expect(board()).toEqual(saved);
    const edit = (senderPort?: number) => restored.getState().updateReceiver(projectId, controllerId, saved.id, { senderPort });
    edit();
    edit(2);
    expect(board().senderPort).toBeUndefined();
    restored.getState().updateProjectController(projectId, controllerId, { expandedMode: true });
    edit(2);
    expect(board()).toMatchObject({ receiverProductId: R2F, senderPort: 2 });
  });

  it('cannot move an R2F-S to a normal T16X-S until the target is switched to expanded', () => {
    const { store, projectId } = setup();
    const source = store.getState().addProjectController(projectId, { controllerLibraryId: T8 });
    const target = store.getState().addProjectController(projectId, { controllerLibraryId: T16X });
    const board = controllerOf(store, projectId, source)!.receivers![0];
    const move = () => store.getState().updateReceiver(projectId, source, board.id, { senderPort: 2 }, target);
    move();
    expect(controllerOf(store, projectId, source)?.receivers).toEqual([board]);
    store.getState().updateProjectController(projectId, target, { expandedMode: true });
    move();
    expect(controllerOf(store, projectId, target)?.receivers?.[1]).toMatchObject({ id: board.id, receiverProductId: R2F, senderPort: 2 });
  });

  it('addReceiver with an explicit compatible model picks the first free RJ45 port', () => {
    const { store, projectId } = setup();
    const controllerId = store.getState().addProjectController(projectId, { controllerLibraryId: T8 });
    const receiverId = store.getState().addReceiver(projectId, controllerId, { receiverProductId: R2F });
    const added = controllerOf(store, projectId, controllerId)?.receivers?.find((board) => board.id === receiverId);
    expect(added?.receiverProductId).toBe(R2F);
    expect(added?.senderPort).toBe(2);
  });

  it('addReceiver never silently substitutes a missing requested product', () => {
    const { store, projectId } = setup();
    const controllerId = store.getState().addProjectController(projectId, { controllerLibraryId: T8 });
    expect(store.getState().addReceiver(projectId, controllerId, { receiverProductId: 'rcvr-does-not-exist' })).toBeUndefined();
    expect(controllerOf(store, projectId, controllerId)?.receivers).toHaveLength(1);
  });

  it('addReceiver respects capacity even with an explicit model', () => {
    const { store, projectId } = setup();
    const controllerId = store.getState().addProjectController(projectId, { controllerLibraryId: T8 });
    for (let i = 0; i < 7; i += 1) store.getState().addReceiver(projectId, controllerId);
    expect(controllerOf(store, projectId, controllerId)?.receivers).toHaveLength(8);
    expect(store.getState().addReceiver(projectId, controllerId, { receiverProductId: R2F })).toBeUndefined();
  });

  it('deleting the sender removes its nested receiver boards', () => {
    const { store, projectId } = setup();
    const controllerId = store.getState().addProjectController(projectId, { controllerLibraryId: T8 });
    store.getState().deleteProjectController(projectId, controllerId);
    expect(store.getState().projects[0].controllers).toHaveLength(0);
  });

  it('idle boards still count in the BOM', () => {
    const { store, projectId } = setup();
    const controllerId = store.getState().addProjectController(projectId, { controllerLibraryId: T8 });
    store.getState().addReceiver(projectId, controllerId);
    // disconnect both boards: no valid outputs, but BOM still lists two receivers
    for (const board of controllerOf(store, projectId, controllerId)!.receivers!) {
      store.getState().updateReceiver(projectId, controllerId, board.id, { senderPort: undefined });
    }
    const project = store.getState().projects[0];
    const plan = calculateProjectPlan(project, store.getState().libraries);
    const receiverLines = plan.bom.lines.filter((line) => line.id.startsWith('receiver:'));
    const total = receiverLines.reduce((sum, line) => sum + line.quantity, 0);
    expect(total).toBe(2);
  });

  it('imported project JSON round-trips receivers', () => {
    const { store, projectId } = setup();
    store.getState().addProjectController(projectId, { controllerLibraryId: T8 });
    const exported = store.getState().exportProjectJson(projectId)!;
    expect(exported).toContain(R2F);
    const fresh = createAppStore(new MemoryRepository());
    const result = fresh.getState().importProjectJson(exported);
    expect(result.success).toBe(true);
    const imported = fresh.getState().projects[0];
    expect(imported?.controllers[0]?.receivers).toHaveLength(1);
    expect(imported?.controllers[0]?.receivers?.[0].receiverProductId).toBe(R2F);
  });
});

describe('convertControllerToReceiver', () => {
  const DIGQUAD = 'ctrl-quinled-dig-quad';

  it('converts a direct controller into a receiver board on the host sender', () => {
    const { store, projectId } = setup();
    store.getState().addProjectController(projectId, { controllerLibraryId: T8, expandedMode: true });
    const digQuadId = store.getState().addProjectController(projectId, { controllerLibraryId: DIGQUAD });

    const receiverId = store.getState().convertControllerToReceiver(projectId, digQuadId, R4D);
    expect(receiverId).toBeTruthy();

    const project = store.getState().projects.find((p) => p.id === projectId)!;
    expect(project.controllers.some((c) => c.id === digQuadId)).toBe(false);
    const host = project.controllers.find((c) => c.controllerLibraryId === T8)!;
    const board = (host.receivers ?? []).find((r) => r.id === receiverId)!;
    expect(board.receiverProductId).toBe(R4D);
    // auto-created first board sits on RJ45 port 1, so the converted board takes port 2
    expect(board.senderPort).toBe(2);
  });

  it('inherits the converted controller DC power feed on the receiver board', () => {
    const { store, projectId } = setup();
    store.getState().addProjectController(projectId, { controllerLibraryId: T8 });
    const psuId = store.getState().addProjectPsu(projectId);
    const digQuadId = store.getState().addProjectController(projectId, { controllerLibraryId: DIGQUAD });
    store.getState().updateProjectController(projectId, digQuadId, { powerPsuInstanceId: psuId, psuOutput: 1 });

    const receiverId = store.getState().convertControllerToReceiver(projectId, digQuadId, R2F)!;
    const project = store.getState().projects.find((p) => p.id === projectId)!;
    const board = project.controllers.flatMap((c) => c.receivers ?? []).find((r) => r.id === receiverId)!;
    expect(board.powerPsuInstanceId).toBe(psuId);
    expect(board.psuOutput).toBe(1);
  });

  it('disconnects runs wired to the converted controller', () => {
    const { store, projectId } = setup();
    store.getState().addProjectController(projectId, { controllerLibraryId: T8 });
    const digQuadId = store.getState().addProjectController(projectId, { controllerLibraryId: DIGQUAD });
    const runId = store.getState().addRun(projectId);
    store.getState().updateRun(projectId, runId, { controllerInstanceId: digQuadId, controllerPort: 1 });

    store.getState().convertControllerToReceiver(projectId, digQuadId, R2F);
    const run = store.getState().projects.find((p) => p.id === projectId)!.runs.find((r) => r.id === runId)!;
    expect(run.controllerInstanceId).toBeUndefined();
    expect(run.controllerPort).toBeUndefined();
  });

  it('removes nested boards when converting a sender and disconnects receiver-fed runs', () => {
    const { store, projectId } = setup();
    const t16Id = store.getState().addProjectController(projectId, { controllerLibraryId: T16X });
    const t8Id = store.getState().addProjectController(projectId, { controllerLibraryId: T8 });
    const nestedId = controllerOf(store, projectId, t8Id)!.receivers![0].id;
    const runId = store.getState().addRun(projectId);
    store.getState().updateRun(projectId, runId, { powerReceiverId: nestedId, receiverPowerOutput: 1 });

    const receiverId = store.getState().convertControllerToReceiver(projectId, t8Id, R1F);
    expect(receiverId).toBeTruthy();
    const project = store.getState().projects.find((p) => p.id === projectId)!;
    expect(project.controllers.some((c) => c.id === t8Id)).toBe(false);
    // the converted board lands on the remaining T16X host; nested boards are gone
    const host = project.controllers.find((c) => c.id === t16Id)!;
    expect((host.receivers ?? []).some((r) => r.id === receiverId)).toBe(true);
    expect(project.controllers.flatMap((c) => c.receivers ?? []).some((r) => r.id === nestedId)).toBe(false);
    const run = project.runs.find((r) => r.id === runId)!;
    expect(run.powerReceiverId).toBeUndefined();
    expect(run.powerDisconnected).toBe(true);
  });

  it('refuses conversion when the project has no long-range sender', () => {
    const { store, projectId } = setup();
    const digQuadId = store.getState().addProjectController(projectId, { controllerLibraryId: DIGQUAD });
    const before = JSON.stringify(store.getState().projects.find((p) => p.id === projectId));
    expect(store.getState().convertControllerToReceiver(projectId, digQuadId, R2F)).toBeUndefined();
    expect(JSON.stringify(store.getState().projects.find((p) => p.id === projectId))).toBe(before);
  });

  it('refuses conversion when the only sender is the controller being converted', () => {
    const { store, projectId } = setup();
    const t8Id = store.getState().addProjectController(projectId, { controllerLibraryId: T8 });
    expect(store.getState().convertControllerToReceiver(projectId, t8Id, R2F)).toBeUndefined();
    expect(controllerOf(store, projectId, t8Id)).toBeTruthy();
  });

  it('prefers a host that supports the receiver model', () => {
    const { store, projectId } = setup();
    // T16X added first, but it never supports the R4D-S — the board must land on the T8
    store.getState().addProjectController(projectId, { controllerLibraryId: T16X });
    const t8 = store.getState().addProjectController(projectId, { controllerLibraryId: T8 });
    const digQuadId = store.getState().addProjectController(projectId, { controllerLibraryId: DIGQUAD });

    const before = store.getState().projects[0];
    expect(store.getState().convertControllerToReceiver(projectId, digQuadId, R4D)).toBeUndefined();
    expect(store.getState().projects[0]).toEqual(before);
    store.getState().updateProjectController(projectId, t8, { expandedMode: true });
    const receiverId = store.getState().convertControllerToReceiver(projectId, digQuadId, R4D)!;
    const project = store.getState().projects.find((p) => p.id === projectId)!;
    const host = project.controllers.find((c) => (c.receivers ?? []).some((r) => r.id === receiverId))!;
    expect(host.controllerLibraryId).toBe(T8);
  });

  it('refuses conversion when every host sender is at board capacity', () => {
    const { store, projectId } = setup();
    const t8Id = store.getState().addProjectController(projectId, { controllerLibraryId: T8 });
    for (let index = 0; index < 7; index += 1) store.getState().addReceiver(projectId, t8Id);
    expect(controllerOf(store, projectId, t8Id)!.receivers).toHaveLength(8);
    const digQuadId = store.getState().addProjectController(projectId, { controllerLibraryId: DIGQUAD });

    expect(store.getState().convertControllerToReceiver(projectId, digQuadId, R2F)).toBeUndefined();
    expect(controllerOf(store, projectId, digQuadId)).toBeTruthy();
  });
});
