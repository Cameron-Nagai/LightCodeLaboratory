import { describe, expect, it } from 'vitest';
import type { Libraries, Project } from '../../types/models';
import type { StorageRepository, UiPrefs } from '../../data/repository';
import { createSeedLibraries } from '../../data/seedLibraries';
import { calculateProjectPlan } from '../../engine';
import { librariesSchema } from '../../types/schemas';
import { createAppStore } from '../useAppStore';

class MemoryRepository implements StorageRepository {
  projects: Project[] = [];
  libraries: Libraries = createSeedLibraries();
  prefs: UiPrefs = { theme: 'dark', unitSystem: 'imperial' };
  projectSaves = 0;
  librarySaves = 0;
  prefSaves = 0;
  loadProjects(): Project[] { return structuredClone(this.projects); }
  saveProjects(projects: Project[]): void { this.projectSaves += 1; this.projects = structuredClone(projects); }
  loadLibraries(): Libraries { return structuredClone(this.libraries); }
  saveLibraries(libraries: Libraries): void { this.librarySaves += 1; this.libraries = structuredClone(libraries); }
  loadUiPrefs(): UiPrefs { return { ...this.prefs }; }
  saveUiPrefs(prefs: UiPrefs): void { this.prefSaves += 1; this.prefs = { ...prefs }; }
}

describe('useAppStore', () => {
  it('creates projects, adds and updates runs, and autosaves mutations', () => {
    const repository = new MemoryRepository();
    const store = createAppStore(repository);
    const projectId = store.getState().createProject({ name: 'Test' });
    const runId = store.getState().addRun(projectId, { name: 'Front Eave', pixelCount: 100, inputMode: 'pixels' });
    store.getState().updateRun(projectId, runId, { brightnessCapPercent: 80 });
    const project = store.getState().projects.find((candidate) => candidate.id === projectId);
    expect(project?.runs).toHaveLength(1);
    expect(project?.runs[0]).toMatchObject({ id: runId, name: 'Front Eave', brightnessCapPercent: 80, projectId });
    expect(repository.projectSaves).toBeGreaterThan(0);
    expect(repository.projects[0].runs).toHaveLength(1);
  });

  it('loads the example project and exports/imports valid project JSON', () => {
    const repository = new MemoryRepository();
    const store = createAppStore(repository);
    const projectId = store.getState().loadExampleProject();
    const exported = store.getState().exportProjectJson(projectId);
    expect(exported).toContain('House Roofline Holiday');
    const result = store.getState().importProjectJson(exported ?? '');
    expect(result.success).toBe(true);
    expect(store.getState().projects).toHaveLength(1);
    expect(store.getState().projects[0].runs).toHaveLength(3);
  });

  it('reorders runs, persists the new order, and no-ops invalid moves', () => {
    const repository = new MemoryRepository();
    const store = createAppStore(repository);
    const projectId = store.getState().createProject();
    const firstId = store.getState().addRun(projectId, { name: 'First' });
    const secondId = store.getState().addRun(projectId, { name: 'Second' });
    const thirdId = store.getState().addRun(projectId, { name: 'Third' });

    store.getState().reorderRuns(projectId, 0, 2);
    expect(store.getState().projects[0].runs.map((run) => run.id)).toEqual([secondId, thirdId, firstId]);
    expect(repository.projects[0].runs.map((run) => run.id)).toEqual([secondId, thirdId, firstId]);

    const savesBeforeInvalidMoves = repository.projectSaves;
    store.getState().reorderRuns(projectId, 0, 0);
    store.getState().reorderRuns(projectId, -1, 1);
    store.getState().reorderRuns(projectId, 0, 3);
    store.getState().reorderRuns('missing-project', 0, 1);
    expect(store.getState().projects[0].runs.map((run) => run.id)).toEqual([secondId, thirdId, firstId]);
    expect(repository.projectSaves).toBe(savesBeforeInvalidMoves);
  });

  it('duplicates and bulk-updates runs without changing their ids', () => {
    const repository = new MemoryRepository();
    const store = createAppStore(repository);
    const projectId = store.getState().createProject();
    const firstId = store.getState().addRun(projectId, { name: 'A' });
    const copyId = store.getState().duplicateRun(projectId, firstId);
    store.getState().bulkUpdateRuns(projectId, [firstId, copyId ?? ''], { brightnessCapPercent: 60 });
    const runs = store.getState().projects[0].runs;
    expect(runs).toHaveLength(2);
    expect(copyId).toBeTruthy();
    expect(store.getState().selectedRunId).toBe(copyId);
    expect(runs.map((run) => run.brightnessCapPercent)).toEqual([60, 60]);
  });

  it('manages controller instances and clears their run assignments on delete', () => {
    const repository = new MemoryRepository();
    const store = createAppStore(repository);
    const projectId = store.getState().createProject();
    const runId = store.getState().addRun(projectId);
    const controllerId = store.getState().addProjectController(projectId, { label: 'Main' });
    store.getState().updateRun(projectId, runId, { controllerInstanceId: controllerId, controllerPort: 1 });
    store.getState().deleteProjectController(projectId, controllerId);
    const project = store.getState().projects[0];
    expect(project.controllers).toHaveLength(0);
    expect(project.runs[0].controllerInstanceId).toBeUndefined();
    expect(project.runs[0].controllerPort).toBeUndefined();
  });

  it('manages distro instances and clears their run assignments on delete', () => {
    const repository = new MemoryRepository();
    const store = createAppStore(repository);
    const projectId = store.getState().createProject();
    const runId = store.getState().addRun(projectId);
    const distroId = store.getState().addProjectDistro(projectId, { label: 'Main Board' });
    const psuId = store.getState().libraries.powerSupplies[0]?.id;

    expect(store.getState().projects[0].distros).toHaveLength(1);
    expect(store.getState().projects[0].distros[0].distroLibraryId).toBe(store.getState().libraries.distros[0]?.id);

    store.getState().updateProjectDistro(projectId, distroId, { label: 'Renamed', psuProductId: psuId });
    expect(store.getState().projects[0].distros[0]).toMatchObject({ id: distroId, label: 'Renamed', psuProductId: psuId });

    const controllerId = store.getState().addProjectController(projectId, { powerDistroInstanceId: distroId });
    store.getState().updateRun(projectId, runId, { distroInstanceId: distroId });
    store.getState().deleteProjectDistro(projectId, distroId);
    const project = store.getState().projects[0];
    expect(project.distros).toHaveLength(0);
    expect(project.runs[0].distroInstanceId).toBeUndefined();
    expect(project.controllers.find((controller) => controller.id === controllerId)?.powerDistroInstanceId).toBeUndefined();
  });

  it('manages PSU instances and clears run and distro references on delete', () => {
    const repository = new MemoryRepository();
    const store = createAppStore(repository);
    const projectId = store.getState().createProject();
    const runId = store.getState().addRun(projectId);
    const distroId = store.getState().addProjectDistro(projectId);
    const psuId = store.getState().addProjectPsu(projectId, { label: 'Bench Supply' });

    expect(store.getState().projects[0].psus).toHaveLength(1);
    expect(store.getState().projects[0].psus[0].psuProductId).toBe(store.getState().libraries.powerSupplies[0]?.id);

    const productId = store.getState().libraries.powerSupplies[1]?.id ?? store.getState().libraries.powerSupplies[0]?.id;
    store.getState().updateProjectPsu(projectId, psuId, { label: 'Renamed', psuProductId: productId });
    expect(store.getState().projects[0].psus[0]).toMatchObject({ id: psuId, label: 'Renamed', psuProductId: productId });

    const controllerId = store.getState().addProjectController(projectId, { powerPsuInstanceId: psuId });
    store.getState().updateRun(projectId, runId, { psuInstanceId: psuId });
    store.getState().updateProjectDistro(projectId, distroId, { psuInstanceId: psuId });
    store.getState().deleteProjectPsu(projectId, psuId);
    const project = store.getState().projects[0];
    expect(project.psus).toHaveLength(0);
    expect(project.runs[0].psuInstanceId).toBeUndefined();
    expect(project.distros[0].psuInstanceId).toBeUndefined();
    expect(project.controllers.find((controller) => controller.id === controllerId)?.powerPsuInstanceId).toBeUndefined();
  });

  it('upserts and deletes distro library products', () => {
    const repository = new MemoryRepository();
    const store = createAppStore(repository);
    const customDistro = { ...store.getState().libraries.distros[0], id: 'custom-distro', name: 'Custom Distro', isCustom: true };
    store.getState().upsertDistro(customDistro);
    expect(store.getState().libraries.distros.some((distro) => distro.id === 'custom-distro')).toBe(true);
    store.getState().upsertDistro({ ...customDistro, outputCount: 24 });
    expect(store.getState().libraries.distros.find((distro) => distro.id === 'custom-distro')?.outputCount).toBe(24);
    store.getState().deleteDistro('custom-distro');
    expect(store.getState().libraries.distros.some((distro) => distro.id === 'custom-distro')).toBe(false);
  });

  it('manages BOM overrides and custom lines', () => {
    const repository = new MemoryRepository();
    const store = createAppStore(repository);
    const projectId = store.getState().createProject();
    store.getState().setBomOverride(projectId, 'wire:18', { quantity: 10, unitPrice: 2 });
    const customId = store.getState().addCustomBomLine(projectId, { item: 'Lift rental', quantity: 1, unitPrice: 300 });
    store.getState().updateCustomBomLine(projectId, customId, { quantity: 2 });
    let project = store.getState().projects[0];
    expect(project.bomOverrides['wire:18']).toMatchObject({ quantity: 10, unitPrice: 2 });
    expect(project.customBomLines[0]).toMatchObject({ item: 'Lift rental', quantity: 2 });
    store.getState().clearBomOverride(projectId, 'wire:18');
    store.getState().deleteCustomBomLine(projectId, customId);
    project = store.getState().projects[0];
    expect(project.bomOverrides['wire:18']).toBeUndefined();
    expect(project.customBomLines).toHaveLength(0);
  });

  it('upserts and deletes library products, persists libraries, and resets defaults', () => {
    const repository = new MemoryRepository();
    const store = createAppStore(repository);
    const customLed = { ...store.getState().libraries.leds[0], id: 'custom-led', name: 'Custom', isCustom: true };
    store.getState().upsertLed(customLed);
    expect(store.getState().libraries.leds.some((led) => led.id === 'custom-led')).toBe(true);
    expect(repository.librarySaves).toBeGreaterThan(0);
    store.getState().deleteLed('custom-led');
    expect(store.getState().libraries.leds.some((led) => led.id === 'custom-led')).toBe(false);
    store.getState().resetLibrariesToDefaults();
    expect(store.getState().libraries).toEqual(createSeedLibraries());
  });

  it('stores UI preferences and active tab state', () => {
    const repository = new MemoryRepository();
    const store = createAppStore(repository);
    expect(store.getState().activeTab).toBe('setup');
    store.getState().setActiveTab('data');
    expect(store.getState().activeTab).toBe('data');
    store.getState().setTheme('light');
    store.getState().setUnitSystem('metric');
    store.getState().setActiveTab('bom');
    expect(store.getState().theme).toBe('light');
    expect(store.getState().unitSystem).toBe('metric');
    expect(store.getState().activeTab).toBe('bom');
    expect(repository.prefs).toMatchObject({ theme: 'light', unitSystem: 'metric' });
  });

  it('round-trips a full backup with libraries, units, and diagram state', () => {
    const sourceRepo = new MemoryRepository();
    const source = createAppStore(sourceRepo);
    source.getState().loadExampleProject();
    source.getState().setUnitSystem('metric');
    const seededLed = source.getState().libraries.leds[0];
    const customLed = { ...seededLed, id: 'backup-custom-led', name: 'Backup Custom LED', isCustom: true };
    source.getState().upsertLed(customLed);
    const project = () => source.getState().projects[0];
    const firstRun = project().runs[0];
    source.getState().updateRun(project().id, firstRun.id, {
      ledProductId: customLed.id,
      dataWireLengthMeters: 4.25,
      omittedInjectionPixels: [40, 41],
      powerDisconnected: true,
      notes: 'round trip me',
    });
    const seededPsu = source.getState().libraries.powerSupplies[0];
    source.getState().upsertPowerSupply({ ...seededPsu, price: seededPsu.price + 7.5 });
    source.getState().updateProject(project().id, {
      diagramPositions: { 'run:x': { x: 10, y: 20 } },
      cableGauges: { 'cable:1': 12 },
      cableLengthsMeters: { 'cable:1': 6.5 },
      hiddenDiagramDetails: ['gauge', 'watts'],
      disconnectedMains: ['mains:ac'],
      autoConnectDroppedRuns: false,
      ledPricingMode: 'foot',
    });
    source.getState().addCustomBomLine(project().id, { item: 'Spare fuses', quantity: 3, unitPrice: 1.25 });
    source.getState().setBomOverride(project().id, 'wire:18', { quantity: 42, unitPrice: 0.5 });
    source.getState().setBomOverride(project().id, `led:${firstRun.id}`, { quantityFeet: 2.5, pricePerFoot: 1.2345 });

    const exported = source.getState().exportProjectJson(project().id);
    expect(exported).toBeTruthy();
    const parsedExport = JSON.parse(exported ?? '');
    expect(parsedExport.backup.unitSystem).toBe('metric');
    for (const key of ['leds', 'controllers', 'distros', 'powerSupplies', 'receivers', 'accessories']) {
      expect(Array.isArray(parsedExport.backup.libraries[key]), `backup libraries ${key}`).toBe(true);
      expect(parsedExport.backup.libraries[key].length).toBeGreaterThan(0);
    }
    expect(parsedExport.backup.libraries.leds.some((led: { id: string }) => led.id === 'backup-custom-led')).toBe(true);

    const targetRepo = new MemoryRepository();
    const importer = createAppStore(targetRepo);
    const result = importer.getState().importProjectJson(exported ?? '');
    expect(result).toMatchObject({ success: true, projectId: project().id });
    expect(result.confirmation).toBeUndefined();

    // Simulate a reload by creating a fresh store over the same repository.
    const reloaded = createAppStore(targetRepo);
    expect(JSON.parse(JSON.stringify(reloaded.getState().projects))).toEqual(JSON.parse(JSON.stringify(source.getState().projects)));
    expect(reloaded.getState().libraries).toEqual(librariesSchema.parse(source.getState().libraries));
    expect(reloaded.getState().unitSystem).toBe('metric');
    const bomSource = calculateProjectPlan(source.getState().projects[0], source.getState().libraries).bom;
    const bomTarget = calculateProjectPlan(reloaded.getState().projects[0], reloaded.getState().libraries).bom;
    expect(JSON.parse(JSON.stringify(bomTarget))).toEqual(JSON.parse(JSON.stringify(bomSource)));
    expect(reloaded.getState().exportProjectJson(project().id)).toBe(exported);
  });

  it('rejects malformed backups and invalid JSON without mutating state, but still imports old plain projects', () => {
    const sourceRepo = new MemoryRepository();
    const source = createAppStore(sourceRepo);
    source.getState().loadExampleProject();
    const exported = source.getState().exportProjectJson() ?? '';

    const targetRepo = new MemoryRepository();
    const store = createAppStore(targetRepo);
    const before = store.getState();

    expect(store.getState().importProjectJson('not json at all').success).toBe(false);
    const badVersion = JSON.parse(exported);
    badVersion.schemaVersion = 2;
    expect(store.getState().importProjectJson(JSON.stringify(badVersion)).success).toBe(false);
    const badBackupVersion = JSON.parse(exported);
    badBackupVersion.backup.version = 2;
    expect(store.getState().importProjectJson(JSON.stringify(badBackupVersion)).success).toBe(false);
    const badLibrary = JSON.parse(exported);
    delete badLibrary.backup.libraries.receivers;
    expect(store.getState().importProjectJson(JSON.stringify(badLibrary)).success).toBe(false);
    const malformedItem = JSON.parse(exported);
    malformedItem.backup.libraries.powerSupplies[0] = { junk: true };
    expect(store.getState().importProjectJson(JSON.stringify(malformedItem)).success).toBe(false);
    expect(store.getState().projects).toEqual(before.projects);
    expect(store.getState().libraries).toEqual(before.libraries);
    expect(store.getState().unitSystem).toBe(before.unitSystem);

    // Old-style exports without the nested backup still import.
    const plain = JSON.parse(exported);
    delete plain.backup;
    const result = store.getState().importProjectJson(JSON.stringify(plain));
    expect(result.success).toBe(true);
    expect(store.getState().projects).toHaveLength(1);
    expect(store.getState().unitSystem).toBe('imperial');
  });

  it('requires confirmation when overwriting local data and merges libraries on confirm', () => {
    const sourceRepo = new MemoryRepository();
    const source = createAppStore(sourceRepo);
    source.getState().loadExampleProject();
    const exported = source.getState().exportProjectJson() ?? '';
    const projectId = source.getState().projects[0].id;

    const targetRepo = new MemoryRepository();
    const store = createAppStore(targetRepo);
    expect(store.getState().importProjectJson(exported).success).toBe(true);
    // Unrelated second project and custom library item that must survive the merge.
    store.getState().createProject({ name: 'Unrelated project' });
    const customLed = { ...store.getState().libraries.leds[0], id: 'local-only-led', name: 'Local Only', isCustom: true };
    store.getState().upsertLed(customLed);
    // Diverge the local project and edit a shared seeded library item.
    store.getState().updateProject(projectId, { name: 'Locally renamed' });
    const seededLed = store.getState().libraries.leds[0];
    store.getState().upsertLed({ ...seededLed, pricePerReelOrUnit: seededLed.pricePerReelOrUnit + 5 });

    const declined = store.getState().importProjectJson(exported);
    expect(declined.success).toBe(false);
    expect(declined.confirmation).toContain('Replace the local project');
    expect(declined.confirmation).toContain('differing shared library items');
    // Cancel preserves everything.
    expect(store.getState().projects.find((project) => project.id === projectId)?.name).toBe('Locally renamed');
    expect(store.getState().libraries.leds.find((led) => led.id === seededLed.id)?.pricePerReelOrUnit).toBe(seededLed.pricePerReelOrUnit + 5);

    const confirmed = store.getState().importProjectJson(exported, true);
    expect(confirmed).toMatchObject({ success: true, projectId });
    const state = store.getState();
    expect(state.projects.find((project) => project.id === projectId)?.name).toBe(source.getState().projects[0].name);
    expect(state.projects.some((project) => project.name === 'Unrelated project')).toBe(true);
    expect(state.libraries.leds.some((led) => led.id === 'local-only-led')).toBe(true);
    expect(state.libraries.leds.find((led) => led.id === seededLed.id)?.pricePerReelOrUnit).toBe(seededLed.pricePerReelOrUnit);
  });
});
