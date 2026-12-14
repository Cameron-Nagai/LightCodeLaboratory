import { describe, expect, it } from 'vitest';
import type { Libraries, Project } from '../../types/models';
import type { StorageRepository, UiPrefs } from '../../data/repository';
import { createSeedLibraries } from '../../data/seedLibraries';
import { createAppStore } from '../useAppStore';

const F16V5 = 'ctrl-falcon-f16v5';
const SRX2 = 'rcvr-falcon-srx2';
const SRX4 = 'rcvr-falcon-srx4';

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
  const store = createAppStore(new MemoryRepository());
  const projectId = store.getState().createProject({ name: 'Falcon Chain Test' });
  return { store, projectId };
}

function ctrl(store: ReturnType<typeof createAppStore>, projectId: string, controllerId: string) {
  return store.getState().projects.find((p) => p.id === projectId)?.controllers.find((c) => c.id === controllerId);
}

function addF16V5WithReceiver(store: ReturnType<typeof createAppStore>, projectId: string) {
  const controllerId = store.getState().addProjectController(projectId, { controllerLibraryId: F16V5 });
  store.getState().addReceiver(projectId, controllerId);
  return controllerId;
}

describe('Falcon chain receiver management in the store', () => {
  it.each([F16V5, 'ctrl-falcon-f16v4', 'ctrl-falcon-f48v4-ns', 'ctrl-falcon-f48v5'])('does not auto-create a receiver for hybrid %s', (controllerLibraryId) => {
    const { store, projectId } = setup();
    const controllerId = store.getState().addProjectController(projectId, { controllerLibraryId });
    expect(ctrl(store, projectId, controllerId)?.receivers ?? []).toHaveLength(0);
  });

  it('packs additional boards onto the first chain with free slots', () => {
    const { store, projectId } = setup();
    const controllerId = addF16V5WithReceiver(store, projectId);
    // Chain 1 already holds the manually added SRx1 (1 slot) — five more SRx1 boards fill it to 6.
    for (let i = 0; i < 5; i += 1) store.getState().addReceiver(projectId, controllerId);
    const boards = ctrl(store, projectId, controllerId)?.receivers ?? [];
    expect(boards).toHaveLength(6);
    expect(boards.every((board) => board.senderPort === 1)).toBe(true);
    // The seventh board must spill onto chain 2.
    store.getState().addReceiver(projectId, controllerId);
    const next = ctrl(store, projectId, controllerId)?.receivers ?? [];
    expect(next).toHaveLength(7);
    expect(next[6].senderPort).toBe(2);
  });

  it('accounts for multi-slot boards when choosing a chain', () => {
    const { store, projectId } = setup();
    const controllerId = addF16V5WithReceiver(store, projectId);
    const firstId = ctrl(store, projectId, controllerId)!.receivers![0].id;
    // Chain 1: manually added SRx1 board (1 slot). Upgrade it to an SRx4 (4 slots) — a new SRx4 (4 slots) no longer fits (4+4 > 6).
    store.getState().updateReceiver(projectId, controllerId, firstId, { receiverProductId: SRX4 });
    store.getState().addReceiver(projectId, controllerId, { receiverProductId: SRX4 });
    const boards = ctrl(store, projectId, controllerId)?.receivers ?? [];
    expect(boards[1].receiverProductId).toBe(SRX4);
    expect(boards[1].senderPort).toBe(2);
  });

  it('allows moving a board onto a chain that already has boards (unlike PixLite ports)', () => {
    const { store, projectId } = setup();
    const controllerId = addF16V5WithReceiver(store, projectId);
    store.getState().addReceiver(projectId, controllerId);
    const boards = ctrl(store, projectId, controllerId)!.receivers!;
    expect(boards[1].senderPort).toBe(1);
    // Move the second board to chain 2, then back to chain 1 — both legal.
    store.getState().updateReceiver(projectId, controllerId, boards[1].id, { senderPort: 2 });
    expect(ctrl(store, projectId, controllerId)!.receivers![1].senderPort).toBe(2);
    store.getState().updateReceiver(projectId, controllerId, boards[1].id, { senderPort: 1 });
    expect(ctrl(store, projectId, controllerId)!.receivers![1].senderPort).toBe(1);
  });

  it('refuses to move a board onto a chain without enough free slots', () => {
    const { store, projectId } = setup();
    const controllerId = addF16V5WithReceiver(store, projectId);
    const firstId = ctrl(store, projectId, controllerId)!.receivers![0].id;
    // Chain 1: SRx4 + SRx1 + SRx1 = 6 slots — full.
    store.getState().updateReceiver(projectId, controllerId, firstId, { receiverProductId: SRX4 });
    store.getState().addReceiver(projectId, controllerId);
    store.getState().addReceiver(projectId, controllerId);
    const boards = ctrl(store, projectId, controllerId)!.receivers!;
    expect(boards.map((b) => b.senderPort)).toEqual([1, 1, 1]);
    // A new SRx2 (2 slots) lands on chain 2 — moving it back to chain 1 must be rejected.
    store.getState().addReceiver(projectId, controllerId, { receiverProductId: SRX2 });
    const withSrx2 = ctrl(store, projectId, controllerId)!.receivers!;
    expect(withSrx2[3].senderPort).toBe(2);
    store.getState().updateReceiver(projectId, controllerId, withSrx2[3].id, { senderPort: 1 });
    expect(ctrl(store, projectId, controllerId)!.receivers![3].senderPort).toBe(2);
  });

  it('reorders boards within a chain', () => {
    const { store, projectId } = setup();
    const controllerId = addF16V5WithReceiver(store, projectId);
    store.getState().addReceiver(projectId, controllerId);
    store.getState().addReceiver(projectId, controllerId);
    const ids = ctrl(store, projectId, controllerId)!.receivers!.map((b) => b.id);
    store.getState().reorderChainReceiver(projectId, controllerId, ids[1], -1);
    expect(ctrl(store, projectId, controllerId)!.receivers!.map((b) => b.id)).toEqual([ids[1], ids[0], ids[2]]);
    store.getState().reorderChainReceiver(projectId, controllerId, ids[1], 1);
    expect(ctrl(store, projectId, controllerId)!.receivers!.map((b) => b.id)).toEqual(ids);
  });

  it('does not reorder the first board further up or the last further down', () => {
    const { store, projectId } = setup();
    const controllerId = addF16V5WithReceiver(store, projectId);
    store.getState().addReceiver(projectId, controllerId);
    const ids = ctrl(store, projectId, controllerId)!.receivers!.map((b) => b.id);
    store.getState().reorderChainReceiver(projectId, controllerId, ids[0], -1);
    expect(ctrl(store, projectId, controllerId)!.receivers!.map((b) => b.id)).toEqual(ids);
    store.getState().reorderChainReceiver(projectId, controllerId, ids[1], 1);
    expect(ctrl(store, projectId, controllerId)!.receivers!.map((b) => b.id)).toEqual(ids);
  });

  it('cables a disconnected board into the chain after the upstream board', () => {
    const { store, projectId } = setup();
    const controllerId = addF16V5WithReceiver(store, projectId);
    store.getState().addReceiver(projectId, controllerId);
    store.getState().addReceiver(projectId, controllerId);
    const boards = ctrl(store, projectId, controllerId)!.receivers!;
    // Disconnect board 3, then cable it after board 1 — it should slot in between 1 and 2 on chain 1.
    store.getState().updateReceiver(projectId, controllerId, boards[2].id, { senderPort: undefined });
    store.getState().cableReceiverAfter(projectId, boards[0].id, boards[2].id);
    const next = ctrl(store, projectId, controllerId)!.receivers!;
    expect(next.map((b) => b.id)).toEqual([boards[0].id, boards[2].id, boards[1].id]);
    expect(next[1].senderPort).toBe(1);
  });

  it('remaps run ports when chain reorder shifts logical addresses', () => {
    const { store, projectId } = setup();
    const controllerId = addF16V5WithReceiver(store, projectId);
    store.getState().addReceiver(projectId, controllerId);
    const boards = ctrl(store, projectId, controllerId)!.receivers!;
    // Board 1 (manually added) occupies logical outputs 17-20; board 2 outputs 21-24.
    const led = store.getState().libraries.leds.find((l) => l.voltage === 12)!;
    const runId = store.getState().addRun(projectId, {
      name: 'Chain run',
      ledProductId: led.id,
      inputMode: 'pixels',
      pixelCount: 100,
      controllerInstanceId: controllerId,
      controllerPort: 21, // board 2, output 1
    } as never);
    expect(runId).toBeTruthy();
    // Swap the two boards: board 2 now sits first in the chain — its output 1 becomes logical 17.
    store.getState().reorderChainReceiver(projectId, controllerId, boards[1].id, -1);
    const run = store.getState().projects.find((p) => p.id === projectId)?.runs.find((r) => r.id === runId);
    expect(run?.controllerPort).toBe(17);
    expect(run?.controllerInstanceId).toBe(controllerId);
  });

  it('converts a controller into a Falcon receiver chained on an F16v5', () => {
    const { store, projectId } = setup();
    const senderId = store.getState().addProjectController(projectId, { controllerLibraryId: F16V5 });
    const wledId = store.getState().addProjectController(projectId, { label: 'Spare' });
    const receiverId = store.getState().convertControllerToReceiver(projectId, wledId, SRX2);
    expect(receiverId).toBeTruthy();
    const sender = ctrl(store, projectId, senderId)!;
    expect(sender.receivers?.some((board) => board.id === receiverId && board.receiverProductId === SRX2 && board.senderPort === 1)).toBe(true);
    expect(store.getState().projects.find((p) => p.id === projectId)?.controllers.some((c) => c.id === wledId)).toBe(false);
  });
});

describe('F16v4 Board Configuration in the store', () => {
  const F16V4 = 'ctrl-falcon-f16v4';

  function addF16v4(store: ReturnType<typeof createAppStore>, projectId: string) {
    return store.getState().addProjectController(projectId, { controllerLibraryId: F16V4 });
  }

  function addWiredRun(store: ReturnType<typeof createAppStore>, projectId: string, controllerId: string, port: number, name: string) {
    const led = store.getState().libraries.leds.find((l) => l.voltage === 12)!;
    return store.getState().addRun(projectId, {
      name,
      ledProductId: led.id,
      inputMode: 'pixels',
      pixelCount: 100,
      controllerInstanceId: controllerId,
      controllerPort: port,
    });
  }

  function runById(store: ReturnType<typeof createAppStore>, projectId: string, runId: string) {
    return store.getState().projects.find((p) => p.id === projectId)?.runs.find((r) => r.id === runId);
  }

  it('remaps receiver runs across a mode switch and disconnects invalidated local runs', () => {
    const { store, projectId } = setup();
    const controllerId = addF16v4(store, projectId);
    store.getState().addReceiver(projectId, controllerId);
    const boardId = ctrl(store, projectId, controllerId)!.receivers![0].id;
    expect(ctrl(store, projectId, controllerId)!.receivers![0].senderPort).toBe(1);
    // Mode 1 (legacy default): board output 1 is logical port 17.
    const receiverRunId = addWiredRun(store, projectId, controllerId, 17, 'receiver run');

    // Switch to mode 3: chains rebase to 48, so the same physical output becomes logical 49.
    store.getState().updateProjectController(projectId, controllerId, { f16v4BoardMode: 3 });
    expect(ctrl(store, projectId, controllerId)!.receivers![0].id).toBe(boardId);
    expect(runById(store, projectId, receiverRunId)?.controllerPort).toBe(49);

    // In mode 3, port 17 is a real local expansion output — wire a run there.
    const localRunId = addWiredRun(store, projectId, controllerId, 17, 'local run');
    expect(runById(store, projectId, localRunId)?.controllerPort).toBe(17);

    // Back to mode 1: the receiver run returns to logical 17; the local run's port no
    // longer exists as a local output, so it must disconnect rather than steal the receiver lane.
    store.getState().updateProjectController(projectId, controllerId, { f16v4BoardMode: 1 });
    expect(runById(store, projectId, receiverRunId)?.controllerPort).toBe(17);
    expect(runById(store, projectId, receiverRunId)?.controllerInstanceId).toBe(controllerId);
    const localRun = runById(store, projectId, localRunId)!;
    expect(localRun.controllerPort).toBeUndefined();
    expect(localRun.dataDisconnected).toBe(true);
    expect(ctrl(store, projectId, controllerId)!.receivers![0].senderPort).toBe(1);
  });

  it('auto-adds receivers onto active expansion jack ids and disconnects boards when jacks vanish', () => {
    const { store, projectId } = setup();
    const controllerId = addF16v4(store, projectId);
    store.getState().updateProjectController(projectId, controllerId, { f16v4BoardMode: 7 });
    store.getState().addReceiver(projectId, controllerId);
    const board = ctrl(store, projectId, controllerId)!.receivers![0];
    expect(board.senderPort).toBe(7);

    // Mode 6 has no SmartReceiver jacks at all: the board keeps its id/DC config but disconnects.
    store.getState().updateReceiver(projectId, controllerId, board.id, { powerPsuInstanceId: 'some-psu', psuOutput: 2 });
    store.getState().updateProjectController(projectId, controllerId, { f16v4BoardMode: 6 });
    const after = ctrl(store, projectId, controllerId)!.receivers![0];
    expect(after.id).toBe(board.id);
    expect(after.senderPort).toBeUndefined();
    expect(after.powerPsuInstanceId).toBe('some-psu');

    // No active jacks: adding a receiver must not silently connect anywhere.
    store.getState().addReceiver(projectId, controllerId);
    const boards = ctrl(store, projectId, controllerId)!.receivers!;
    expect(boards).toHaveLength(1);
  });

  it('clearing the mode to the legacy default disconnects expansion-only jacks', () => {
    const { store, projectId } = setup();
    const controllerId = addF16v4(store, projectId);
    store.getState().updateProjectController(projectId, controllerId, { f16v4BoardMode: 7 });
    store.getState().addReceiver(projectId, controllerId);
    const board = ctrl(store, projectId, controllerId)!.receivers![0];
    expect(board.senderPort).toBe(7);
    // Back to the legacy default (mode 1): jack 7 no longer exists, the board disconnects.
    store.getState().updateProjectController(projectId, controllerId, { f16v4BoardMode: undefined });
    const after = ctrl(store, projectId, controllerId)!.receivers![0];
    expect(after.id).toBe(board.id);
    expect(after.senderPort).toBeUndefined();
    // Mode 1 geometry is back: onboard chains 1-2 and 16 local outputs.
    store.getState().addReceiver(projectId, controllerId);
    const boards = ctrl(store, projectId, controllerId)!.receivers!;
    expect(boards[boards.length - 1].senderPort).toBe(1);
  });

  it('keeps the F16v4 mode off other controller models', () => {
    const { store, projectId } = setup();
    const controllerId = addF16v4(store, projectId);
    store.getState().updateProjectController(projectId, controllerId, { f16v4BoardMode: 7 });
    expect(ctrl(store, projectId, controllerId)?.f16v4BoardMode).toBe(7);
    store.getState().updateProjectController(projectId, controllerId, { controllerLibraryId: F16V5 });
    expect(ctrl(store, projectId, controllerId)?.f16v4BoardMode).toBeUndefined();
  });
});

describe('F16v4 schema', () => {
  it('round-trips board modes 0-9 and rejects out-of-range values', async () => {
    const { projectSchema } = await import('../../types/schemas');
    const store = createAppStore(new MemoryRepository());
    const projectId = store.getState().createProject({ name: 'Schema' });
    const controllerId = store.getState().addProjectController(projectId, { controllerLibraryId: 'ctrl-falcon-f16v4' });
    store.getState().updateProjectController(projectId, controllerId, { f16v4BoardMode: 0 });
    const project = store.getState().projects.find((p) => p.id === projectId)!;
    const parsed = projectSchema.safeParse(JSON.parse(JSON.stringify(project)));
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.controllers.find((c) => c.id === controllerId)?.f16v4BoardMode).toBe(0);
    }
    const invalid = JSON.parse(JSON.stringify(project));
    invalid.controllers[0].f16v4BoardMode = 10;
    expect(projectSchema.safeParse(invalid).success).toBe(false);
  });
});
