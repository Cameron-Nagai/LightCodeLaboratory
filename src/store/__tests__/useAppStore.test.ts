import { describe, expect, it } from 'vitest';
import type { CalculationAssumptions, Libraries, Project } from '../../types/models';
import type { StorageRepository, UiPrefs } from '../../data/repository';
import { createSeedLibraries } from '../../data/seedLibraries';
import { calculateProjectPlan } from '../../engine';
import { DEFAULT_ASSUMPTIONS } from '../../engine/constants';
import { librariesSchema } from '../../types/schemas';
import { WARNING_THRESHOLD_KEYS, warningThresholdDefaults } from '../../components/layout/thresholdFields';
import { createAppStore, openGuestProject } from '../useAppStore';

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
  it('reopens the guest example and personal plan without replacing edits or creating extra copies', () => {
    const repository = new MemoryRepository();
    const store = createAppStore(repository);
    openGuestProject(store.getState(), 'example');
    const example = repository.projects[0];
    store.getState().updateProject(example.id, { siteNotes: 'Keep my edits' });
    openGuestProject(store.getState(), 'design');
    const personal = repository.projects[1];
    expect(personal.runs).toHaveLength(0);
    store.getState().updateProject(personal.id, { name: example.name });

    const reopened = createAppStore(repository);
    openGuestProject(reopened.getState(), 'example');
    expect(reopened.getState().activeProjectId).toBe(example.id);
    expect(repository.projects[0].siteNotes).toBe('Keep my edits');
    openGuestProject(reopened.getState(), 'design');
    expect(reopened.getState().activeProjectId).toBe(personal.id);
    expect(repository.projects).toHaveLength(2);
  });

  it('treats renamed and duplicated examples as independent designs', () => {
    const store = createAppStore(new MemoryRepository());
    const example = store.getState().loadExampleProject();
    const copy = store.getState().duplicateProject(example);
    openGuestProject(store.getState(), 'example');
    expect(store.getState().activeProjectId).toBe(example);
    store.getState().updateProject(example, { name: 'My roofline' });
    openGuestProject(store.getState(), 'example');
    expect(store.getState().projects).toHaveLength(3);
    expect([example, copy]).not.toContain(store.getState().activeProjectId);
  });

  it('opens independent numbered project copies with wiring and layout preserved', () => {
    const repository = new MemoryRepository();
    const store = createAppStore(repository);
    const originalId = store.getState().loadExampleProject();
    const run = store.getState().projects[0].runs[0];
    const diagramPositions = { [`run:${run.id}`]: { x: 12, y: 34 } };
    store.getState().updateProject(originalId, { name: 'Canopy', diagramPositions });
    const copyId = store.getState().duplicateProject(originalId)!;
    expect(copyId).not.toBe(originalId);
    expect(store.getState().activeProjectId).toBe(copyId);
    const copy = repository.projects[1];
    expect(copy).toMatchObject({ name: 'Canopy (Copy)', diagramPositions });
    expect(copy.runs).toEqual(repository.projects[0].runs.map(r => ({ ...r, projectId: copyId })));
    store.getState().updateRun(copyId, run.id, { name: 'Changed' });
    expect(repository.projects[0].runs[0].name).toBe(run.name);
    store.getState().duplicateProject(copyId);
    expect(repository.projects[2].name).toBe('Canopy (Copy 2)');
    expect(store.getState().undo()).toBe(true);
    expect(repository.projects).toHaveLength(2);
    expect(store.getState().activeProjectId).toBe(copyId);
  });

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

  it('clears stale automatic output pins when a run voltage changes', () => {
    const repository = new MemoryRepository();
    const store = createAppStore(repository);
    const projectId = store.getState().createProject();
    const runId = store.getState().addRun(projectId);
    const fiveVoltProduct = store.getState().libraries.leds.find((product) => product.voltage === 5);
    const twelveVoltProduct = store.getState().libraries.leds.find((product) => product.voltage === 12);
    expect(fiveVoltProduct).toBeDefined();
    expect(twelveVoltProduct).toBeDefined();
    store.getState().updateRun(projectId, runId, { ledProductId: fiveVoltProduct?.id });
    store.getState().updateProject(projectId, { autoSupplyPins: { 'voltage:5': { [`run:${runId}`]: 2 } } });

    store.getState().updateRun(projectId, runId, { ledProductId: twelveVoltProduct?.id });

    expect(store.getState().projects[0].autoSupplyPins?.['voltage:5']?.[`run:${runId}`]).toBeUndefined();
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

    const controllerId = store.getState().addProjectController(projectId, { powerDistroInstanceId: distroId, distroOutput: 2 });
    store.getState().updateRun(projectId, runId, { distroInstanceId: distroId, distroOutput: 3 });
    store.getState().deleteProjectDistro(projectId, distroId);
    const project = store.getState().projects[0];
    expect(project.distros).toHaveLength(0);
    expect(project.runs[0].distroInstanceId).toBeUndefined();
    expect(project.runs[0].distroOutput).toBeUndefined();
    expect(project.controllers.find((controller) => controller.id === controllerId)?.powerDistroInstanceId).toBeUndefined();
    expect(project.controllers.find((controller) => controller.id === controllerId)?.distroOutput).toBeUndefined();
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

  it('merges single-field assumption updates without wiping other keys when using the spread pattern', () => {
    const repository = new MemoryRepository();
    const store = createAppStore(repository);
    const projectId = store.getState().createProject();
    const project = () => store.getState().projects[0];

    expect(project().assumptions).toMatchObject({
      ...DEFAULT_ASSUMPTIONS,
      autoDistroEnabled: false,
      autoControllerEnabled: false,
      autoPsuEnabled: false,
      autoStepDown: { enabled: false },
    });

    // Component-level pattern: updateProject shallow-merges the project, so the
    // assumptions object itself must be merged manually before being passed in.
    store.getState().updateProject(projectId, { assumptions: { ...project().assumptions, psuMaxLoadFactor: 0.7 } });
    expect(project().assumptions.psuMaxLoadFactor).toBe(0.7);
    expect(project().assumptions.channelsPerUniverse).toBe(DEFAULT_ASSUMPTIONS.channelsPerUniverse);
    expect(project().assumptions.injectionMode).toBe(DEFAULT_ASSUMPTIONS.injectionMode);
    expect(project().assumptions.voltageDropLimit5V).toBe(DEFAULT_ASSUMPTIONS.voltageDropLimit5V);
    expect(project().assumptions.minFpsWarning).toBe(DEFAULT_ASSUMPTIONS.minFpsWarning);

    // Documenting why the spread is required: a partial assumptions object passed
    // directly replaces the whole key because updateProject is a shallow project merge.
    store.getState().updateProject(projectId, { assumptions: { fuseMultiplier: 1.5 } as CalculationAssumptions });
    expect(project().assumptions.fuseMultiplier).toBe(1.5);
    expect(project().assumptions.psuMaxLoadFactor).toBeUndefined();
    expect(project().assumptions.injectionMode).toBeUndefined();

    // Resetting the entire assumptions object produces a deep copy of the defaults.
    store.getState().updateProject(projectId, { assumptions: { ...DEFAULT_ASSUMPTIONS } });
    expect(project().assumptions).toEqual(DEFAULT_ASSUMPTIONS);
    expect(project().assumptions).not.toBe(DEFAULT_ASSUMPTIONS);
  });

  it('resets only warning/threshold assumption fields while preserving other calculation settings', () => {
    const repository = new MemoryRepository();
    const store = createAppStore(repository);
    const projectId = store.getState().createProject();
    const project = () => store.getState().projects[0];

    // Customize two threshold fields plus several non-threshold calculation settings.
    store.getState().updateProject(projectId, {
      assumptions: {
        ...project().assumptions,
        psuMaxLoadFactor: 0.7,
        voltageDropLimit5V: 0.9,
        injectionMode: 'common_rule',
        commonInjectionPixels5V: 42,
        preferredPsuSeries: 'HLG',
        customInjectionIntervalPixels: 123,
        artNetUniverseIndexing: 'one_based',
      },
    });
    expect(project().assumptions.psuMaxLoadFactor).toBe(0.7);

    // Sidebar "Reset warnings to defaults": patch only the warning/threshold keys.
    store.getState().updateProject(projectId, { assumptions: { ...project().assumptions, ...warningThresholdDefaults(DEFAULT_ASSUMPTIONS) } });
    for (const key of WARNING_THRESHOLD_KEYS) {
      expect(project().assumptions[key], `threshold key ${key} reset to default`).toBe(DEFAULT_ASSUMPTIONS[key]);
    }
    // Everything else in assumptions is preserved.
    expect(project().assumptions.injectionMode).toBe('common_rule');
    expect(project().assumptions.commonInjectionPixels5V).toBe(42);
    expect(project().assumptions.preferredPsuSeries).toBe('HLG');
    expect(project().assumptions.customInjectionIntervalPixels).toBe(123);
    expect(project().assumptions.artNetUniverseIndexing).toBe('one_based');
    expect(project().assumptions.channelsPerUniverse).toBe(DEFAULT_ASSUMPTIONS.channelsPerUniverse);

    // Sidebar "Reset all calculation settings": replace the whole object with defaults.
    store.getState().updateProject(projectId, { assumptions: { ...DEFAULT_ASSUMPTIONS } });
    expect(project().assumptions).toEqual(DEFAULT_ASSUMPTIONS);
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

  it('normalizes explicit run chains through direct overrides, deletion, duplication, and round-trip import', () => {
    const repository = new MemoryRepository();
    const store = createAppStore(repository);
    const projectId = store.getState().createProject({ name: 'Chain lifecycle' });
    const runA = store.getState().addRun(projectId, { name: 'A' });
    const runB = store.getState().addRun(projectId, { name: 'B' });
    const runC = store.getState().addRun(projectId, { name: 'C' });
    const distroId = store.getState().addProjectDistro(projectId, { label: 'Board' });
    const controllerId = store.getState().addProjectController(projectId, { label: 'Controller' });
    const run = (id: string) => store.getState().projects[0].runs.find((candidate) => candidate.id === id)!;

    store.getState().updateRun(projectId, runB, { powerFromRunId: runA, dataFromRunId: runA });
    store.getState().updateRun(projectId, runC, { powerFromRunId: runB });
    expect(run(runB)).toMatchObject({ powerFromRunId: runA, dataFromRunId: runA });
    expect(run(runC).powerFromRunId).toBe(runB);

    store.getState().updateRun(projectId, runB, { distroInstanceId: distroId });
    expect(run(runB).powerFromRunId).toBeUndefined();
    store.getState().updateRun(projectId, runB, { controllerInstanceId: controllerId, controllerPort: 1 });
    expect(run(runB).dataFromRunId).toBeUndefined();

    store.getState().updateRun(projectId, runB, { powerFromRunId: runA, dataFromRunId: runA });
    const exported = store.getState().exportProjectJson(projectId)!;
    const target = createAppStore(new MemoryRepository());
    expect(target.getState().importProjectJson(exported).success).toBe(true);
    const imported = target.getState().projects[0].runs;
    expect(imported.find((candidate) => candidate.id === runB)).toMatchObject({ powerFromRunId: runA, dataFromRunId: runA });
    expect(imported.find((candidate) => candidate.id === runC)?.powerFromRunId).toBe(runB);

    const copyId = store.getState().duplicateRun(projectId, runB)!;
    expect(run(copyId).powerFromRunId).toBeUndefined();
    expect(run(copyId).dataFromRunId).toBeUndefined();

    store.getState().deleteRun(projectId, runA);
    expect(run(runB)).toMatchObject({ powerDisconnected: true, dataDisconnected: true });
    expect(run(runB).powerFromRunId).toBeUndefined();
    expect(run(runB).dataFromRunId).toBeUndefined();
    expect(run(runC).powerFromRunId).toBe(runB);
  });

  it('drops cyclic or conflicting imported chain links instead of preserving or looping on them', () => {
    const source = createAppStore(new MemoryRepository());
    const projectId = source.getState().createProject({ name: 'Invalid chain import' });
    const runA = source.getState().addRun(projectId, { name: 'A' });
    const runB = source.getState().addRun(projectId, { name: 'B' });
    const exported = source.getState().exportProjectJson(projectId)!;
    const payload = JSON.parse(exported);
    payload.runs.find((run: { id: string }) => run.id === runA).powerFromRunId = runB;
    payload.runs.find((run: { id: string }) => run.id === runB).powerFromRunId = runA;
    payload.runs.find((run: { id: string }) => run.id === runA).dataFromRunId = runB;
    payload.runs.find((run: { id: string }) => run.id === runA).controllerInstanceId = 'conflicting-controller';

    const target = createAppStore(new MemoryRepository());
    expect(target.getState().importProjectJson(JSON.stringify(payload)).success).toBe(true);
    const imported = target.getState().projects[0].runs;
    expect(imported.find((run) => run.id === runA)?.powerFromRunId).toBeUndefined();
    expect(imported.find((run) => run.id === runB)?.powerFromRunId).toBeUndefined();
    expect(imported.find((run) => run.id === runA)?.dataFromRunId).toBeUndefined();
  });

  it('clears stale PSU output pins on duplication, chaining, direct disconnects, and PSU deletion', () => {
    const store = createAppStore(new MemoryRepository());
    const projectId = store.getState().createProject({ name: 'PSU output lifecycle' });
    const psuId = store.getState().addProjectPsu(projectId, { outputCount: 6 });
    const distroId = store.getState().addProjectDistro(projectId, { label: 'Board' });
    const controllerId = store.getState().addProjectController(projectId, { label: 'Controller' });
    const runA = store.getState().addRun(projectId, { name: 'A' });
    const runB = store.getState().addRun(projectId, { name: 'B' });
    const project = () => store.getState().projects[0];
    const run = (id: string) => project().runs.find((candidate) => candidate.id === id)!;

    store.getState().updateRun(projectId, runA, { psuInstanceId: psuId, psuOutput: 4 });
    store.getState().updateProjectController(projectId, controllerId, { powerPsuInstanceId: psuId, psuOutput: 2 });
    store.getState().updateProjectDistro(projectId, distroId, { psuInstanceId: psuId, psuOutput: 3 });
    expect(run(runA).psuOutput).toBe(4);
    expect(project().controllers[0].psuOutput).toBe(2);
    expect(project().distros[0].psuOutput).toBe(3);

    const copyId = store.getState().duplicateRun(projectId, runA)!;
    expect(run(copyId).psuInstanceId).toBe(psuId);
    expect(run(copyId).psuOutput).toBeUndefined();

    store.getState().updateRun(projectId, runB, { psuInstanceId: psuId, psuOutput: 5 });
    store.getState().updateRun(projectId, runB, { powerFromRunId: runA });
    expect(run(runB).psuInstanceId).toBeUndefined();
    expect(run(runB).psuOutput).toBeUndefined();

    store.getState().updateRun(projectId, runA, { powerDisconnected: true, psuInstanceId: undefined, distroInstanceId: undefined });
    expect(run(runA).psuOutput).toBeUndefined();

    store.getState().updateProjectPsu(projectId, psuId, { label: 'Renamed supply' });
    expect(project().controllers[0].psuOutput).toBe(2);
    expect(project().distros[0].psuOutput).toBe(3);

    store.getState().updateRun(projectId, runA, { psuInstanceId: psuId, psuOutput: 4, powerDisconnected: undefined });
    store.getState().deleteProjectPsu(projectId, psuId);
    expect(run(runA)).toMatchObject({ psuInstanceId: undefined, psuOutput: undefined });
    expect(project().controllers[0]).toMatchObject({ powerPsuInstanceId: undefined, psuOutput: undefined });
    expect(project().distros[0]).toMatchObject({ psuInstanceId: undefined, psuOutput: undefined });
  });

  it('undoes and redoes cross-tab workspace edits while preserving navigation context', () => {
    const repository = new MemoryRepository();
    const store = createAppStore(repository);
    const projectId = store.getState().createProject({ name: 'History' });
    const runId = store.getState().addRun(projectId, { name: 'Roofline' });
    store.getState().addCustomBomLine(projectId, { item: 'Lift', quantity: 1 });
    store.getState().setActiveTab('power');
    store.getState().setActiveTab('bom');
    store.getState().setSelectedRunId(runId);

    expect(store.getState().undo()).toBe(true);
    let state = store.getState();
    expect(state.projects[0].customBomLines).toHaveLength(0);
    expect(state.activeTab).toBe('bom');
    expect(state.selectedRunId).toBe(runId);
    expect(repository.projects[0].customBomLines).toHaveLength(0);

    expect(store.getState().undo()).toBe(true);
    state = store.getState();
    expect(state.projects[0].runs).toHaveLength(0);
    expect(state.selectedRunId).toBeUndefined();

    expect(store.getState().redo()).toBe(true);
    expect(store.getState().redo()).toBe(true);
    state = store.getState();
    expect(state.projects[0].runs[0].id).toBe(runId);
    expect(state.projects[0].customBomLines[0].item).toBe('Lift');
    expect(repository.projects).toEqual(state.projects);
    expect(repository.libraries).toEqual(state.libraries);
    expect(repository.prefs).toMatchObject({ theme: state.theme, unitSystem: state.unitSystem, activeProjectId: state.activeProjectId });

    const reloaded = createAppStore(repository);
    expect(reloaded.getState().projects).toEqual(state.projects);
    expect(reloaded.getState().canUndo).toBe(false);
    expect(reloaded.getState().canRedo).toBe(false);
  });

  it('keeps redo after semantic no-ops and navigation but clears it after a new edit', () => {
    const store = createAppStore(new MemoryRepository());
    const projectId = store.getState().createProject({ name: 'Branch' });
    store.getState().addCustomBomLine(projectId, { item: 'Lift' });
    const originalName = store.getState().projects[0].name;

    expect(store.getState().undo()).toBe(true);
    expect(store.getState().canRedo).toBe(true);
    store.getState().updateProject(projectId, { name: originalName });
    store.getState().setActiveTab('power');
    expect(store.getState().canRedo).toBe(true);

    expect(store.getState().redo()).toBe(true);
    expect(store.getState().undo()).toBe(true);
    store.getState().updateProject(projectId, { name: 'New branch' });
    expect(store.getState().canRedo).toBe(false);
    expect(store.getState().undo()).toBe(true);
    while (store.getState().undo()) {
      // Drain the remaining bounded session history.
    }
    expect(store.getState().undo()).toBe(false);
  });

  it('restores a deleted project as active and restores workspaces through undo', () => {
    const repository = new MemoryRepository();
    const store = createAppStore(repository);
    const projectId = store.getState().createProject({ name: 'Only project' });
    store.getState().deleteProject(projectId);
    expect(store.getState().projects).toHaveLength(0);
    expect(store.getState().undo()).toBe(true);
    expect(store.getState().projects[0].id).toBe(projectId);
    expect(store.getState().activeProjectId).toBe(projectId);

    const current = {
      projects: store.getState().projects,
      libraries: store.getState().libraries,
      theme: store.getState().theme,
      unitSystem: store.getState().unitSystem,
      activeProjectId: store.getState().activeProjectId,
    } as const;
    const replacementProject = { ...structuredClone(store.getState().projects[0]), id: 'replacement', name: 'Replacement' };
    const replacementLibraries = structuredClone(store.getState().libraries);
    replacementLibraries.leds = replacementLibraries.leds.slice(1);
    store.getState().restoreWorkspace({
      projects: [replacementProject],
      libraries: replacementLibraries,
      theme: 'light',
      unitSystem: 'metric',
      activeProjectId: 'missing-project',
    });
    expect(store.getState().projects[0].id).toBe('replacement');
    expect(store.getState().activeProjectId).toBe('replacement');
    expect(store.getState().theme).toBe('light');
    expect(store.getState().unitSystem).toBe('metric');
    expect(store.getState().activeTab).toBe('setup');

    expect(store.getState().undo()).toBe(true);
    expect(store.getState().projects).toEqual(current.projects);
    expect(store.getState().libraries).toEqual(current.libraries);
    expect(store.getState().theme).toBe(current.theme);
    expect(store.getState().unitSystem).toBe(current.unitSystem);
    expect(store.getState().activeProjectId).toBe(projectId);

    const persistedProjects = structuredClone(repository.projects);
    const persistedLibraries = structuredClone(repository.libraries);
    const persistedPrefs = { ...repository.prefs };
    store.getState().clearHistory();
    expect(store.getState().canUndo).toBe(false);
    expect(store.getState().canRedo).toBe(false);
    expect(repository.projects).toEqual(persistedProjects);
    expect(repository.libraries).toEqual(persistedLibraries);
    expect(repository.prefs).toEqual(persistedPrefs);
  });

  it('folds measured drop geometry into the original edit and protects later manual positions', () => {
    const store = createAppStore(new MemoryRepository());
    const projectId = store.getState().createProject({ name: 'Drops' });
    store.getState().clearHistory();
    const estimated = { x: 100, y: 80 };
    const measured = { x: 120, y: 96 };
    let runId = '';
    store.getState().batchEdits(() => {
      runId = store.getState().addRun(projectId, { name: 'Dropped run' });
      const positionKey = `run:${runId}`;
      store.getState().updateProject(projectId, { diagramPositions: { [positionKey]: estimated } });
    });
    const positionKey = `run:${runId}`;
    store.getState().updateProject(projectId, { name: 'Later edit' });

    expect(store.getState().undo()).toBe(true);
    store.getState().settleDiagramDrop(projectId, { [positionKey]: { expected: estimated, position: measured } });
    expect(store.getState().projects[0].diagramPositions?.[positionKey]).toBe(measured);
    expect(store.getState().canRedo).toBe(true);
    expect(store.getState().redo()).toBe(true);
    expect(store.getState().projects[0].name).toBe('Later edit');
    expect(store.getState().projects[0].diagramPositions?.[positionKey]).toBe(measured);

    expect(store.getState().undo()).toBe(true);
    expect(store.getState().undo()).toBe(true);
    expect(store.getState().projects[0].runs.some((run) => run.id === runId)).toBe(false);
    expect(store.getState().projects[0].diagramPositions?.[positionKey]).toBeUndefined();
    expect(store.getState().redo()).toBe(true);
    expect(store.getState().projects[0].runs[0].id).toBe(runId);
    expect(store.getState().projects[0].diagramPositions?.[positionKey]).toBe(measured);

    const manual = { x: measured.x + 30, y: measured.y + 10 };
    store.getState().updateProject(projectId, { diagramPositions: { [positionKey]: manual } });
    store.getState().settleDiagramDrop(projectId, { [positionKey]: { expected: estimated, position: { x: 1, y: 1 } } });
    expect(store.getState().projects[0].diagramPositions?.[positionKey]).toBe(manual);
  });

  it('bounds session history to one hundred workspace edits', () => {
    const store = createAppStore(new MemoryRepository());
    const projectId = store.getState().createProject({ name: 'Bounded' });
    store.getState().clearHistory();
    for (let index = 0; index < 101; index += 1) {
      store.getState().updateProject(projectId, { name: `Edit ${index}` });
    }
    let undos = 0;
    while (store.getState().undo()) undos += 1;
    expect(undos).toBe(100);
    expect(store.getState().canUndo).toBe(false);
    expect(store.getState().projects[0].name).toBe('Edit 0');
  });
});
