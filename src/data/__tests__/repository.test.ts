import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalStorageRepository, memoryRepository, withMk2Receiver } from '../repository';
import { createExampleProject } from '../exampleProject';
import { createSeedLibraries } from '../seedLibraries';
import { librariesSchema } from '../../types/schemas';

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
    expect(r1f.notes).toContain('10A');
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
    existing.falconSeedsAdded = undefined;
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

describe('withFalconSeedHardware via memoryRepository', () => {
  function preFalconSnapshot() {
    const seeds = createSeedLibraries();
    const parsed = librariesSchema.parse({
      ...seeds,
      falconSeedsAdded: undefined,
      controllers: seeds.controllers
        .filter((controller) => !['ctrl-falcon-f16v4', 'ctrl-falcon-f48v5', 'ctrl-falcon-f48v4-ns'].includes(controller.id))
        .map((controller) => controller.id !== 'ctrl-falcon-f16v5' ? controller : { ...controller, longRange: undefined, price: 260, notes: 'My F16 notes' }),
      receivers: seeds.receivers.filter((receiver) => !receiver.id.startsWith('rcvr-falcon-') && receiver.id !== 'rcvr-advatek-pixlite-r2f-s'),
    });
    return parsed;
  }

  it('seeds Falcon hardware once, keeps custom edits, and never resurrects deletions', () => {
    const snapshot = preFalconSnapshot();
    const loaded = memoryRepository({ libraries: snapshot }).loadLibraries();
    // Falcon controllers and receivers become available with the audited totals
    const f16v4 = loaded.controllers.find((controller) => controller.id === 'ctrl-falcon-f16v4')!;
    expect(f16v4).toBeDefined();
    expect(f16v4.maxPixelsTotal).toBe(32768);
    expect(loaded.receivers.some((receiver) => receiver.id === 'rcvr-falcon-srx1-v5')).toBe(true);
    // customized F16v5 keeps user price/notes but gains the chain-capable spec
    const f16v5 = loaded.controllers.find((controller) => controller.id === 'ctrl-falcon-f16v5')!;
    expect(f16v5.price).toBe(260);
    expect(f16v5.notes).toBe('My F16 notes');
    expect(f16v5.longRange?.chainPorts).toBe(4);
    // unrelated missing seeds are not restored by the Falcon-only helper
    expect(loaded.receivers.some((receiver) => receiver.id === 'rcvr-advatek-pixlite-r2f-s')).toBe(false);
    // marker round-trips through the schema
    expect(librariesSchema.parse(JSON.parse(JSON.stringify(loaded))).falconSeedsAdded).toBe(true);
    // deliberate deletion is preserved: the marker stops reseeding
    const deleted = { ...loaded, controllers: loaded.controllers.filter((controller) => controller.id !== 'ctrl-falcon-f16v4') };
    const reloaded = memoryRepository({ libraries: deleted }).loadLibraries();
    expect(reloaded.controllers.some((controller) => controller.id === 'ctrl-falcon-f16v4')).toBe(false);
  });

  it('refreshes exact legacy stock F16v4 notes but never custom text', () => {
    const seeds = createSeedLibraries();
    const legacyNotes = '16 local outputs plus 2 SmartReceiver chain ports, up to 6 chain slots each sharing the port pixel budget; reaches 16/32/48 outputs with expansion boards; superseded by the F16V5; price unknown — confirm before ordering; verify against datasheet';
    const legacy = {
      ...seeds,
      controllers: seeds.controllers.map((controller) => controller.id !== 'ctrl-falcon-f16v4' ? controller : { ...controller, notes: legacyNotes, maxPixelsTotal: 16384 }),
    };
    const loaded = memoryRepository({ libraries: legacy }).loadLibraries();
    const refreshed = loaded.controllers.find((controller) => controller.id === 'ctrl-falcon-f16v4')!;
    expect(refreshed.notes).not.toBe(legacyNotes);
    expect(refreshed.maxPixelsTotal).toBe(32768);
    // byte-identical notes on a user-customized copy stay untouched
    const customCopy = {
      ...seeds,
      controllers: seeds.controllers.map((controller) => controller.id !== 'ctrl-falcon-f16v4' ? controller : { ...controller, notes: legacyNotes, isCustom: true }),
    };
    const customLoaded = memoryRepository({ libraries: customCopy }).loadLibraries();
    expect(customLoaded.controllers.find((controller) => controller.id === 'ctrl-falcon-f16v4')!.notes).toBe(legacyNotes);
  });
});
});
