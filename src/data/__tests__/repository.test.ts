import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalStorageRepository, memoryRepository, normalizeImportedLibraries, withDinRailFusedDistros, withMk2Receiver, withStockCatalogAdditions } from '../repository';
import { createExampleProject } from '../exampleProject';
import { createSeedLibraries } from '../seedLibraries';
import { SEED_DIN_RAIL_DISTROS } from '../dinRailDistroTemplates';
import { librariesSchema } from '../../types/schemas';
import type { DistroProduct } from '../../types/models';

it('corrects the legacy LC8823 preset only for the stock rating', () => {
  const libraries = createSeedLibraries();
  const strip = libraries.leds.find((led) => led.chip === 'LC8823')!;
  const legacy = { ...strip, wattagePresetId: 'ws2816-5v-std' };
  const refresh = (led: typeof legacy) => withStockCatalogAdditions({ ...libraries, leds: [led] }).leds[0];
  expect(refresh(legacy)).toEqual(strip);
  expect(refresh({ ...legacy, isCustom: true }).wattagePresetId).toBe(legacy.wattagePresetId);
  expect(refresh({ ...legacy, maxWattsPerUnit: 15 }).wattagePresetId).toBe(legacy.wattagePresetId);
});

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

  it('refreshes old Advatek estimates and fuse notes in local, cloud and imported catalogs only once', () => {
    const existing = createSeedLibraries();
    const a4 = existing.controllers.find(c => c.id === 'ctrl-advatek-pixlite-a4-s-mk3')!;
    const plug = existing.controllers.find(c => c.id === 'ctrl-sheet-advatek-pixlite-16-plug-and-play-mk2')!;
    const r4d = existing.receivers.find(r => r.id === 'rcvr-advatek-pixlite-r4d-s')!;
    a4.price = 649;
    a4.notes = '24 universes; expanded mode doubles DATA outputs to 8 at 510 px each but physical power outputs do not increase (four total). Powered pixel outputs use smart electronic fusing; planning limit 7A/output and 28A total; 5-24V DC input. Verify against datasheet';
    plug.price = 500;
    plug.notes = undefined;
    r4d.notes = 'Four-output data-only differential receiver with 4 powered connectors (6 A continuous each, 24 A total), 510 RGB pixels per output; compatible with T8-S Mk3 expanded mode only (requires full-width transmitter output); verify against datasheet';
    installLocalStorage({
      'led-install-planner:libraries': JSON.stringify(existing),
      'led-install-planner:library-migration-version': '18',
    });
    const repository = new LocalStorageRepository();
    for (const catalog of [repository.loadLibraries(), repository.loadLibraries(), memoryRepository({ libraries: existing }).loadLibraries(), normalizeImportedLibraries(existing)]) {
      const updated = catalog.controllers.find(c => c.id === a4.id)!;
      expect(updated).toMatchObject({ price: 715, notes: expect.stringContaining('PIXA4S3CC') });
      expect(catalog.controllers.find(c => c.id === plug.id)).toMatchObject({ price: 1299, notes: expect.stringContaining('Discontinued') });
      expect(catalog.receivers.find(r => r.id === r4d.id)?.notes).toContain('7.5 A mini-blade');
      updated.price = 649;
      expect(withStockCatalogAdditions(catalog)).toBe(catalog);
    }
    expect(a4.price).toBe(649);
  });

  it('refreshes stale Mk2 power notes and supplier links without changing independent user edits', () => {
    const existing = createSeedLibraries();
    const standard = existing.receivers.find(r => r.id === 'rcvr-advatek-pixlite-mk2-long-range-receiver')!;
    const isolated = existing.receivers.find(r => r.id === 'rcvr-advatek-pixlite-mk2-isolated-receiver')!;
    standard.notes = 'Shop spare';
    standard.supplierLink = 'https://www.advateklights.com/pixlite-16-mk2-long-range-control-board';
    isolated.notes = 'Isolated receiver for the PixLite 16 Long Range Mk2 transmitter; 1020 px per output in normal mode, 510 px per output in expanded mode; price unknown — confirm current pricing before ordering; verify against datasheet';
    isolated.supplierLink = 'https://example.com/my-supplier';
    isolated.price = 90;
    installLocalStorage({
      'led-install-planner:libraries': JSON.stringify(existing),
      'led-install-planner:library-migration-version': '20',
    });
    for (const catalog of [new LocalStorageRepository().loadLibraries(), memoryRepository({ libraries: existing }).loadLibraries(), normalizeImportedLibraries(existing)]) {
      expect(catalog.receivers.find(r => r.id === standard.id)).toMatchObject({ notes: 'Shop spare', supplierLink: expect.stringContaining('products/t16-long-range') });
      expect(catalog.receivers.find(r => r.id === isolated.id)).toMatchObject({ price: 90, supplierLink: isolated.supplierLink, notes: expect.stringContaining('7.5 A each, 15 A total') });
      expect(withStockCatalogAdditions(catalog)).toBe(catalog);
    }
  });

  it('adds missing PixLite grounds to v21, cloud and imported libraries without replacing receiver edits', () => {
    const existing = createSeedLibraries();
    const board = existing.receivers.find(r => r.id === 'rcvr-advatek-pixlite-mk2-isolated-receiver')!;
    const custom = existing.receivers.find(r => r.id === 'rcvr-advatek-pixlite-r1f-s')!;
    const edited = existing.receivers.find(r => r.id === 'rcvr-advatek-pixlite-r2f-s')!;
    delete board.pixelGroundPorts;
    board.notes = 'Front truss';
    board.price = 87;
    delete custom.pixelGroundPorts;
    custom.isCustom = true;
    edited.pixelGroundPorts = 1;
    installLocalStorage({
      'led-install-planner:libraries': JSON.stringify(existing),
      'led-install-planner:library-migration-version': '21',
    });
    const local = new LocalStorageRepository();
    for (const catalog of [local.loadLibraries(), local.loadLibraries(), memoryRepository({ libraries: existing }).loadLibraries(), normalizeImportedLibraries(existing)]) {
      expect(catalog.receivers.find(r => r.id === board.id)).toEqual({ ...board, pixelGroundPorts: 2 });
      expect(catalog.receivers.find(r => r.id === edited.id)).toEqual(edited);
      expect(catalog.receivers.find(r => r.id === custom.id)).toEqual(custom);
      expect(withStockCatalogAdditions(catalog)).toBe(catalog);
    }
  });

  it('leaves edited Advatek prices, custom items, user notes and deleted models alone', () => {
    const existing = createSeedLibraries();
    const a4 = existing.controllers.find(c => c.id === 'ctrl-advatek-pixlite-a4-s-mk3')!;
    const plug = existing.controllers.find(c => c.id === 'ctrl-sheet-advatek-pixlite-16-plug-and-play-mk2')!;
    const r2f = existing.receivers.find(r => r.id === 'rcvr-advatek-pixlite-r2f-s')!;
    existing.controllers = [{ ...a4, notes: undefined, price: 570 }, { ...plug, notes: undefined, isCustom: true, price: 500 }];
    existing.receivers = [{ ...r2f, notes: 'Installed by the stage door' }];
    const cloud = memoryRepository({ libraries: existing }).loadLibraries();
    for (const catalog of [cloud, normalizeImportedLibraries(existing)]) {
      expect(catalog.controllers.map(c => c.price)).toEqual([570, 500]);
      expect(catalog.controllers[1]).toEqual(existing.controllers[1]);
      expect(catalog.receivers).toEqual(existing.receivers);
    }
  });

  it('backfills missing PixLite RGBW limits and the old Rugged kit price without resetting user values', () => {
    const existing = createSeedLibraries();
    const rugged = existing.controllers.find(c => c.id === 'ctrl-advatek-pixlite-4-rugged')!;
    const a4 = existing.controllers.find(c => c.id === 'ctrl-advatek-pixlite-a4-s-mk3')!;
    const r1f = existing.receivers.find(r => r.id === 'rcvr-advatek-pixlite-r1f-s')!;
    const r4d = existing.receivers.find(r => r.id === 'rcvr-advatek-pixlite-r4d-s')!;
    delete rugged.maxRgbwPixelsPerPort;
    rugged.price = 145;
    rugged.notes = '4 powered fused pixel outputs, 680 px each (2720 total); expanded mode doubles DATA outputs to 8 at 340 px each but physical power outputs do not increase (four total). Stock 5A fuse planning limit per output, 30A total; hardware supports 7.5A/output only with correctly sized fuses and wiring per the manual. 5V/12V operation. Manuals: https://www.advateklighting.com/downloads/user-manuals';
    delete a4.maxRgbwPixelsPerPort;
    a4.price = 649; // Switched back to the standard model after v19.
    delete r1f.maxRgbwPixelsPerOutput;
    r1f.notes = 'Front of house';
    r4d.maxRgbwPixelsPerOutput = 300;
    installLocalStorage({
      'led-install-planner:libraries': JSON.stringify(existing),
      'led-install-planner:library-migration-version': '19',
    });
    const repository = new LocalStorageRepository();
    for (const catalog of [repository.loadLibraries(), repository.loadLibraries(), memoryRepository({ libraries: existing }).loadLibraries(), normalizeImportedLibraries(existing)]) {
      expect(catalog.controllers.find(c => c.id === rugged.id)).toMatchObject({ price: 549, maxRgbwPixelsPerPort: 512, notes: expect.stringContaining('PIX4MKIIRUGKITCC') });
      expect(catalog.controllers.find(c => c.id === a4.id)).toMatchObject({ price: 649, maxRgbwPixelsPerPort: 768 });
      expect(catalog.receivers.find(r => r.id === r1f.id)).toMatchObject({ notes: 'Front of house', maxRgbwPixelsPerOutput: 768 });
      expect(catalog.receivers.find(r => r.id === r4d.id)).toEqual(r4d);
    }
    rugged.price = 175;
    expect(withStockCatalogAdditions(existing).controllers.find(c => c.id === rugged.id)?.price).toBe(175);
    rugged.isCustom = true;
    expect(withStockCatalogAdditions(existing).controllers.find(c => c.id === rugged.id)).toEqual(rugged);
  });

  it('calibrates legacy stock strips across local, cloud and imported libraries without replacing custom values', () => {
    const existing = createSeedLibraries();
    const stock = { ...existing.leds[0], stripCopperOz: undefined, stripResistanceOhmsPerMeter: 0.02, pricePerReelOrUnit: 42 };
    const grouped = { ...existing.leds.find(led => led.id === 'led-ws2811-12v-60led-20px-strip')!,
      stripCopperOz: undefined, stripResistanceOhmsPerMeter: 0.018 };
    const edited = { ...existing.leds[1], stripCopperOz: undefined, stripResistanceOhmsPerMeter: 0.155 };
    const custom = { ...stock, id: 'custom-strip', isCustom: true };
    const manual = { ...existing.leds.find(led => led.chip === 'GS8208')!, stripCopperOz: 'custom' as const, stripResistanceOhmsPerMeter: 0.02 };
    existing.leds = [stock, grouped, edited, custom, manual];
    installLocalStorage({
      'led-install-planner:libraries': JSON.stringify(existing),
      'led-install-planner:library-migration-version': '17',
    });
    const repository = new LocalStorageRepository();
    for (const catalog of [repository.loadLibraries(), repository.loadLibraries(), memoryRepository({ libraries: existing }).loadLibraries(), normalizeImportedLibraries(existing)]) {
      expect(catalog.leds[0]).toMatchObject({ stripCopperOz: 3, stripResistanceOhmsPerMeter: 0.325, pricePerReelOrUnit: 42 });
      expect(catalog.leds[1]).toMatchObject({ stripCopperOz: 3, stripResistanceOhmsPerMeter: 0.325 });
      expect(catalog.leds.slice(2, 5)).toEqual([edited, custom, manual]);
    }
  });

  it('completes older DRJ catalogs without duplicating a user-supplied 24V model', () => {
    const existing = createSeedLibraries();
    existing.powerSupplies = existing.powerSupplies.filter(p => p.modelNumber !== 'LED-DRJ-300-24');
    installLocalStorage({
      'led-install-planner:libraries': JSON.stringify(existing),
      'led-install-planner:library-migration-version': '16',
    });
    for (const catalog of [new LocalStorageRepository().loadLibraries(), normalizeImportedLibraries(existing), withStockCatalogAdditions(existing)]) {
      expect(catalog.powerSupplies.filter(p => p.modelNumber === 'LED-DRJ-300-24')).toMatchObject([
        { manufacturer: 'American Lighting', voltage: 24, wattage: 300, efficiency: 0.88 },
      ]);
    }
    const custom = { ...existing.powerSupplies[0], id: 'my-driver', modelNumber: 'LED-DRJ-300-24', price: 123, isCustom: true };
    existing.powerSupplies.push(custom);
    expect(withStockCatalogAdditions(existing).powerSupplies).toEqual(existing.powerSupplies);
  });

  it('adds the 48V HLG range once to v15 stock libraries and keeps edits and unrelated deletions', () => {
    const existing = createSeedLibraries();
    const edited = { ...existing.powerSupplies.find(p => p.modelNumber === 'HLG-600H-48')!, price: 175 };
    existing.powerSupplies = [existing.powerSupplies[0], edited];
    installLocalStorage({
      'led-install-planner:libraries': JSON.stringify(existing),
      'led-install-planner:library-migration-version': '15',
    });
    const repository = new LocalStorageRepository();
    for (const libraries of [repository.loadLibraries(), normalizeImportedLibraries(existing), memoryRepository({ libraries: existing }).loadLibraries()]) {
      expect(libraries.powerSupplies).toHaveLength(12);
      expect(libraries.powerSupplies.find(p => p.id === edited.id)).toEqual(edited);
      expect(libraries.powerSupplies.find(p => p.modelNumber === 'HLG-100H-48')).toMatchObject({ voltage: 48, wattage: 96 });
    }
    repository.saveLibraries(existing);
    expect(repository.loadLibraries().powerSupplies).toEqual(existing.powerSupplies);
  });

  it('adds SK6809 to v14 libraries without restoring other deleted LED products', () => {
    const existing = createSeedLibraries();
    existing.leds = existing.leds.slice(0, 1);
    installLocalStorage({
      'led-install-planner:libraries': JSON.stringify(existing),
      'led-install-planner:library-migration-version': '14',
    });
    const repository = new LocalStorageRepository();
    const { leds } = repository.loadLibraries();
    expect(leds).toHaveLength(2);
    expect(leds[1]).toMatchObject({ chip: 'SK6809', voltage: 12, colorOrder: 'RGB', channelsPerPixel: 3,
      pixelsPerUnit: 60, ledsPerPixel: 1, unitMode: 'per_meter', maxWattsPerUnit: 18 });
    repository.saveLibraries(existing);
    expect(repository.loadLibraries().leds).toHaveLength(1);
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

  it('migration v7 corrects T8/T16X receiver compatibility and outdated default notes, preserving user edits', () => {
    const existing = createSeedLibraries();
    const OLD_T8_NOTES = '96 universes; long-range transmitter: 8 RJ45 outputs feed R2F-S receivers in normal mode (16 x 1020 px) or R4D-S receivers in expanded mode (32 x 510 px), up to 300m away; receivers required and powered locally; R1F-S is not supported; verify against datasheet';
    const OLD_R1F_NOTES = 'Slimline single-output receiver; 5-48V input; pairs with T16X-S Mk3 transmitters (not compatible with T8-S Mk3); verify against datasheet';
    // simulate a v6 library: stale longRange capabilities and notes, plus user edits
    existing.controllers = existing.controllers.map((controller) => {
      if (controller.id === 'ctrl-advatek-pixlite-t8-s-mk3') {
        return { ...controller, price: 999, maxPixelsTotal: 12345, notes: OLD_T8_NOTES, longRange: { maxReceivers: 8, receiverProductIds: ['rcvr-advatek-pixlite-r2f-s'], expandedReceiverProductIds: ['rcvr-advatek-pixlite-r4d-s'] } };
      }
      if (controller.id === 'ctrl-advatek-pixlite-t16x-s-mk3') {
        return { ...controller, notes: 'My custom install notes', longRange: { maxReceivers: 16, receiverProductIds: ['rcvr-advatek-pixlite-r1f-s', 'rcvr-advatek-pixlite-r2f-s'] } };
      }
      return controller;
    });
    existing.receivers = existing.receivers
      .filter((receiver) => receiver.id !== 'rcvr-advatek-pixlite-mk2-isolated-receiver' && receiver.id !== 'rcvr-advatek-pixlite-r1f-s')
      .map((receiver) => {
        if (receiver.id === 'rcvr-advatek-pixlite-r1f-s') return { ...receiver, notes: OLD_R1F_NOTES };
        if (receiver.id === 'rcvr-advatek-pixlite-r2f-s') return { ...receiver, notes: 'Custom R2F note' };
        return receiver;
      });
    installLocalStorage({
      'led-install-planner:libraries': JSON.stringify(existing),
      'led-install-planner:library-migration-version': '6',
    });
    const migrated = new LocalStorageRepository().loadLibraries();

    const seeds = createSeedLibraries();
    const seedT8 = seeds.controllers.find((c) => c.id === 'ctrl-advatek-pixlite-t8-s-mk3')!;
    const t8 = migrated.controllers.find((c) => c.id === 'ctrl-advatek-pixlite-t8-s-mk3')!;
    const t16x = migrated.controllers.find((c) => c.id === 'ctrl-advatek-pixlite-t16x-s-mk3')!;

    // capability fields corrected from seed
    expect(t8.longRange?.receiverProductIds).toEqual(['rcvr-advatek-pixlite-r2f-s', 'rcvr-advatek-pixlite-r1f-s']);
    expect(t16x.longRange?.receiverProductIds).toEqual(['rcvr-advatek-pixlite-r1f-s']);
    expect(t16x.longRange?.expandedReceiverProductIds).toEqual(['rcvr-advatek-pixlite-r1f-s', 'rcvr-advatek-pixlite-r2f-s']);
    // user pricing/custom notes and edited capacities preserved
    expect(t8.price).toBe(999);
    expect(t8.maxPixelsTotal).toBe(12345);
    expect(t16x.notes).toBe('My custom install notes');
    // outdated default notes refreshed to the new seed text
    expect(t8.notes).toBe(seedT8.notes);
    const r1f = migrated.receivers.find((r) => r.id === 'rcvr-advatek-pixlite-r1f-s')!;
    expect(r1f.notes).toBe(seeds.receivers.find((r) => r.id === 'rcvr-advatek-pixlite-r1f-s')!.notes);
    expect(r1f.notes).not.toBe(OLD_R1F_NOTES);
    // custom receiver notes preserved
    expect(migrated.receivers.find((r) => r.id === 'rcvr-advatek-pixlite-r2f-s')?.notes).toBe('Custom R2F note');
    // missing Mk3 receiver products are backfilled with corrected seed notes
    expect(migrated.receivers.some((r) => r.id === 'rcvr-advatek-pixlite-r1f-s')).toBe(true);
    // unrelated deleted receiver models are NOT restored
    expect(migrated.receivers.some((r) => r.id === 'rcvr-advatek-pixlite-mk2-isolated-receiver')).toBe(false);
    // the standard Mk2 receiver IS backfilled when its sender is present (targeted capability refresh)
    expect(migrated.receivers.some((r) => r.id === 'rcvr-advatek-pixlite-mk2-long-range-receiver')).toBe(true);
    // unrelated controller hardware is untouched entirely
    const seedMk2 = seeds.controllers.find((c) => c.id === 'ctrl-sheet-advatek-pixlite-16-long-range-mk2')!;
    expect(migrated.controllers.find((c) => c.id === seedMk2.id)).toEqual(seedMk2);
    // migration version advanced
    expect(migrated.controllers.find((c) => c.id === 'ctrl-advatek-pixlite-t8-s-mk3')?.longRange?.maxReceivers).toBe(seedT8.longRange?.maxReceivers);
  });

  it('migration v8 adds differential pair counts and refreshes pair-count notes, preserving user edits', () => {
    const existing = createSeedLibraries();
    // simulate a v7 library: correct compatibility lists, v7-era notes, no pair counts
    const V7_T8_NOTES = '96 universes; long-range transmitter: 8 RJ45 outputs feed receivers up to 300m away; receivers required and powered locally. Normal mode (16 x 1020 px): R2F-S (2 data+clock outputs per RJ45) or R1F-S in its limited pinout (2 data-only outputs, no clock). Expanded mode (32 x 510 px): R4D-S only (4 data-only outputs per RJ45); verify against datasheet';
    const V7_R1F_NOTES = 'Slimline single-output receiver; 5-48V input. On T16X-S Mk3: 1 output in both modes. On T8-S Mk3 normal mode: limited pinout — 2 data-only outputs (no clock) using the expanded pinout with sender Expanded Mode OFF; verify against datasheet';
    existing.controllers = existing.controllers.map((controller) => {
      if (!controller.longRange) return controller;
      const { differentialPairsPerPort: _dropped, ...rest } = controller.longRange as typeof controller.longRange & { differentialPairsPerPort?: 2 | 4 };
      if (controller.id === 'ctrl-advatek-pixlite-t8-s-mk3') return { ...controller, notes: V7_T8_NOTES, longRange: rest };
      if (controller.id === 'ctrl-advatek-pixlite-t16x-s-mk3') return { ...controller, notes: 'custom T16X notes', longRange: rest };
      return { ...controller, longRange: rest };
    });
    existing.receivers = existing.receivers.map((receiver) => receiver.id === 'rcvr-advatek-pixlite-r1f-s' ? { ...receiver, notes: V7_R1F_NOTES } : receiver);
    installLocalStorage({
      'led-install-planner:libraries': JSON.stringify(existing),
      'led-install-planner:library-migration-version': '7',
    });
    const migrated = new LocalStorageRepository().loadLibraries();
    const seeds = createSeedLibraries();

    const t8 = migrated.controllers.find((c) => c.id === 'ctrl-advatek-pixlite-t8-s-mk3')!;
    const t16x = migrated.controllers.find((c) => c.id === 'ctrl-advatek-pixlite-t16x-s-mk3')!;
    const mk2 = migrated.controllers.find((c) => c.id === 'ctrl-sheet-advatek-pixlite-16-long-range-mk2')!;
    // pair counts added to all three pair-defined senders
    expect(t8.longRange?.differentialPairsPerPort).toBe(4);
    expect(t16x.longRange?.differentialPairsPerPort).toBe(2);
    expect(mk2.longRange?.differentialPairsPerPort).toBe(4);
    // existing compatibility lists untouched (they were already correct in v7)
    expect(t8.longRange?.receiverProductIds).toEqual(['rcvr-advatek-pixlite-r2f-s', 'rcvr-advatek-pixlite-r1f-s']);
    expect(t16x.longRange?.expandedReceiverProductIds).toEqual(['rcvr-advatek-pixlite-r1f-s', 'rcvr-advatek-pixlite-r2f-s']);
    // outdated default notes refreshed, custom notes preserved
    expect(t8.notes).toBe(seeds.controllers.find((c) => c.id === t8.id)!.notes);
    expect(t16x.notes).toBe('custom T16X notes');
    const r1f = migrated.receivers.find((r) => r.id === 'rcvr-advatek-pixlite-r1f-s')!;
    expect(r1f.notes).toBe(seeds.receivers.find((r) => r.id === r1f.id)!.notes);
    expect(r1f.notes).toContain('10 A total shared');
  });
it('migration v9 refreshes v8-era default notes and never loses the R4D-S expanded default', () => {
    const existing = createSeedLibraries();
    const V8_T8_NOTES = '96 universes; long-range transmitter: 8 RJ45 outputs, 4 differential pairs each (all 8 pins), feed receivers up to 300m away; receivers required and powered locally. Normal mode (16 x 1020 px): R2F-S (2 data+clock outputs per RJ45) or R1F-S in its limited pinout (2 data-only outputs, no clock). Expanded mode (32 x 510 px): R4D-S only (4 data-only outputs per RJ45); verify against datasheet';
    const V8_R2F_NOTES = 'Two-output receiver; pairs with T8-S Mk3 in normal mode (2 data+clock outputs) and T16X-S Mk3 in expanded mode (2 data-only outputs, 510 px each); verify against datasheet';
    existing.controllers = existing.controllers.map((controller) => {
      if (controller.id !== 'ctrl-advatek-pixlite-t8-s-mk3') return controller;
      // simulate a v8 library: pair counts present, R2F missing from the expanded list, v8 notes
      return { ...controller, notes: V8_T8_NOTES, longRange: { ...controller.longRange!, expandedReceiverProductIds: ['rcvr-advatek-pixlite-r4d-s'] } };
    });
    existing.receivers = existing.receivers.map((receiver) => receiver.id === 'rcvr-advatek-pixlite-r2f-s' ? { ...receiver, notes: V8_R2F_NOTES } : receiver);
    installLocalStorage({
      'led-install-planner:libraries': JSON.stringify(existing),
      'led-install-planner:library-migration-version': '8',
    });
    const migrated = new LocalStorageRepository().loadLibraries();
    const seeds = createSeedLibraries();
    const t8 = migrated.controllers.find((c) => c.id === 'ctrl-advatek-pixlite-t8-s-mk3')!;
    expect(t8.longRange?.expandedReceiverProductIds).toEqual(['rcvr-advatek-pixlite-r4d-s', 'rcvr-advatek-pixlite-r2f-s']);
    expect(t8.notes).toBe(seeds.controllers.find((c) => c.id === t8.id)!.notes);
    expect(migrated.receivers.find((r) => r.id === 'rcvr-advatek-pixlite-r2f-s')?.notes).toBe(seeds.receivers.find((r) => r.id === 'rcvr-advatek-pixlite-r2f-s')!.notes);
  });

  it('migration v9 restores the full seed expanded list when the saved list is empty', () => {
    const existing = createSeedLibraries();
    existing.controllers = existing.controllers.map((controller) => {
      if (controller.id !== 'ctrl-advatek-pixlite-t8-s-mk3') return controller;
      return { ...controller, longRange: { ...controller.longRange!, expandedReceiverProductIds: [] } };
    });
    installLocalStorage({
      'led-install-planner:libraries': JSON.stringify(existing),
      'led-install-planner:library-migration-version': '8',
    });
    const migrated = new LocalStorageRepository().loadLibraries();
    const t8 = migrated.controllers.find((c) => c.id === 'ctrl-advatek-pixlite-t8-s-mk3')!;
    // empty saved list falls back to the seed list so R4D-S is never lost, then R2F-S appended
    expect(t8.longRange?.expandedReceiverProductIds).toEqual(['rcvr-advatek-pixlite-r4d-s', 'rcvr-advatek-pixlite-r2f-s']);
  });

  it('migration v10 seeds Falcon chain hardware and upgrades the F16v5 in place', () => {
    const existing = createSeedLibraries();
    // simulate a v9 library: no chain-capable hardware at all — the F16v5 was a plain
    // direct controller with user edits, and none of the other Falcon products existed.
    existing.controllers = existing.controllers
      .filter((controller) => !['ctrl-falcon-f16v4', 'ctrl-falcon-f48v5', 'ctrl-falcon-f48v4-ns'].includes(controller.id))
      .map((controller) => {
        if (controller.id !== 'ctrl-falcon-f16v5') return controller;
        const { longRange, ...rest } = controller;
        return { ...rest, price: 260, notes: 'My F16 notes' };
      });
    existing.receivers = existing.receivers.filter((receiver) => !receiver.id.startsWith('rcvr-falcon-'));
    installLocalStorage({
      'led-install-planner:libraries': JSON.stringify(existing),
      'led-install-planner:library-migration-version': '9',
    });
    const migrated = new LocalStorageRepository().loadLibraries();

    // chain receivers and controllers merged in
    for (const id of ['rcvr-falcon-srx1-v5', 'rcvr-falcon-srx2', 'rcvr-falcon-srx4']) {
      expect(migrated.receivers.some((receiver) => receiver.id === id)).toBe(true);
    }
    for (const id of ['ctrl-falcon-f16v4', 'ctrl-falcon-f48v5', 'ctrl-falcon-f48v4-ns']) {
      expect(migrated.controllers.some((controller) => controller.id === id)).toBe(true);
    }
    // the pre-existing F16v5 gains its chain-capable long-range spec while user edits survive
    const f16v5 = migrated.controllers.find((controller) => controller.id === 'ctrl-falcon-f16v5')!;
    expect(f16v5.longRange?.chainPorts).toBe(4);
    expect(f16v5.longRange?.chainSlotsPerPort).toBe(6);
    expect(f16v5.longRange?.localOutputs).toBe(16);
    expect(f16v5.price).toBe(260);
    expect(f16v5.notes).toBe('My F16 notes');
  });

  it('withMk2Receiver backfills only the standard receiver and only when the sender exists', () => {
    const seeds = createSeedLibraries();
    // no-op when nothing is missing
    expect(withMk2Receiver(seeds)).toBe(seeds);
    // no-op when the sender is absent
    const noSender = { ...seeds, controllers: seeds.controllers.filter((c) => c.id !== 'ctrl-sheet-advatek-pixlite-16-long-range-mk2'), receivers: seeds.receivers.filter((r) => r.id !== 'rcvr-advatek-pixlite-mk2-long-range-receiver') };
    expect(withMk2Receiver(noSender)).toBe(noSender);
    // backfills standard, never the isolated variant
    const missing = { ...seeds, receivers: seeds.receivers.filter((r) => r.id !== 'rcvr-advatek-pixlite-mk2-long-range-receiver') };
    const patched = withMk2Receiver(missing);
    expect(patched.receivers.some((r) => r.id === 'rcvr-advatek-pixlite-mk2-long-range-receiver')).toBe(true);
    expect(patched.receivers.some((r) => r.id === 'rcvr-advatek-pixlite-mk2-isolated-receiver')).toBe(seeds.receivers.some((r) => r.id === 'rcvr-advatek-pixlite-mk2-isolated-receiver'));
    // memoryRepository (cloud snapshot path) applies the same refresh
    const cloud = memoryRepository({ libraries: missing });
    expect(cloud.loadLibraries().receivers.some((r) => r.id === 'rcvr-advatek-pixlite-mk2-long-range-receiver')).toBe(true);
  });


  it('migration v11 corrects an old 8-output Rugged without treating it as software-expanded or losing user edits', () => {
    const existing = createSeedLibraries();
    existing.controllers = existing.controllers.map((controller) => {
      const rest = { ...controller } as typeof controller & Record<string, unknown>;
      delete rest.pixelPower;
      delete rest.acInput;
      delete rest.clocklessOnly;
      if (controller.id === 'ctrl-advatek-pixlite-4-rugged') {
        return {
          ...rest,
          name: 'Advatek PixLite 4 Rugged',
          ports: 8,
          maxPixelsPerPort: 340,
          maxPixelsTotal: 2720,
          price: 999,
          notes: 'Verify against datasheet',
          manufacturer: 'User-kept manufacturer field',
        };
      }
      if (controller.id === 'ctrl-sheet-advatek-pixlite-4-mk2') return { ...rest, ports: 8, maxPixelsPerPort: 510, maxPixelsTotal: 4080 };
      if (controller.id === 'ctrl-sheet-advatek-pixlite-16-plug-and-play-mk2') return { ...rest, ports: 32, maxPixelsPerPort: 510, maxPixelsTotal: 16320 };
      return rest;
    });
    const custom = {
      ...existing.controllers.find((controller) => controller.id === 'ctrl-advatek-pixlite-4-rugged')!,
      id: 'custom-rugged-copy',
      name: 'Custom Rugged Copy',
      isCustom: true,
      ports: 8,
    };
    const { pixelPower: _pixelPower, acInput: _acInput, clocklessOnly: _clocklessOnly, ...customWithoutAudit } = custom;
    existing.controllers.push({ ...customWithoutAudit, isCustom: true });

    const project = createExampleProject();
    project.controllers = [
      { id: 'rugged-instance', controllerLibraryId: 'ctrl-advatek-pixlite-4-rugged', label: 'Rugged', protocol: 'Art-Net', ipAddress: '', startUniverse: 0 },
      { id: 'mk2-instance', controllerLibraryId: 'ctrl-sheet-advatek-pixlite-4-mk2', label: 'Mk2', protocol: 'Art-Net', ipAddress: '', startUniverse: 0 },
      { id: 'pnp-instance', controllerLibraryId: 'ctrl-sheet-advatek-pixlite-16-plug-and-play-mk2', label: 'PnP', protocol: 'Art-Net', ipAddress: '', startUniverse: 0 },
      { id: 'explicit-normal', controllerLibraryId: 'ctrl-sheet-advatek-pixlite-4-mk2', label: 'Explicit normal', protocol: 'Art-Net', ipAddress: '', startUniverse: 0, expandedMode: false },
    ];
    const storage = installLocalStorage({
      'led-install-planner:libraries': JSON.stringify(existing),
      'led-install-planner:projects': JSON.stringify([project]),
      'led-install-planner:library-migration-version': '10',
    });

    const migrated = new LocalStorageRepository().loadLibraries();
    const seed = createSeedLibraries().controllers.find((controller) => controller.id === 'ctrl-advatek-pixlite-4-rugged')!;
    const rugged = migrated.controllers.find((controller) => controller.id === 'ctrl-advatek-pixlite-4-rugged')!;
    expect(rugged.name).toBe('Advatek PixLite 4 Rugged Mk2');
    expect(rugged.ports).toBe(4);
    expect(rugged.maxPixelsPerPort).toBe(680);
    expect(rugged.maxPixelsTotal).toBe(2720);
    expect(rugged.pixelPower).toEqual({ outputs: 4, maxAmpsPerOutput: 5, maxAmps: 30 });
    expect(rugged.notes).toBe(seed.notes);
    // price, custom records, and unrelated fields survive the built-in capability refresh
    expect(rugged.price).toBe(999);
    expect(rugged.manufacturer).toBe('User-kept manufacturer field');
    expect(migrated.controllers.find((controller) => controller.id === 'custom-rugged-copy')).toMatchObject({ name: 'Custom Rugged Copy', ports: 8 });
    expect(migrated.controllers.find((controller) => controller.id === 'custom-rugged-copy')?.pixelPower).toBeUndefined();

    const savedProjects = JSON.parse(storage.get('led-install-planner:projects')!) as typeof project[];
    const byId = new Map(savedProjects[0].controllers.map((instance) => [instance.id, instance]));
    // Rugged was incorrectly represented as 8 hardware ports, not as the software-expanded
    // 4-port base model — do not silently preserve that wrong topology as expanded mode.
    expect(byId.get('rugged-instance')?.expandedMode).toBeUndefined();
    // Actual old PixLite expanded topology is preserved before the corrected 4/16-port base library is written.
    expect(byId.get('mk2-instance')?.expandedMode).toBe(true);
    expect(byId.get('pnp-instance')?.expandedMode).toBe(true);
    expect(byId.get('explicit-normal')?.expandedMode).toBe(false);
  });

  it('preserves a user-renamed/user-noted audited controller while refreshing only capability fields', () => {
    const existing = createSeedLibraries();
    existing.controllers = existing.controllers.map((controller) => {
      if (controller.id !== 'ctrl-advatek-pixlite-4-rugged') return controller;
      const rest = { ...controller } as typeof controller & Record<string, unknown>;
      delete rest.pixelPower;
      return { ...rest, name: 'Garage rugged controller', notes: 'Mounted in the east box', ports: 8, maxPixelsPerPort: 340 };
    });
    installLocalStorage({ 'led-install-planner:libraries': JSON.stringify(existing), 'led-install-planner:library-migration-version': '10' });
    const rugged = new LocalStorageRepository().loadLibraries().controllers.find((controller) => controller.id === 'ctrl-advatek-pixlite-4-rugged')!;
    expect(rugged.name).toBe('Garage rugged controller');
    expect(rugged.notes).toBe('Mounted in the east box');
    expect(rugged.ports).toBe(4);
    expect(rugged.pixelPower?.outputs).toBe(4);
  });

  it('applies the audit refresh on cloud snapshots and imported backup libraries, including the F48 receiver backfill', () => {
    const old = createSeedLibraries();
    old.controllers = old.controllers.map((controller) => {
      const rest = { ...controller } as typeof controller & Record<string, unknown>;
      delete rest.pixelPower;
      delete rest.acInput;
      delete rest.clocklessOnly;
      if (controller.id === 'ctrl-advatek-pixlite-4-rugged') return { ...rest, name: 'Advatek PixLite 4 Rugged', ports: 8, maxPixelsPerPort: 340 };
      return rest;
    });
    old.receivers = old.receivers.filter((receiver) => receiver.id !== 'rcvr-falcon-srx1-v5');

    const cloud = memoryRepository({ libraries: old }).loadLibraries();
    const cloudRugged = cloud.controllers.find((controller) => controller.id === 'ctrl-advatek-pixlite-4-rugged')!;
    expect(cloudRugged.name).toBe('Advatek PixLite 4 Rugged Mk2');
    expect(cloudRugged.pixelPower?.outputs).toBe(4);
    expect(cloud.receivers.some((receiver) => receiver.id === 'rcvr-falcon-srx1-v5')).toBe(true);

    const backup = normalizeImportedLibraries(old);
    expect(backup.controllers.find((controller) => controller.id === 'ctrl-advatek-pixlite-4-rugged')).toMatchObject({ ports: 4, maxPixelsPerPort: 680 });
    expect(backup.receivers.some((receiver) => receiver.id === 'rcvr-falcon-srx1-v5')).toBe(true);
  });

  it('preserves already-audited long-range user capability edits in imported libraries', () => {
    const imported = createSeedLibraries();
    imported.controllers = imported.controllers.map((controller) => controller.id === 'ctrl-falcon-f16v5'
      ? { ...controller, longRange: { ...controller.longRange!, maxReceivers: 20 } }
      : controller);
    const normalized = normalizeImportedLibraries(imported);
    expect(normalized.controllers.find((controller) => controller.id === 'ctrl-falcon-f16v5')?.longRange?.maxReceivers).toBe(20);
    expect(librariesSchema.safeParse(normalized).success).toBe(true);

    const legacy = structuredClone(imported);
    legacy.controllers = legacy.controllers.map((controller) => {
      if (controller.id !== 'ctrl-falcon-f16v5') return controller;
      const rest = { ...controller } as typeof controller & Record<string, unknown>;
      delete rest.pixelPower;
      return rest;
    });
    const legacyNormalized = normalizeImportedLibraries(legacy);
    expect(legacyNormalized.controllers.find((controller) => controller.id === 'ctrl-falcon-f16v5')?.longRange?.maxReceivers).toBe(24);
    expect(librariesSchema.safeParse(legacyNormalized).success).toBe(true);
  });

  it('migration v12 rewrites only the stock v11 F16v4 expansion sentence, preserving custom notes and price', () => {
    const existing = createSeedLibraries();
    const seed = createSeedLibraries().controllers.find((controller) => controller.id === 'ctrl-falcon-f16v4')!;
    const oldNotes = "16 local fused pixel outputs (local powered DATA/CLK outputs; SmartReceiver outputs are clockless) plus 2 SmartReceiver chain ports; total budget 32768 pixels including receivers. Planning uses 5A/output, 30A per 8-output bank, 60A board total. Optional physical expansion boards may be fitted but are not implied by any software switch and are not modeled here; two independent supply banks are represented as one shared upstream voltage with per-bank current validation. Superseded by the F16V5; price unknown \u2014 confirm before ordering.";
    existing.controllers = existing.controllers.map((controller) =>
      controller.id === 'ctrl-falcon-f16v4' ? { ...controller, notes: oldNotes, price: 222 } : controller);
    installLocalStorage({
      'led-install-planner:libraries': JSON.stringify(existing),
      'led-install-planner:library-migration-version': '11',
    });
    const migrated = new LocalStorageRepository().loadLibraries();
    const f16 = migrated.controllers.find((controller) => controller.id === 'ctrl-falcon-f16v4')!;
    expect(f16.notes).toBe(seed.notes);
    expect(f16.notes).toContain('up to two physical expansion boards');
    expect(f16.notes).not.toContain('not modeled here');
    expect(f16.price).toBe(222);

    // Custom user notes are never rewritten.
    const custom = createSeedLibraries();
    custom.controllers = custom.controllers.map((controller) =>
      controller.id === 'ctrl-falcon-f16v4' ? { ...controller, notes: 'My own notes about expansion' } : controller);
    installLocalStorage({
      'led-install-planner:libraries': JSON.stringify(custom),
      'led-install-planner:library-migration-version': '11',
    });
    const migratedCustom = new LocalStorageRepository().loadLibraries();
    expect(migratedCustom.controllers.find((controller) => controller.id === 'ctrl-falcon-f16v4')?.notes).toBe('My own notes about expansion');

    // A user-customized copy of the F16v4 keeps even byte-identical stock notes.
    const customized = createSeedLibraries();
    customized.controllers = customized.controllers.map((controller) =>
      controller.id === 'ctrl-falcon-f16v4' ? { ...controller, notes: oldNotes, isCustom: true } : controller);
    installLocalStorage({
      'led-install-planner:libraries': JSON.stringify(customized),
      'led-install-planner:library-migration-version': '11',
    });
    const migratedCustomized = new LocalStorageRepository().loadLibraries();
    expect(migratedCustomized.controllers.find((controller) => controller.id === 'ctrl-falcon-f16v4')?.notes).toBe(oldNotes);
  });

  it('migration v13 backfills only missing DIN-rail distros once, preserving same-ID edits and unrelated deletions', () => {
    const existing = createSeedLibraries();
    const editedSix: DistroProduct = {
      ...SEED_DIN_RAIL_DISTROS[0],
      continuousAmps: 7,
      supportedVoltages: [5],
      isCustom: true,
      notes: 'Private import edited before the public seed existed',
    };
    existing.distros = existing.distros.filter((product) => (
      !product.id.startsWith('custom-distro-din-rail-fused-') && product.id !== 'distro-quinled-dig-octa-power-7'
    ));
    existing.distros.push(editedSix);
    const storage = installLocalStorage({
      'led-install-planner:libraries': JSON.stringify(existing),
      'led-install-planner:library-migration-version': '12',
    });
    const repository = new LocalStorageRepository();

    const migrated = repository.loadLibraries();
    for (const size of [6, 12, 18]) {
      expect(migrated.distros.filter((product) => product.id === `custom-distro-din-rail-fused-${size}`)).toHaveLength(1);
    }
    expect(migrated.distros.find((product) => product.id === 'custom-distro-din-rail-fused-6')).toMatchObject({
      continuousAmps: 7,
      supportedVoltages: [5],
      isCustom: true,
      notes: 'Private import edited before the public seed existed',
    });
    expect(migrated.distros.find((product) => product.id === 'custom-distro-din-rail-fused-12')).toMatchObject({
      outputMaxAmps: 10,
      inputMaxAmps: 30,
      isCustom: false,
    });
    expect(migrated.distros.find((product) => product.id === 'custom-distro-din-rail-fused-18')).toMatchObject({
      outputMaxAmps: 10,
      inputMaxAmps: 30,
      isCustom: false,
    });
    expect(migrated.distros.some((product) => product.id === 'distro-quinled-dig-octa-power-7')).toBe(false);
    expect(storage.get('led-install-planner:library-migration-version')).toBe('22');

    repository.saveLibraries({
      ...migrated,
      distros: migrated.distros.filter((product) => product.id !== 'custom-distro-din-rail-fused-12'),
    });
    expect(repository.loadLibraries().distros.some((product) => product.id === 'custom-distro-din-rail-fused-12')).toBe(false);
  });

  it('migration v14 updates only unedited seed-owned DIN-rail distros to the 10 A replacement-fuse rating', () => {
    const v13Notes = 'Listing: 0-32 V DC, 30 A maximum total input. One feed modeled; input terminals support expansion to other modules. Input: 7.62 mm pitch, 30 A per position, 26-10 AWG, 8 mm strip, M3 slotted screw. Output: 5.0 mm pitch, 26-12 AWG, 7 mm strip, M2.5 slotted screw. Factory-installed 3 A fuse per output; listing states up to 10 A with a replacement fuse. Planner uses the factory 3 A rating; verify the datasheet and exact variant before use.';
    const libraries = createSeedLibraries();
    libraries.distros = libraries.distros.map((distro) => {
      if (!distro.id.startsWith('custom-distro-din-rail-fused-')) return distro;
      return { ...distro, outputMaxAmps: 3, notes: v13Notes };
    });
    const customAmpLimit = { ...libraries.distros.find((distro) => distro.id === 'custom-distro-din-rail-fused-12')!, outputMaxAmps: 3, isCustom: true };
    const customNotes = { ...libraries.distros.find((distro) => distro.id === 'custom-distro-din-rail-fused-18')!, outputMaxAmps: 3, notes: 'User notes explaining a smaller fuse' };
    libraries.distros = libraries.distros.map((distro) => distro.id === customAmpLimit.id ? customAmpLimit : distro.id === customNotes.id ? customNotes : distro);
    installLocalStorage({
      'led-install-planner:libraries': JSON.stringify(libraries),
      'led-install-planner:library-migration-version': '13',
    });

    const migrated = new LocalStorageRepository().loadLibraries();
    expect(migrated.distros.find((distro) => distro.id === 'custom-distro-din-rail-fused-6')).toMatchObject({
      outputMaxAmps: 10,
      isCustom: false,
      notes: SEED_DIN_RAIL_DISTROS[0].notes,
    });
    expect(migrated.distros.find((distro) => distro.id === 'custom-distro-din-rail-fused-12')).toMatchObject({
      outputMaxAmps: 3,
      isCustom: true,
    });
    expect(migrated.distros.find((distro) => distro.id === 'custom-distro-din-rail-fused-18')).toMatchObject({
      outputMaxAmps: 3,
      notes: 'User notes explaining a smaller fuse',
    });
  });

  it('memory snapshots and imported backups backfill absent public DIN-rail models without overwriting or cloning shared voltage arrays', () => {
    const complete = createSeedLibraries();
    expect(withDinRailFusedDistros(complete)).toBe(complete);

    const editedSix: DistroProduct = {
      ...SEED_DIN_RAIL_DISTROS[0],
      continuousAmps: 7,
      supportedVoltages: [5],
      isCustom: true,
    };
    const privateDistro = {
      ...complete.distros[0],
      id: 'custom-unrelated-distro',
      name: 'Unrelated private distro',
      isCustom: true,
    };
    const snapshot = {
      ...complete,
      distros: [
        ...complete.distros.filter((product) => (
          !product.id.startsWith('custom-distro-din-rail-fused-') && product.id !== 'distro-quinled-dig-octa-power-7'
        )),
        editedSix,
        privateDistro,
      ],
    };

    const cloud = memoryRepository({ libraries: snapshot }).loadLibraries();
    const backup = normalizeImportedLibraries(snapshot);
    for (const loaded of [cloud, backup]) {
      expect(loaded.distros.find((product) => product.id === 'custom-distro-din-rail-fused-6')).toMatchObject({
        continuousAmps: 7,
        supportedVoltages: [5],
        isCustom: true,
      });
      for (const size of [12, 18]) {
        expect(loaded.distros.filter((product) => product.id === `custom-distro-din-rail-fused-${size}`)).toHaveLength(1);
      }
      expect(loaded.distros.some((product) => product.id === 'custom-unrelated-distro')).toBe(true);
      expect(loaded.distros.some((product) => product.id === 'distro-quinled-dig-octa-power-7')).toBe(false);
      expect(librariesSchema.safeParse(loaded).success).toBe(true);
    }

    const cloudTwelve = cloud.distros.find((product) => product.id === 'custom-distro-din-rail-fused-12')!;
    const backupTwelve = backup.distros.find((product) => product.id === 'custom-distro-din-rail-fused-12')!;
    expect(cloudTwelve.supportedVoltages).not.toBe(backupTwelve.supportedVoltages);
    expect(cloudTwelve.supportedVoltages).not.toBe(SEED_DIN_RAIL_DISTROS[1].supportedVoltages);
    expect(backupTwelve.supportedVoltages).not.toBe(SEED_DIN_RAIL_DISTROS[1].supportedVoltages);
    cloudTwelve.supportedVoltages.push(48);
    expect(backupTwelve.supportedVoltages).toEqual([5, 12, 24]);
    expect(SEED_DIN_RAIL_DISTROS[1].supportedVoltages).toEqual([5, 12, 24]);
  });

});
