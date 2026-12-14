import { describe, expect, it } from 'vitest';
import type { Libraries, Project } from '../../types/models';
import type { StorageRepository, UiPrefs } from '../../data/repository';
import { createSeedLibraries } from '../../data/seedLibraries';
import { createAppStore } from '../useAppStore';

const F16V5 = 'ctrl-falcon-f16v5';
const SRX1 = 'rcvr-falcon-srx1-v5';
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

describe('Falcon chain receiver management in the store', () => {
  it('auto-creates one receiver on chain 1 when adding an F16v5', () => {
    const { store, projectId } = setup();
    const controllerId = store.getState().addProjectController(projectId, { controllerLibraryId: F16V5 });
    const boards = ctrl(store, projectId, controllerId)?.receivers ?? [];
    expect(boards).toHaveLength(1);
    expect(boards[0].receiverProductId).toBe(SRX1);
    expect(boards[0].senderPort).toBe(1);
  });

  it('packs additional boards onto the first chain with free slots', () => {
    const { store, projectId } = setup();
    const controllerId = store.getState().addProjectController(projectId, { controllerLibraryId: F16V5 });
    // Chain 1 already holds the auto-created SRx1 (1 slot) — five more SRx1 boards fill it to 6.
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
    const controllerId = store.getState().addProjectController(projectId, { controllerLibraryId: F16V5 });
    const firstId = ctrl(store, projectId, controllerId)!.receivers![0].id;
    // Chain 1: SRx1 auto board (1 slot). Upgrade it to an SRx4 (4 slots) — a new SRx4 (4 slots) no longer fits (4+4 > 6).
    store.getState().updateReceiver(projectId, controllerId, firstId, { receiverProductId: SRX4 });
    store.getState().addReceiver(projectId, controllerId, { receiverProductId: SRX4 });
    const boards = ctrl(store, projectId, controllerId)?.receivers ?? [];
    expect(boards[1].receiverProductId).toBe(SRX4);
    expect(boards[1].senderPort).toBe(2);
  });

  it('allows moving a board onto a chain that already has boards (unlike PixLite ports)', () => {
    const { store, projectId } = setup();
    const controllerId = store.getState().addProjectController(projectId, { controllerLibraryId: F16V5 });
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
    const controllerId = store.getState().addProjectController(projectId, { controllerLibraryId: F16V5 });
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
    const controllerId = store.getState().addProjectController(projectId, { controllerLibraryId: F16V5 });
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
    const controllerId = store.getState().addProjectController(projectId, { controllerLibraryId: F16V5 });
    store.getState().addReceiver(projectId, controllerId);
    const ids = ctrl(store, projectId, controllerId)!.receivers!.map((b) => b.id);
    store.getState().reorderChainReceiver(projectId, controllerId, ids[0], -1);
    expect(ctrl(store, projectId, controllerId)!.receivers!.map((b) => b.id)).toEqual(ids);
    store.getState().reorderChainReceiver(projectId, controllerId, ids[1], 1);
    expect(ctrl(store, projectId, controllerId)!.receivers!.map((b) => b.id)).toEqual(ids);
  });

  it('cables a disconnected board into the chain after the upstream board', () => {
    const { store, projectId } = setup();
    const controllerId = store.getState().addProjectController(projectId, { controllerLibraryId: F16V5 });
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
    const controllerId = store.getState().addProjectController(projectId, { controllerLibraryId: F16V5 });
    store.getState().addReceiver(projectId, controllerId);
    const boards = ctrl(store, projectId, controllerId)!.receivers!;
    // Board 1 (auto) occupies logical outputs 17-20; board 2 outputs 21-24.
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
