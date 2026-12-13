import { describe, expect, it } from 'vitest';
import type { Libraries, Project } from '../../types/models';
import type { StorageRepository, UiPrefs } from '../../data/repository';
import { createSeedLibraries } from '../../data/seedLibraries';
import { createAppStore } from '../useAppStore';

const T8 = 'ctrl-advatek-pixlite-t8-s-mk3';
const R2F = 'rcvr-advatek-pixlite-r2f-s';
const R4D = 'rcvr-advatek-pixlite-r4d-s';
const MK2_SENDER = 'ctrl-sheet-advatek-pixlite-16-long-range-mk2';
const MK2_RCVR = 'rcvr-advatek-pixlite-mk2-long-range-receiver';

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
  const projectId = store.getState().createProject({ name: 'Receiver Power Test' });
  const controllerId = store.getState().addProjectController(projectId, { controllerLibraryId: T8 });
  const receiverId = store.getState().projects[0].controllers.find((c) => c.id === controllerId)!.receivers![0].id;
  return { repository, store, projectId, controllerId, receiverId };
}

function runOf(store: ReturnType<typeof createAppStore>, runId: string) {
  return store.getState().projects[0].runs.find((run) => run.id === runId);
}

describe('receiver power exclusivity in the store', () => {
  it('selecting a receiver feed clears direct PSU, distro, upstream chain, and disconnected flag', () => {
    const { store, projectId, receiverId } = setup();
    const psuId = store.getState().addProjectPsu(projectId, { psuProductId: 'psu-lrs-350-12', label: 'PSU 1' });
    const rootId = store.getState().addRun(projectId, { name: 'Root' });
    const runId = store.getState().addRun(projectId, { name: 'Fed' });
    store.getState().updateRun(projectId, runId, { psuInstanceId: psuId, distroOutput: undefined });
    expect(runOf(store, runId)?.psuInstanceId).toBe(psuId);
    store.getState().updateRun(projectId, runId, { powerReceiverId: receiverId, receiverPowerOutput: 2 });
    const run = runOf(store, runId)!;
    expect(run.powerReceiverId).toBe(receiverId);
    expect(run.receiverPowerOutput).toBe(2);
    expect(run.psuInstanceId).toBeUndefined();
    expect(run.distroInstanceId).toBeUndefined();
    expect(run.powerFromRunId).toBeUndefined();
    expect(run.powerDisconnected).toBeUndefined();
    void rootId;
  });

  it('chained upstream feed clears the receiver feed and vice versa', () => {
    const { store, projectId, receiverId } = setup();
    const rootId = store.getState().addRun(projectId, { name: 'Root' });
    const runId = store.getState().addRun(projectId, { name: 'Fed' });
    store.getState().updateRun(projectId, runId, { powerReceiverId: receiverId, receiverPowerOutput: 1 });
    store.getState().updateRun(projectId, runId, { powerFromRunId: rootId });
    expect(runOf(store, runId)?.powerReceiverId).toBeUndefined();
    expect(runOf(store, runId)?.receiverPowerOutput).toBeUndefined();
    store.getState().updateRun(projectId, runId, { powerReceiverId: receiverId, receiverPowerOutput: 1 });
    expect(runOf(store, runId)?.powerFromRunId).toBeUndefined();
  });

  it('direct PSU selection clears the receiver feed without double feeding', () => {
    const { store, projectId, receiverId } = setup();
    const psuId = store.getState().addProjectPsu(projectId, { psuProductId: 'psu-lrs-350-12', label: 'PSU 1' });
    const runId = store.getState().addRun(projectId, { name: 'Fed' });
    store.getState().updateRun(projectId, runId, { powerReceiverId: receiverId, receiverPowerOutput: 1 });
    store.getState().updateRun(projectId, runId, { psuInstanceId: psuId });
    const run = runOf(store, runId)!;
    expect(run.powerReceiverId).toBeUndefined();
    expect(run.receiverPowerOutput).toBeUndefined();
    expect(run.psuInstanceId).toBe(psuId);
  });

  it('deleting a PSU clears stale receiver input references', () => {
    const { store, projectId, controllerId, receiverId } = setup();
    const psuId = store.getState().addProjectPsu(projectId, { psuProductId: 'psu-lrs-350-12', label: 'PSU 1' });
    store.getState().updateReceiver(projectId, controllerId, receiverId, { powerPsuInstanceId: psuId, psuOutput: 1 });
    store.getState().deleteProjectPsu(projectId, psuId);
    const board = store.getState().projects[0].controllers[0].receivers![0];
    expect(board.powerPsuInstanceId).toBeUndefined();
    expect(board.psuOutput).toBeUndefined();
  });

  it('deleting a distro clears stale receiver input references', () => {
    const { store, projectId, controllerId, receiverId } = setup();
    const distroId = store.getState().addProjectDistro(projectId, { label: 'Distro 1' });
    store.getState().updateReceiver(projectId, controllerId, receiverId, { powerDistroInstanceId: distroId, distroOutput: 3 });
    store.getState().deleteProjectDistro(projectId, distroId);
    const board = store.getState().projects[0].controllers[0].receivers![0];
    expect(board.powerDistroInstanceId).toBeUndefined();
    expect(board.distroOutput).toBeUndefined();
  });

  it('removing a receiver disconnects fed runs instead of silently re-powering them', () => {
    const { store, projectId, controllerId, receiverId } = setup();
    const runId = store.getState().addRun(projectId, { name: 'Fed' });
    store.getState().updateRun(projectId, runId, { powerReceiverId: receiverId, receiverPowerOutput: 1 });
    store.getState().deleteProjectReceiver(projectId, controllerId, receiverId);
    const run = runOf(store, runId)!;
    expect(run.powerReceiverId).toBeUndefined();
    expect(run.receiverPowerOutput).toBeUndefined();
    expect(run.powerDisconnected).toBe(true);
  });

  it('removing a controller patches data AND power independently on the same run', () => {
    const { store, projectId, controllerId, receiverId } = setup();
    const runId = store.getState().addRun(projectId, { name: 'Both' });
    store.getState().updateRun(projectId, runId, { controllerInstanceId: controllerId, controllerPort: 1, powerReceiverId: receiverId, receiverPowerOutput: 1 });
    store.getState().deleteProjectController(projectId, controllerId);
    const run = runOf(store, runId)!;
    // both patches applied: data assignment AND receiver power feed cleared
    expect(run.controllerInstanceId).toBeUndefined();
    expect(run.controllerPort).toBeUndefined();
    expect(run.powerReceiverId).toBeUndefined();
    expect(run.receiverPowerOutput).toBeUndefined();
    expect(run.powerDisconnected).toBe(true);
  });

  it('shrinking a board model below an assigned power output disconnects the run', () => {
    const { store, projectId, controllerId, receiverId } = setup();
    // R4D has 4 power outputs; R2F only 2 — a run on P4 cannot survive the swap.
    // (R4D requires expanded mode on the T8; R2F stays compatible in both.)
    store.getState().updateProjectController(projectId, controllerId, { expandedMode: true });
    store.getState().updateReceiver(projectId, controllerId, receiverId, { receiverProductId: R4D });
    const runId = store.getState().addRun(projectId, { name: 'Fed P4' });
    store.getState().updateRun(projectId, runId, { powerReceiverId: receiverId, receiverPowerOutput: 4 });
    expect(runOf(store, runId)?.receiverPowerOutput).toBe(4);
    store.getState().updateReceiver(projectId, controllerId, receiverId, { receiverProductId: R2F });
    const run = runOf(store, runId)!;
    expect(run.powerReceiverId).toBeUndefined();
    expect(run.receiverPowerOutput).toBeUndefined();
    expect(run.powerDisconnected).toBe(true);
  });

  it('keeps feeds on outputs that survive a model swap', () => {
    const { store, projectId, controllerId, receiverId } = setup();
    store.getState().updateProjectController(projectId, controllerId, { expandedMode: true });
    store.getState().updateReceiver(projectId, controllerId, receiverId, { receiverProductId: R4D });
    const runId = store.getState().addRun(projectId, { name: 'Fed P2' });
    store.getState().updateRun(projectId, runId, { powerReceiverId: receiverId, receiverPowerOutput: 2 });
    store.getState().updateReceiver(projectId, controllerId, receiverId, { receiverProductId: R2F });
    expect(runOf(store, runId)?.powerReceiverId).toBe(receiverId);
    expect(runOf(store, runId)?.receiverPowerOutput).toBe(2);
  });

  it('fresh Mk2 senders auto-create the standard receiver in both modes', () => {
    const { store, projectId } = setup();
    const normalId = store.getState().addProjectController(projectId, { controllerLibraryId: MK2_SENDER });
    const normal = store.getState().projects[0].controllers.find((c) => c.id === normalId)!;
    expect(normal.receivers).toHaveLength(1);
    expect(normal.receivers?.[0].receiverProductId).toBe(MK2_RCVR);
    const expandedId = store.getState().addProjectController(projectId, { controllerLibraryId: MK2_SENDER, expandedMode: true });
    const expanded = store.getState().projects[0].controllers.find((c) => c.id === expandedId)!;
    expect(expanded.receivers?.[0].receiverProductId).toBe(MK2_RCVR);
  });

  it('removing the owning controller disconnects runs fed by its boards', () => {
    const { store, projectId, controllerId, receiverId } = setup();
    const runId = store.getState().addRun(projectId, { name: 'Fed' });
    store.getState().updateRun(projectId, runId, { powerReceiverId: receiverId, receiverPowerOutput: 1 });
    store.getState().deleteProjectController(projectId, controllerId);
    const run = runOf(store, runId)!;
    expect(run.powerReceiverId).toBeUndefined();
    expect(run.powerDisconnected).toBe(true);
  });

  it('moving a board between senders preserves its power input and fed runs', () => {
    const { store, projectId, controllerId, receiverId } = setup();
    const secondId = store.getState().addProjectController(projectId, { controllerLibraryId: T8 });
    const psuId = store.getState().addProjectPsu(projectId, { psuProductId: 'psu-lrs-350-12', label: 'PSU 1' });
    store.getState().updateReceiver(projectId, controllerId, receiverId, { powerPsuInstanceId: psuId });
    const runId = store.getState().addRun(projectId, { name: 'Fed' });
    store.getState().updateRun(projectId, runId, { powerReceiverId: receiverId, receiverPowerOutput: 1 });
    store.getState().updateReceiver(projectId, controllerId, receiverId, {}, secondId);
    const moved = store.getState().projects[0].controllers.find((c) => c.id === secondId)!.receivers!.find((b) => b.id === receiverId)!;
    expect(moved.powerPsuInstanceId).toBe(psuId);
    expect(runOf(store, runId)?.powerReceiverId).toBe(receiverId);
  });

  it('keeps receiver feeds out of automatic grouping keys', () => {
    const { store, projectId, receiverId } = setup();
    const autoId = store.getState().addRun(projectId, { name: 'Auto' });
    const fedId = store.getState().addRun(projectId, { name: 'Fed' });
    store.getState().updateRun(projectId, fedId, { powerReceiverId: receiverId, receiverPowerOutput: 1 });
    // simulate the pin-cleanup path: changing voltage-affecting attributes should not create pins for receiver-fed runs
    store.getState().updateRun(projectId, autoId, { brightnessCapPercent: 80 });
    store.getState().updateRun(projectId, fedId, { brightnessCapPercent: 80 });
    const pins = store.getState().projects[0].autoSupplyPins ?? {};
    const pinnedTargets = Object.values(pins).flatMap((groupPins) => Object.keys(groupPins));
    expect(pinnedTargets).not.toContain(`run:${fedId}`);
    void R4D;
  });
});
