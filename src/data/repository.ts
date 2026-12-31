import { z } from 'zod';
import type { ControllerProduct, Libraries, Project, ReceiverProduct, UnitSystem } from '../types/models';
import { librariesSchema, projectSchema } from '../types/schemas';
import { FALCON_F16V4_ID } from '../engine/falconF16v4';
import { DEFAULT_STRIP_COPPER } from '../engine/stripCopper';
import { createSeedLibraries, SEED_ACCESSORIES, SEED_CONTROLLERS, SEED_DISTROS, SEED_HLG_48V, SEED_LED_PRODUCTS, SEED_POWER_SUPPLIES, SEED_RECEIVERS } from './seedLibraries';
import { SEED_DIN_RAIL_DISTROS } from './dinRailDistroTemplates';

export interface UiPrefs {
  theme: 'dark' | 'light';
  unitSystem: UnitSystem;
  activeProjectId?: string;
}

/** Synchronous local storage implementation behind a repository boundary that can later be adapted to async remote storage. */
export interface StorageRepository {
  loadProjects(): Project[];
  saveProjects(projects: Project[]): void;
  loadLibraries(): Libraries;
  saveLibraries(libraries: Libraries): void;
  loadUiPrefs(): UiPrefs;
  saveUiPrefs(prefs: UiPrefs): void;
}

const PROJECTS_KEY = 'led-install-planner:projects';
const LIBRARIES_KEY = 'led-install-planner:libraries';
const LIBRARY_MIGRATION_VERSION_KEY = 'led-install-planner:library-migration-version';
const UI_PREFS_KEY = 'led-install-planner:ui-prefs';
const CURRENT_LIBRARY_MIGRATION_VERSION = 22;

const uiPrefsSchema = z.object({
  theme: z.enum(['dark', 'light']),
  unitSystem: z.enum(['imperial', 'metric']),
  activeProjectId: z.string().optional(),
});

const DEFAULT_UI_PREFS: UiPrefs = { theme: 'dark', unitSystem: 'imperial' };

function storageAvailable(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
}

function readJson(key: string): unknown {
  if (!storageAvailable()) return undefined;
  try {
    const raw = window.localStorage.getItem(key);
    return raw === null ? undefined : JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function writeJson(key: string, value: unknown): void {
  if (!storageAvailable()) return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Persistence failures (private mode/quota) must not break editing.
  }
}

function readLibraryMigrationVersion(): number {
  const version = readJson(LIBRARY_MIGRATION_VERSION_KEY);
  return typeof version === 'number' && Number.isInteger(version) && version >= 0 ? version : 0;
}

function mergeMissingSeedItems<T extends { id: string }>(current: T[], seeds: readonly T[]): T[] {
  const ids = new Set(current.map((item) => item.id));
  const missing = seeds.filter((seed) => !ids.has(seed.id)).map((seed) => ({ ...seed }));
  return missing.length > 0 ? [...current, ...missing] : current;
}

/** Missing-only public backfill for the DIN-rail distro family; same object when complete. */
export function withDinRailFusedDistros(libraries: Libraries): Libraries {
  const seeds = SEED_DIN_RAIL_DISTROS.map((seed) => ({ ...seed, supportedVoltages: [...seed.supportedVoltages] }));
  const distros = mergeMissingSeedItems(libraries.distros, seeds);
  return distros === libraries.distros ? libraries : { ...libraries, distros };
}

const DIN_RAIL_3A_NOTES = 'Listing: 0-32 V DC, 30 A maximum total input. One feed modeled; input terminals support expansion to other modules. Input: 7.62 mm pitch, 30 A per position, 26-10 AWG, 8 mm strip, M3 slotted screw. Output: 5.0 mm pitch, 26-12 AWG, 7 mm strip, M2.5 slotted screw. Factory-installed 3 A fuse per output; listing states up to 10 A with a replacement fuse. Planner uses the factory 3 A rating; verify the datasheet and exact variant before use.';

/** Updates only seed-owned DIN-rail boards from v13's conservative factory-fuse setting, preserving custom or edited boards. */
export function withDinRailReplacementFuseRating(libraries: Libraries): Libraries {
  const seedById = new Map(SEED_DIN_RAIL_DISTROS.map((seed) => [seed.id, seed]));
  let changed = false;
  const distros = libraries.distros.map((distro) => {
    const seed = seedById.get(distro.id);
    if (!seed || distro.isCustom || distro.outputMaxAmps !== 3 || (distro.notes !== undefined && distro.notes !== DIN_RAIL_3A_NOTES)) return distro;
    changed = true;
    return { ...distro, outputMaxAmps: seed.outputMaxAmps, notes: seed.notes };
  });
  return changed ? { ...libraries, distros } : libraries;
}

/**
 * Targeted capability refresh: backfill the standard Mk2 Long Range receiver product when an
 * Mk2 transmitter exists but the receiver product is missing (e.g. libraries saved before the
 * receiver was seeded, or cloud snapshots). Never adds the isolated variant, never duplicates,
 * and returns the identical object when there is nothing to do.
 */
export function withMk2Receiver(libraries: Libraries): Libraries {
  const mk2SenderPresent = libraries.controllers.some((controller) => controller.id === 'ctrl-sheet-advatek-pixlite-16-long-range-mk2');
  if (!mk2SenderPresent) return libraries;
  const mk2Receiver = SEED_RECEIVERS.find((seed) => seed.id === 'rcvr-advatek-pixlite-mk2-long-range-receiver');
  if (!mk2Receiver || (libraries.receivers ?? []).some((receiver) => receiver.id === mk2Receiver.id)) return libraries;
  return { ...libraries, receivers: [...(libraries.receivers ?? []), { ...mk2Receiver }] };
}


/**
 * Backfills the corrected F16v4 expansion notes on stock libraries saved at v11 or earlier
 * (local/cloud/import): only when the built-in F16v4 still carries the exact v11 stock notes
 * unchanged — custom notes, prices, and deletions are never touched.
 */
export function withF16v4ExpansionNotes(libraries: Libraries): Libraries {
  const seed = SEED_CONTROLLERS.find((controller) => controller.id === FALCON_F16V4_ID);
  if (!seed) return libraries;
  const target = libraries.controllers.find((controller) => controller.id === FALCON_F16V4_ID);
  if (!target || target.isCustom || target.notes !== OLD_F16V4_V11_NOTES) return libraries;
  return {
    ...libraries,
    controllers: libraries.controllers.map((controller) => controller.id === FALCON_F16V4_ID ? { ...controller, notes: seed.notes } : controller),
  };
}

const OLD_F16V4_V11_NOTES = '16 local fused pixel outputs (local powered DATA/CLK outputs; SmartReceiver outputs are clockless) plus 2 SmartReceiver chain ports; total budget 32768 pixels including receivers. Planning uses 5A/output, 30A per 8-output bank, 60A board total. Optional physical expansion boards may be fitted but are not implied by any software switch and are not modeled here; two independent supply banks are represented as one shared upstream voltage with per-bank current validation. Superseded by the F16V5; price unknown — confirm before ordering.';

const AUDITED_CAPABILITY_KEYS = ['ports', 'maxPixelsPerPort', 'maxPixelsTotal', 'outputVoltages', 'longRange', 'supportsExpandedMode', 'pixelPower', 'acInput', 'clocklessOnly'] as const;

const OLD_AUDITED_NOTES: Record<string, string[]> = {
  'ctrl-advatek-pixlite-4-rugged': [
    'Verify against datasheet',
    '4 powered fused pixel outputs, 680 px each (2720 total); expanded mode doubles DATA outputs to 8 at 340 px each but physical power outputs do not increase (four total). Stock 5A fuse planning limit per output, 30A total; hardware supports 7.5A/output only with correctly sized fuses and wiring per the manual. 5V/12V operation. Manuals: https://www.advateklighting.com/downloads/user-manuals',
  ],
  'ctrl-advatek-pixlite-16-mkii': ['Verify against datasheet'],
  'ctrl-advatek-pixlite-a4-s-mk3': [
    '24 universes; expanded mode doubles to 8 outputs at 510 px each; powered pixel outputs with smart electronic fusing; 5-24V DC input; verify against datasheet',
    '24 universes; expanded mode doubles DATA outputs to 8 at 510 px each but physical power outputs do not increase (four total). Powered pixel outputs use smart electronic fusing; planning limit 7A/output and 28A total; 5-24V DC input. Verify against datasheet',
  ],
  'ctrl-advatek-pixlite-e4-s-mk3': ['24 universes; expanded mode doubles to 8 outputs at 510 px each; non-powered outputs — pixel power not routed through controller; verify against datasheet'],
  'ctrl-advatek-pixlite-e16-s-mk3': ['96 universes; expanded mode doubles to 32 outputs at 510 px each; non-powered outputs — pixel power not routed through controller; verify against datasheet'],
  'ctrl-sheet-falcon-f4v3': ['Specs estimated from community controller database (per-port = total pixels / outputs); verify against manufacturer datasheet'],
  'ctrl-sheet-falcon-f48': ['Specs estimated from community controller database (per-port = total pixels / outputs); verify against manufacturer datasheet'],
  'ctrl-sheet-advatek-pixlite-4-mk2': ['Specs estimated from community controller database (per-port = total pixels / outputs); verify against manufacturer datasheet. Sheet notes: new firmware has a pixel counting test pattern, great for mapping'],
  'ctrl-sheet-advatek-pixlite-16-plug-and-play-mk2': [
    'network protocols inferred from product type; Specs estimated from community controller database (per-port = total pixels / outputs); verify against manufacturer datasheet. Sheet notes: 5V or 12V available. Multiple power plug versions available.',
    'AC-powered plug-and-play controller with factory-selected 5V or 12V internal supply version. 16 powered pixel outputs, 1020 px each (16320 total); expanded mode doubles DATA outputs to 32 at 510 px each but physical power outputs do not increase. Built-in capacity: 18.75W/output and 300W total at 5V; 20W/output and 320.4W total at 12V. outputVoltages lists built-in output choices, not an external DC input.',
  ],
  'ctrl-falcon-f16v5': [
    'Verify against datasheet',
    '16 local fused pixel outputs plus 4 dedicated SmartReceiver ports; each SmartReceiver port drives one daisy-chained receiver chain of up to 6 chain slots (SRx1=1 slot, SRx2=2, SRx4=4) sharing the 1024-pixel port budget; rated 32 outputs with SmartReceivers; v5 receivers report voltage, current, fuse status and firmware over the data wire; chains up to ~250 ft with termination enabled on the last receiver only; verify against datasheet',
  ],
  'ctrl-falcon-f16v4': [
    '16 local outputs plus 2 SmartReceiver chain ports, up to 6 chain slots each sharing the port pixel budget; reaches 16/32/48 outputs with expansion boards; superseded by the F16V5; price unknown — confirm before ordering; verify against datasheet',
    '16 local fused pixel outputs (local powered DATA/CLK outputs; SmartReceiver outputs are clockless) plus 2 SmartReceiver chain ports; total budget 32768 pixels including receivers. Planning uses 5A/output, 30A per 8-output bank, 60A board total. Optional physical expansion boards may be fitted but are not implied by any software switch and are not modeled here; two independent supply banks are represented as one shared upstream voltage with per-bank current validation. Superseded by the F16V5; price unknown — confirm before ordering.',
  ],
  'ctrl-falcon-f48v5': ['48 differential outputs across 12 SmartReceiver chain ports (up to 6 slots per chain, sharing the 704-pixel-per-port budget in 48-port mode); embedded local SRx1 v5 SmartReceiver — ports 1-4A are the local receiver ports; up to 32768 pixels; bi-directional v5 receiver telemetry (voltage, port current, firmware, pixel counts); price unknown — confirm before ordering; verify against datasheet'],
  'ctrl-falcon-f48v4-ns': ['Differential-only controller: up to 32768 pixels; 12 SmartReceiver chains with a built-in local SmartReceiver (ports 1-4A local); superseded by the F48V5; price unknown — confirm before ordering; verify against datasheet'],
  'ctrl-advatek-pixlite-t8-s-mk3': [
    '96 universes; long-range transmitter: 8 RJ45 outputs, 4 differential pairs each (all 8 pins), feed receivers up to 300m away; receivers required and powered locally. Normal mode (16 x 1020 px): R2F-S (2 data+clock outputs per RJ45) or R1F-S in its limited pinout (2 data-only outputs, no clock). Expanded mode (32 x 510 px): R4D-S (4 data-only outputs per RJ45, recommended) or R2F-S (4 data-only outputs across its 2 power connectors — partial use, not recommended); verify against datasheet',
    '96 universes; long-range transmitter: 8 RJ45 outputs, 4 differential pairs each (all 8 pins), feed receivers up to 300m away; receivers required and powered locally. Normal mode (16 x 1020 px): R2F-S (2 data+clock outputs per RJ45) or R1F-S in its limited pinout (2 data-only outputs, no clock). Expanded mode (32 x 510 px): R4D-S (4 data-only outputs per RJ45, recommended) or R2F-S (4 data-only outputs across its 2 power connectors — partial use, not recommended). AC mains powered transmitter logic (50 W planning estimate); no pixel power is routed through the transmitter.',
  ],
  'ctrl-advatek-pixlite-t16x-s-mk3': ['96 universes; long-range transmitter: 16 RJ45 outputs, 2 differential pairs each (4 of 8 pins), feed receivers up to 300m away; receivers required and powered locally. Normal mode: R1F-S only, 1 data+clock output per RJ45 (16 x 1020 px). Expanded mode (32 x 510 px, data-only outputs): R1F-S or R2F-S, 2 outputs per RJ45 — the two R1F-S outputs share its single 10A connector; verify against datasheet'],
  'ctrl-sheet-advatek-pixlite-16-long-range-mk2': ['Transmitter-only controller: 8 RJ45 outputs feed Mk2 Long Range or Mk2 Isolated receivers (sold separately, receivers required and powered locally); 16 x 1020 px in normal mode, 32 x 510 px in expanded mode; no direct pixel outputs. Superseded by the PixLite Mk3 long-range series. Specs estimated from community controller database; verify against manufacturer datasheet'],
  'rcvr-advatek-pixlite-mk2-long-range-receiver': [
    'Receiver for the PixLite 16 Long Range Mk2 transmitter with 2 power connectors (7.5 A each, 15 A total); caution above 12 V — extra cooling may be required; 1020 px per output in normal mode, 510 px per output in expanded mode; price unknown — confirm current pricing before ordering; verify against datasheet',
  ],
  'rcvr-advatek-pixlite-mk2-isolated-receiver': [
    'Isolated receiver for the PixLite 16 Long Range Mk2 transmitter; 1020 px per output in normal mode, 510 px per output in expanded mode; price unknown — confirm current pricing before ordering; verify against datasheet',
  ],
  'rcvr-advatek-pixlite-r1f-s': [
    'Slimline receiver; 5-48V input, single 10 A output connector shared by all strips. On T16X-S Mk3: 1 output in normal mode; 2 data-only outputs in expanded mode sharing the single 10A output connector. On T8-S Mk3 normal mode: limited pinout — 2 data-only outputs (no clock) using the expanded pinout with sender Expanded Mode OFF; verify against datasheet',
  ],
  'rcvr-advatek-pixlite-r2f-s': [
    'Two-output receiver with 2 power connectors (6 A continuous each, 12 A total — the 7.5 A fuse is not a continuous rating). Pairs with T8-S Mk3 normal mode (2 data+clock outputs), T8-S Mk3 expanded mode (4 data-only outputs across both power connectors — partial use, not recommended) and T16X-S Mk3 expanded mode (2 data-only outputs, 510 px each); verify against datasheet',
    'Hardware rev 1.0: 2 power connectors, maximum 6 A per output and 12 A total. The replaceable 7.5 A mini-blade fuse on each output protects against faults; it is not the load limit. Pairs with T8-S Mk3 normal mode (2 data+clock outputs), T8-S Mk3 expanded mode (4 data-only outputs across both power connectors — partial use, not recommended) and T16X-S Mk3 expanded mode (2 data-only outputs, 510 px each); verify against datasheet',
  ],
  'rcvr-advatek-pixlite-r4d-s': [
    'Four-output data-only differential receiver with 4 powered connectors (6 A continuous each, 24 A total), 510 RGB pixels per output; compatible with T8-S Mk3 expanded mode only (requires full-width transmitter output); verify against datasheet',
    'Hardware rev 1.3: 4 power connectors, maximum 6 A per output and 24 A total. The manual specifies a replaceable 7.5 A mini-blade fuse per output. Check the board revision before servicing. Four data-only outputs, 510 RGB pixels each; compatible with T8-S Mk3 expanded mode only (requires full-width transmitter output); verify against datasheet',
  ],
};

const OLD_ADVATEK_PRICES: Record<string, number> = {
  'ctrl-advatek-pixlite-4-rugged': 145,
  'ctrl-advatek-pixlite-a4-s-mk3': 649,
  'ctrl-sheet-advatek-pixlite-16-plug-and-play-mk2': 500,
};

function auditedDefaults<T extends ControllerProduct | ReceiverProduct>(item: T, seed: T): T {
  // The old notes also identify unmigrated cloud snapshots. A later edit back to the
  // standard A4-S price must survive reloading or importing the workspace.
  if (item.isCustom || (item.notes !== undefined && !OLD_AUDITED_NOTES[item.id]?.includes(item.notes))) return item;
  return { ...item, notes: seed.notes, price: item.price === OLD_ADVATEK_PRICES[item.id] ? seed.price : item.price };
}

function withAdvatekDefaults(libraries: Libraries): Libraries {
  let changed = false;
  function refresh<T extends ControllerProduct | ReceiverProduct>(items: T[], seeds: T[], rgbwKey: keyof T): T[] {
    const byId = new Map(seeds.filter(seed => seed[rgbwKey] !== undefined).map(seed => [seed.id, seed]));
    return items.map((item) => {
      const seed = byId.get(item.id);
      if (!seed || item.isCustom) return item;
      const defaults = auditedDefaults(item, seed);
      const next = item.id.startsWith('rcvr-advatek-pixlite-mk2-')
        && item.supplierLink === 'https://www.advateklights.com/pixlite-16-mk2-long-range-control-board'
        ? { ...defaults, supplierLink: seed.supplierLink } : defaults;
      if (next === item && item[rgbwKey] !== undefined) return item;
      changed = true;
      return { ...next, [rgbwKey]: item[rgbwKey] ?? seed[rgbwKey] };
    });
  }
  const controllers = refresh(libraries.controllers, SEED_CONTROLLERS, 'maxRgbwPixelsPerPort');
  const receivers = refresh(libraries.receivers ?? [], SEED_RECEIVERS, 'maxRgbwPixelsPerOutput');
  return changed ? { ...libraries, controllers, receivers } : libraries;
}

function withReceiverGroundPorts(libraries: Libraries): Libraries {
  let changed = false;
  const receivers = libraries.receivers.map(receiver => {
    if (receiver.isCustom || receiver.pixelGroundPorts !== undefined) return receiver;
    const ports = SEED_RECEIVERS.find(seed => seed.id === receiver.id)?.pixelGroundPorts;
    if (ports === undefined) return receiver;
    changed = true;
    return { ...receiver, pixelGroundPorts: ports };
  });
  return changed ? { ...libraries, receivers } : libraries;
}

/**
 * Refresh built-in capabilities and outdated defaults without replacing user edits.
 * The pixelPower marker lets users adjust capabilities after the one-time audit.
 */
export function refreshAuditedControllerSpecs(libraries: Libraries): Libraries {
  const seedById = new Map(SEED_CONTROLLERS.filter((seed) => seed.pixelPower !== undefined).map((seed) => [seed.id, seed]));
  let changed = false;
  const controllers = libraries.controllers.map((controller) => {
    const seed = seedById.get(controller.id);
    if (!seed || controller.isCustom || controller.pixelPower !== undefined) return controller;
    let next: Libraries['controllers'][number] = { ...controller };
    for (const key of AUDITED_CAPABILITY_KEYS) {
      if (seed[key] === undefined) delete next[key];
      else (next as unknown as Record<string, unknown>)[key] = seed[key];
    }
    if (controller.id === 'ctrl-advatek-pixlite-4-rugged' && (!controller.name || controller.name === 'Advatek PixLite 4 Rugged')) next.name = seed.name;
    next = auditedDefaults(next, seed);
    changed = true;
    return next;
  });
  let result = changed ? { ...libraries, controllers } : libraries;
  const f48Present = result.controllers.some((controller) => controller.id === 'ctrl-sheet-falcon-f48');
  const srx1 = SEED_RECEIVERS.find((seed) => seed.id === 'rcvr-falcon-srx1-v5');
  if (f48Present && srx1 && !(result.receivers ?? []).some((receiver) => receiver.id === srx1.id)) {
    result = { ...result, receivers: [...(result.receivers ?? []), { ...srx1 }] };
  }
  return withF16v4ExpansionNotes(result);
}

/** Preserves the effective output topology of projects saved before the corrected PixLite audit. */
export function withLegacyControllerModes(project: Project, priorLibraries: Libraries): Project {
  let changed = false;
  const controllers = project.controllers.map((controller) => {
    if (controller.expandedMode !== undefined) return controller;
    const product = priorLibraries.controllers.find((candidate) => candidate.id === controller.controllerLibraryId);
    if (!product || product.isCustom || product.pixelPower !== undefined) return controller;
    const legacyExpanded = (product.id === 'ctrl-sheet-advatek-pixlite-4-mk2' && product.ports === 8)
      || (product.id === 'ctrl-sheet-advatek-pixlite-16-plug-and-play-mk2' && product.ports === 32);
    if (!legacyExpanded) return controller;
    changed = true;
    return { ...controller, expandedMode: true };
  });
  return changed ? { ...project, controllers } : project;
}

export function withSk6809(libraries: Libraries): Libraries {
  // Leave standalone backup libraries that do not use the stock LED catalog intact.
  if (!libraries.leds.some(led => SEED_LED_PRODUCTS.some(seed => seed.id === led.id))) return libraries;
  const strip = SEED_LED_PRODUCTS.find(led => led.id === 'led-sk6809-12v-60-rgb-strip');
  if (!strip || libraries.leds.some(led => led.id === strip.id)) return libraries;
  return { ...libraries, leds: [...libraries.leds, { ...strip }] };
}

function withHlg48(libraries: Libraries): Libraries {
  if (!libraries.powerSupplies.some(p => SEED_POWER_SUPPLIES.some(seed => seed.id === p.id))) return libraries;
  const powerSupplies = mergeMissingSeedItems(libraries.powerSupplies, SEED_HLG_48V);
  return powerSupplies === libraries.powerSupplies ? libraries : { ...libraries, powerSupplies };
}

function withDrj24(libraries: Libraries): Libraries {
  if (!libraries.powerSupplies.some(p => p.id === 'psu-led-drj-300-12')) return libraries;
  if (libraries.powerSupplies.some(p => p.id === 'psu-led-drj-300-24' || p.modelNumber === 'LED-DRJ-300-24')) return libraries;
  const driver = SEED_POWER_SUPPLIES.find(p => p.id === 'psu-led-drj-300-24');
  return driver ? { ...libraries, powerSupplies: [...libraries.powerSupplies, { ...driver }] } : libraries;
}

/** Only replace the old per-model placeholders, never a user's resistance measurement. */
function withStripCopperDefaults(libraries: Libraries): Libraries {
  const stockStrips = new Set(SEED_LED_PRODUCTS.filter(led => led.type === 'strip').map(led => led.id));
  let changed = false;
  const leds = libraries.leds.map(led => {
    if (led.type !== 'strip' || led.isCustom || led.stripCopperOz !== undefined || !stockStrips.has(led.id)) return led;
    const oldResistance = led.id === 'led-ws2811-12v-60led-20px-strip' || led.id === 'led-ucs2904-24v-rgbw-architectural-strip' ? 0.018 : 0.02;
    if (led.stripResistanceOhmsPerMeter !== oldResistance) return led;
    changed = true;
    return { ...led, ...DEFAULT_STRIP_COPPER };
  });
  return changed ? { ...libraries, leds } : libraries;
}

export function withStockCatalogAdditions(libraries: Libraries): Libraries {
  libraries = withReceiverGroundPorts(withAdvatekDefaults(libraries));
  const updated = withStripCopperDefaults(withDrj24(withHlg48(withSk6809(libraries))));
  const legacy = updated.leds.find((led) => led.id === 'led-lc8823-5v-60-spi-strip' && !led.isCustom
    && led.wattagePresetId === 'ws2816-5v-std' && led.pixelsPerUnit === 60 && led.maxWattsPerUnit === 15.3);
  if (!legacy) return updated;
  return { ...updated, leds: updated.leds.map((led) => led === legacy ? { ...led, wattagePresetId: 'lc8823-5v-std' } : led) };
}

function migrateLibraries(libraries: Libraries, fromVersion: number): Libraries {
  let migrated = libraries;
  if (fromVersion < 1) {
    const gs8208 = SEED_LED_PRODUCTS.find((product) => product.id === 'led-gs8208-12v-60-dual-data-strip');
    if (gs8208 && !migrated.leds.some((product) => product.id === gs8208.id)) {
      migrated = { ...migrated, leds: [...migrated.leds, { ...gs8208 }] };
    }
  }
  if (fromVersion < 2) {
    const dinRailSeedIds = new Set(SEED_DIN_RAIL_DISTROS.map((seed) => seed.id));
    const missingDistros = SEED_DISTROS.filter((seed) => !dinRailSeedIds.has(seed.id) && !migrated.distros.some((product) => product.id === seed.id));
    if (missingDistros.length > 0) {
      migrated = { ...migrated, distros: [...migrated.distros, ...missingDistros.map((product) => ({ ...product }))] };
    }
  }
  if (fromVersion < 3) {
    // Merge any seed items added after the user's libraries were first persisted
    // (e.g. PixLite Mk3 controllers, receivers, non-Mean-Well PSUs). Existing and
    // custom items are untouched; items deleted after migration are not restored.
    migrated = {
      ...migrated,
      leds: mergeMissingSeedItems(migrated.leds, SEED_LED_PRODUCTS),
      controllers: mergeMissingSeedItems(migrated.controllers, SEED_CONTROLLERS),
      powerSupplies: mergeMissingSeedItems(migrated.powerSupplies, SEED_POWER_SUPPLIES),
      receivers: mergeMissingSeedItems(migrated.receivers ?? [], SEED_RECEIVERS),
      accessories: mergeMissingSeedItems(migrated.accessories, SEED_ACCESSORIES),
    };
  }
  if (fromVersion < 4) {
    // Refresh expanded-mode capability on seeded controllers (e.g. PixLite Mk3);
    // libraries persisted before the flag existed only gained missing items.
    const seedById = new Map(SEED_CONTROLLERS.map((seed) => [seed.id, seed]));
    migrated = {
      ...migrated,
      controllers: migrated.controllers.map((controller) => {
        const seed = seedById.get(controller.id);
        return seed ? { ...controller, supportsExpandedMode: seed.supportsExpandedMode } : controller;
      }),
    };
  }
  if (fromVersion < 5) {
    // Merge the community controller database additions and backfill the manufacturer
    // brand on seeded controllers so pickers can group by brand. Custom items and
    // user edits to other fields are untouched; items deleted after migration are
    // not restored.
    const seedById = new Map(SEED_CONTROLLERS.map((seed) => [seed.id, seed]));
    migrated = {
      ...migrated,
      controllers: mergeMissingSeedItems(migrated.controllers, SEED_CONTROLLERS).map((controller) => {
        const seed = seedById.get(controller.id);
        return seed?.manufacturer && !controller.manufacturer ? { ...controller, manufacturer: seed.manufacturer } : controller;
      }),
    };
  }
  if (fromVersion < 6) {
    // Refresh long-range capability data on the built-in Advatek transmitters (RJ45
    // counts, per-mode receiver compatibility, expanded mode) and seed the Mk2
    // receiver boards. Only capability fields are patched; user edits to pricing,
    // labels, and non-long-range hardware are preserved.
    migrated = {
      ...migrated,
      controllers: patchLongRangeCapabilities(migrated.controllers),
      receivers: mergeMissingSeedItems(migrated.receivers ?? [], SEED_RECEIVERS),
    };
  }
  if (fromVersion < 7) {
    // Correct the T8-S/T16X-S Mk3 per-mode receiver compatibility (T8 normal also
    // accepts the R1F-S in its limited pinout; T16X normal is R1F-S-only and R2F-S
    // is expanded-only). Only the longRange field of these two models is patched —
    // user-edited capacities on other hardware survive — and only the three Mk3
    // receiver models are backfilled, so deliberately deleted unrelated receivers
    // are not restored. Default notes are refreshed only when they still match a
    // known outdated seed text, so custom notes, pricing, and other edits survive.
    const senders = SEED_CONTROLLERS.filter((seed) => ['ctrl-advatek-pixlite-t8-s-mk3', 'ctrl-advatek-pixlite-t16x-s-mk3'].includes(seed.id));
    const receiverSeeds = SEED_RECEIVERS.filter((seed) => ['rcvr-advatek-pixlite-r1f-s', 'rcvr-advatek-pixlite-r2f-s', 'rcvr-advatek-pixlite-r4d-s'].includes(seed.id));
    migrated = {
      ...migrated,
      controllers: migrated.controllers.map((controller) => {
        const seed = senders.find((candidate) => candidate.id === controller.id);
        return seed ? patchOutdatedNotes({ ...controller, longRange: seed.longRange }, senders) : controller;
      }),
      receivers: mergeMissingSeedItems(migrated.receivers ?? [], receiverSeeds).map((receiver) => patchOutdatedNotes(receiver, receiverSeeds)),
    };
  }
  if (fromVersion < 8) {
    // v7 libraries already carry the corrected per-mode compatibility lists; this
    // only adds the RJ45 differential-pair wiring spec to the three pair-defined
    // senders (preserving user edits to everything else) and refreshes notes that
    // are outdated solely because they lack the pair-count documentation.
    const pairSenders = SEED_CONTROLLERS.filter((seed) => seed.longRange?.differentialPairsPerPort !== undefined);
    migrated = {
      ...migrated,
      controllers: migrated.controllers.map((controller) => {
        const seed = pairSenders.find((candidate) => candidate.id === controller.id);
        if (!seed?.longRange) return controller;
        const patched = controller.longRange
          ? { ...controller, longRange: { ...controller.longRange, differentialPairsPerPort: seed.longRange.differentialPairsPerPort } }
          : controller;
        return patchOutdatedNotes(patched, pairSenders);
      }),
      receivers: migrated.receivers.map((receiver) => patchOutdatedNotes(receiver, SEED_RECEIVERS)),
    };
  }
  if (fromVersion < 9) {
    // PixLite receiver power ruling: the T8-S Mk3 expanded mode also supports the R2F-S
    // (4 data-only outputs across its two power connectors). Append it to expanded lists
    // that predate the ruling without touching user edits to anything else, refresh only
    // known outdated default notes, and backfill the standard Mk2 Long Range receiver
    // when the Mk2 transmitter is present but its receiver is missing — no duplicates,
    // and receivers the user deliberately deleted stay deleted unless the sender exists.
    const t8 = SEED_CONTROLLERS.find((seed) => seed.id === 'ctrl-advatek-pixlite-t8-s-mk3');
    const r2f = 'rcvr-advatek-pixlite-r2f-s';
    migrated = {
      ...migrated,
      controllers: migrated.controllers.map((controller) => {
        if (controller.id !== 'ctrl-advatek-pixlite-t8-s-mk3' || !controller.longRange || !t8?.longRange) return controller;
        // Missing/empty expanded lists fall back to the seed list so the R4D-S default is never lost.
        const saved = controller.longRange.expandedReceiverProductIds;
        const expandedList = saved?.length ? saved : [...(t8.longRange.expandedReceiverProductIds ?? [])];
        const next = expandedList.includes(r2f) ? expandedList : [...expandedList, r2f];
        return patchOutdatedNotes({ ...controller, longRange: { ...controller.longRange, expandedReceiverProductIds: next } }, [t8]);
      }),
      receivers: (() => {
        const current = migrated.receivers ?? [];
        const merged = mergeMissingSeedItems(current, SEED_RECEIVERS.filter((seed) => ['rcvr-advatek-pixlite-r1f-s', 'rcvr-advatek-pixlite-r2f-s', 'rcvr-advatek-pixlite-r4d-s'].includes(seed.id)));
        return merged.map((receiver) => patchOutdatedNotes(receiver, SEED_RECEIVERS));
      })(),
    };
    migrated = withMk2Receiver(migrated);
  }
  if (fromVersion < 10) {
    // Falcon differential SmartReceiver support: seed the SRx receiver boards and the
    // F16v4/F48 controllers, and upgrade the existing F16V5 seed entry with its
    // chain-capable long-range spec (4 SmartReceiver ports, 6 slots per chain, 16 local
    // outputs). Only missing items are merged, so deliberate deletions stay deleted;
    // the F16V5 long-range patch only applies when the field is absent, preserving any
    // user edits.
    const falconReceiverSeeds = SEED_RECEIVERS.filter((seed) => ['rcvr-falcon-srx1-v5', 'rcvr-falcon-srx2', 'rcvr-falcon-srx4'].includes(seed.id));
    const falconControllerSeeds = SEED_CONTROLLERS.filter((seed) => ['ctrl-falcon-f16v4', 'ctrl-falcon-f48v5', 'ctrl-falcon-f48v4-ns'].includes(seed.id));
    const f16v5Seed = SEED_CONTROLLERS.find((seed) => seed.id === 'ctrl-falcon-f16v5');
    migrated = {
      ...migrated,
      controllers: mergeMissingSeedItems(migrated.controllers, falconControllerSeeds).map((controller) => (
        controller.id === 'ctrl-falcon-f16v5' && !controller.longRange && f16v5Seed?.longRange
          ? { ...controller, longRange: f16v5Seed.longRange }
          : controller
      )),
      receivers: mergeMissingSeedItems(migrated.receivers ?? [], falconReceiverSeeds),
    };
  }
  if (fromVersion < 11) {
    // PixLite/Falcon hardware audit: correct stock data topology, physical fused power
    // outputs, clockless-only outputs, AC-powered transmitters, and plug-and-play
    // internal supply variants. This is intentionally marker-based and one-time.
    migrated = refreshAuditedControllerSpecs(migrated);
  }
  if (fromVersion < 12) migrated = withF16v4ExpansionNotes(migrated);
  if (fromVersion < 13) migrated = withDinRailFusedDistros(migrated);
  if (fromVersion < 14) migrated = withDinRailReplacementFuseRating(migrated);
  if (fromVersion < 15) migrated = withSk6809(migrated);
  if (fromVersion < 16) migrated = withHlg48(migrated);
  if (fromVersion < 17) migrated = withDrj24(migrated);
  if (fromVersion < 18) migrated = withStripCopperDefaults(migrated);
  // Includes v19 pricing and fusing, v20 RGBW limits, and v21 Mk2 receiver ratings.
  if (fromVersion < 21) migrated = withAdvatekDefaults(migrated);
  if (fromVersion < 22) migrated = withReceiverGroundPorts(migrated);
  return migrated;
}

/** Capability fields describing long-range transmitter hardware that seed data owns. */
const LONG_RANGE_CAPABILITY_KEYS = ['longRange', 'supportsExpandedMode', 'ports', 'maxPixelsPerPort', 'maxPixelsTotal'] as const;

/** Patches built-in long-range capability fields on seed-matching controllers, preserving user edits elsewhere. */
export function patchLongRangeCapabilities(controllers: Libraries['controllers']): Libraries['controllers'] {
  const seedById = new Map(SEED_CONTROLLERS.map((seed) => [seed.id, seed]));
  return controllers.map((controller) => {
    const seed = seedById.get(controller.id);
    if (!seed?.longRange || controller.isCustom) return controller;
    const next = { ...controller };
    for (const key of LONG_RANGE_CAPABILITY_KEYS) {
      if (seed[key] === undefined) delete next[key];
      else (next as Record<string, unknown>)[key] = seed[key];
    }
    return next;
  });
}

/** Notes shipped with the v6 seeds, replaced by corrected text in v7; anything else counts as a user edit. */
const OUTDATED_V6_NOTES = new Set([
  '96 universes; long-range transmitter: 8 RJ45 outputs feed R2F-S receivers in normal mode (16 x 1020 px) or R4D-S receivers in expanded mode (32 x 510 px), up to 300m away; receivers required and powered locally; R1F-S is not supported; verify against datasheet',
  '96 universes; long-range transmitter: 16 RJ45 outputs feed R1F-S or R2F-S receivers (up to 300m away); 16 x 1020 px in normal mode, 32 x 510 px in expanded mode; receivers required and powered locally; verify against datasheet',
  'Slimline single-output receiver; 5-48V input; pairs with T16X-S Mk3 transmitters (not compatible with T8-S Mk3); verify against datasheet',
  'Two-output receiver; pairs with T8-S (normal mode) and T16X-S Mk3 transmitters; verify against datasheet',
  // v7-era defaults, outdated when the RJ45 differential-pair wiring was documented
  '96 universes; long-range transmitter: 8 RJ45 outputs feed receivers up to 300m away; receivers required and powered locally. Normal mode (16 x 1020 px): R2F-S (2 data+clock outputs per RJ45) or R1F-S in its limited pinout (2 data-only outputs, no clock). Expanded mode (32 x 510 px): R4D-S only (4 data-only outputs per RJ45); verify against datasheet',
  '96 universes; long-range transmitter: 16 RJ45 outputs feed receivers up to 300m away; receivers required and powered locally. Normal mode: R1F-S only, 1 data+clock output per RJ45 (16 x 1020 px). Expanded mode (32 x 510 px, data-only outputs): R1F-S (1 output per RJ45) or R2F-S (2 outputs per RJ45); verify against datasheet',
  'Slimline single-output receiver; 5-48V input. On T16X-S Mk3: 1 output in both modes. On T8-S Mk3 normal mode: limited pinout — 2 data-only outputs (no clock) using the expanded pinout with sender Expanded Mode OFF; verify against datasheet',
  // v8-era defaults, outdated when the receiver power ruling documented connectors and the T8 expanded R2F-S pairing
  '96 universes; long-range transmitter: 8 RJ45 outputs, 4 differential pairs each (all 8 pins), feed receivers up to 300m away; receivers required and powered locally. Normal mode (16 x 1020 px): R2F-S (2 data+clock outputs per RJ45) or R1F-S in its limited pinout (2 data-only outputs, no clock). Expanded mode (32 x 510 px): R4D-S only (4 data-only outputs per RJ45); verify against datasheet',
  'Slimline receiver; 5-48V input. On T16X-S Mk3: 1 output in normal mode; 2 data-only outputs in expanded mode sharing the single 10A output connector. On T8-S Mk3 normal mode: limited pinout — 2 data-only outputs (no clock) using the expanded pinout with sender Expanded Mode OFF; verify against datasheet',
  'Two-output receiver; pairs with T8-S Mk3 in normal mode (2 data+clock outputs) and T16X-S Mk3 in expanded mode (2 data-only outputs, 510 px each); verify against datasheet',
  'Four-output data-only differential receiver, 510 RGB pixels per output; compatible with T8-S Mk3 expanded mode only (requires full-width transmitter output); verify against datasheet',
]);

/** Refreshes notes on seed-matching products only when absent or still at a known outdated seed default. */
function patchOutdatedNotes<T extends { id: string; notes?: string; isCustom: boolean }>(item: T, seeds: T[]): T {
  if (item.isCustom) return item;
  const seed = seeds.find((candidate) => candidate.id === item.id);
  if (!seed?.notes) return item;
  if (item.notes === seed.notes) return item;
  if (item.notes !== undefined && !OUTDATED_V6_NOTES.has(item.notes)) return item;
  return { ...item, notes: seed.notes };
}

/** Only pre-audit backups need missing stock receivers. Newer lists can contain deliberate deletions. */
export function normalizeImportedLibraries(libraries: Libraries): Libraries {
  const legacySenders = libraries.controllers.some(controller => !controller.isCustom && controller.pixelPower === undefined
    && SEED_CONTROLLERS.some(seed => seed.id === controller.id && seed.longRange && seed.pixelPower !== undefined));
  libraries = withStockCatalogAdditions(withDinRailReplacementFuseRating(withDinRailFusedDistros(refreshAuditedControllerSpecs(libraries))));
  const patchedLongRange = patchLongRangeCapabilities(libraries.controllers);
  const receivers = legacySenders ? mergeMissingSeedItems(libraries.receivers ?? [], SEED_RECEIVERS) : libraries.receivers ?? [];
  return {
    ...libraries,
    controllers: libraries.controllers.map((item, index) => patchOutdatedNotes(item.pixelPower !== undefined ? item : patchedLongRange[index], SEED_CONTROLLERS)),
    receivers: receivers.map((receiver) => patchOutdatedNotes(receiver, SEED_RECEIVERS)),
  };
}

export function memoryRepository(snapshot?: { projects?: Project[]; libraries?: Libraries; prefs?: UiPrefs }): StorageRepository {
  return {
    loadProjects: () => (snapshot?.projects ?? []).map((project) => withLegacyControllerModes(project, snapshot?.libraries ?? createSeedLibraries())),
    saveProjects: () => undefined,
    loadLibraries: () => withStockCatalogAdditions(withDinRailReplacementFuseRating(withDinRailFusedDistros(withMk2Receiver(refreshAuditedControllerSpecs(snapshot?.libraries ?? createSeedLibraries()))))),
    saveLibraries: () => undefined,
    loadUiPrefs: () => snapshot?.prefs ?? { theme: 'dark', unitSystem: 'imperial' },
    saveUiPrefs: () => undefined,
  };
}

export class LocalStorageRepository implements StorageRepository {
  loadProjects(): Project[] {
    const parsed = z.array(projectSchema).safeParse(readJson(PROJECTS_KEY));
    return parsed.success ? parsed.data as Project[] : [];
  }

  saveProjects(projects: Project[]): void {
    writeJson(PROJECTS_KEY, projects);
  }

  loadLibraries(): Libraries {
    const parsed = librariesSchema.safeParse(readJson(LIBRARIES_KEY));
    const libraries = parsed.success ? parsed.data as Libraries : createSeedLibraries();
    const migrationVersion = readLibraryMigrationVersion();
    const migrated = migrateLibraries(libraries, migrationVersion);
    if (migrationVersion < CURRENT_LIBRARY_MIGRATION_VERSION) {
      if (migrationVersion < 11) {
        // Legacy output topology must be captured against the pre-audit library before
        // the corrected port counts are written. Projects are persisted only when the
        // compatibility pass actually adds an implicit expanded-mode selection.
        const projects = this.loadProjects();
        const compatible = projects.map((project) => withLegacyControllerModes(project, libraries));
        if (compatible.some((project, index) => project !== projects[index])) this.saveProjects(compatible);
      }
      writeJson(LIBRARY_MIGRATION_VERSION_KEY, CURRENT_LIBRARY_MIGRATION_VERSION);
      if (migrated !== libraries) writeJson(LIBRARIES_KEY, migrated);
    }
    return migrated;
  }

  saveLibraries(libraries: Libraries): void {
    writeJson(LIBRARIES_KEY, libraries);
  }

  loadUiPrefs(): UiPrefs {
    const parsed = uiPrefsSchema.safeParse(readJson(UI_PREFS_KEY));
    return parsed.success ? parsed.data : { ...DEFAULT_UI_PREFS };
  }

  saveUiPrefs(prefs: UiPrefs): void {
    writeJson(UI_PREFS_KEY, prefs);
  }
}

export const localStorageRepository = new LocalStorageRepository();
