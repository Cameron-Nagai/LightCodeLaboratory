import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalStorageRepository } from '../repository';
import { createExampleProject } from '../exampleProject';
import { createSeedLibraries } from '../seedLibraries';

function installLocalStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  const localStorage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
    clear: () => data.clear(),
    key: (index: number) => [...data.keys()][index] ?? null,
    get length() { return data.size; },
  };
  vi.stubGlobal('window', { localStorage });
  return data;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('LocalStorageRepository', () => {
  it('falls back to seed libraries when storage is missing or corrupted', () => {
    installLocalStorage({ 'led-install-planner:libraries': '{broken json' });
    const repository = new LocalStorageRepository();
    expect(repository.loadLibraries()).toEqual(createSeedLibraries());
  });

  it('falls back to empty projects and default preferences on corrupted JSON', () => {
    installLocalStorage({
      'led-install-planner:projects': 'not json',
      'led-install-planner:ui-prefs': '{"theme":"purple"}',
    });
    const repository = new LocalStorageRepository();
    expect(repository.loadProjects()).toEqual([]);
    expect(repository.loadUiPrefs()).toEqual({ theme: 'dark', unitSystem: 'imperial' });
  });

  it('round-trips projects, libraries, and UI preferences', () => {
    installLocalStorage();
    const repository = new LocalStorageRepository();
    const libraries = createSeedLibraries();
    repository.saveLibraries(libraries);
    repository.saveUiPrefs({ theme: 'light', unitSystem: 'metric', activeProjectId: 'p1' });
    expect(repository.loadLibraries()).toEqual(libraries);
    expect(repository.loadUiPrefs()).toEqual({ theme: 'light', unitSystem: 'metric', activeProjectId: 'p1' });
  });

  it('adds the GS8208 seed product to existing libraries only once', () => {
    const existing = createSeedLibraries();
    existing.leds = existing.leds.filter((product) => product.id !== 'led-gs8208-12v-60-dual-data-strip');
    existing.leds.push({ ...existing.leds[0], id: 'custom-test-led', name: 'Custom Test LED', isCustom: true });
    installLocalStorage({ 'led-install-planner:libraries': JSON.stringify(existing) });
    const repository = new LocalStorageRepository();

    const migrated = repository.loadLibraries();
    expect(migrated.leds.some((product) => product.id === 'led-gs8208-12v-60-dual-data-strip')).toBe(true);
    expect(migrated.leds.some((product) => product.id === 'custom-test-led')).toBe(true);

    repository.saveLibraries({ ...migrated, leds: migrated.leds.filter((product) => product.id !== 'led-gs8208-12v-60-dual-data-strip') });
    expect(repository.loadLibraries().leds.some((product) => product.id === 'led-gs8208-12v-60-dual-data-strip')).toBe(false);
  });

  it('adds the seed distros to existing libraries only once and keeps custom distros', () => {
    const existing = createSeedLibraries();
    const customDistro = { ...existing.distros[0], id: 'custom-test-distro', name: 'Custom Test Distro', isCustom: true };
    existing.distros = [customDistro];
    installLocalStorage({ 'led-install-planner:libraries': JSON.stringify(existing) });
    const repository = new LocalStorageRepository();

    const migrated = repository.loadLibraries();
    expect(migrated.distros.some((product) => product.id === 'distro-quinled-dig-octa-power-5')).toBe(true);
    expect(migrated.distros.some((product) => product.id === 'distro-quinled-dig-octa-power-7')).toBe(true);
    expect(migrated.distros.some((product) => product.id === 'custom-test-distro')).toBe(true);
    expect(migrated.distros.filter((product) => product.id === 'distro-quinled-dig-octa-power-5')).toHaveLength(1);

    repository.saveLibraries({ ...migrated, distros: migrated.distros.filter((product) => product.id !== 'distro-quinled-dig-octa-power-5') });
    expect(repository.loadLibraries().distros.some((product) => product.id === 'distro-quinled-dig-octa-power-5')).toBe(false);
  });

  it('tolerates persisted libraries saved before the distro category existed', () => {
    const existing = createSeedLibraries() as Partial<ReturnType<typeof createSeedLibraries>>;
    delete existing.distros;
    installLocalStorage({ 'led-install-planner:libraries': JSON.stringify(existing) });
    const repository = new LocalStorageRepository();

    const migrated = repository.loadLibraries();
    expect(migrated.distros.some((product) => product.id === 'distro-quinled-dig-octa-power-5')).toBe(true);
    expect(migrated.distros.some((product) => product.id === 'distro-quinled-dig-octa-power-7')).toBe(true);
  });

  it('loads projects saved before PSU instances and distros existed', () => {
    const project = createExampleProject() as unknown as Record<string, unknown>;
    delete project.psus;
    delete project.distros;
    installLocalStorage({ 'led-install-planner:projects': JSON.stringify([project]) });
    const repository = new LocalStorageRepository();
    const loaded = repository.loadProjects();
    expect(loaded).toHaveLength(1);
    expect(loaded[0].psus).toEqual([]);
    expect(loaded[0].distros).toEqual([]);
    expect(loaded[0].runs.length).toBeGreaterThan(0);
  });

  it('merges newly seeded controllers, receivers, and power supplies into older persisted libraries', () => {
    const existing = createSeedLibraries();
    existing.controllers = existing.controllers.filter((product) => !product.id.includes('mk3'));
    existing.powerSupplies = existing.powerSupplies.filter((product) => product.id !== 'psu-led-drj-300-12');
    existing.receivers = [];
    existing.controllers.push({ ...existing.controllers[0], id: 'custom-test-controller', name: 'Custom Test Controller', isCustom: true });
    installLocalStorage({ 'led-install-planner:libraries': JSON.stringify(existing) });
    const repository = new LocalStorageRepository();

    const migrated = repository.loadLibraries();
    expect(migrated.controllers.some((product) => product.id === 'ctrl-advatek-pixlite-t8-s-mk3')).toBe(true);
    expect(migrated.powerSupplies.some((product) => product.id === 'psu-led-drj-300-12')).toBe(true);
    expect(migrated.receivers.some((product) => product.id === 'rcvr-advatek-pixlite-r1f-s')).toBe(true);
    expect(migrated.controllers.some((product) => product.id === 'custom-test-controller')).toBe(true);
  });

  it('merges community controller database entries and backfills manufacturer brands', () => {
    const existing = createSeedLibraries();
    existing.controllers = existing.controllers
      .filter((product) => !product.id.startsWith('ctrl-sheet-'))
      .map((product) => {
        const { manufacturer: _manufacturer, ...rest } = product;
        return rest;
      });
    const custom = { ...existing.controllers[0], id: 'custom-brandless', name: 'My Custom Board', isCustom: true, manufacturer: 'MyBrand' };
    existing.controllers.push(custom);
    installLocalStorage({ 'led-install-planner:libraries': JSON.stringify(existing), 'led-install-planner:library-migration-version': '4' });
    const repository = new LocalStorageRepository();

    const migrated = repository.loadLibraries();
    expect(migrated.controllers.some((product) => product.id === 'ctrl-sheet-quinled-dig-octa')).toBe(true);
    const digQuad = migrated.controllers.find((product) => product.id === 'ctrl-quinled-dig-quad');
    expect(digQuad?.manufacturer).toBe('QuinLED');
    const customAfter = migrated.controllers.find((product) => product.id === 'custom-brandless');
    expect(customAfter?.manufacturer).toBe('MyBrand');

    // Running again does not duplicate sheet entries.
    const again = repository.loadLibraries();
    expect(again.controllers.filter((product) => product.id === 'ctrl-sheet-quinled-dig-octa')).toHaveLength(1);
  });
});
