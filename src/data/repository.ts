import { z } from 'zod';
import type { Libraries, Project, UnitSystem } from '../types/models';
import { librariesSchema, projectSchema } from '../types/schemas';
import { createSeedLibraries, SEED_ACCESSORIES, SEED_CONTROLLERS, SEED_DISTROS, SEED_LED_PRODUCTS, SEED_POWER_SUPPLIES, SEED_RECEIVERS } from './seedLibraries';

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
const CURRENT_LIBRARY_MIGRATION_VERSION = 6;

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

function mergeMissingSeedItems<T extends { id: string }>(current: T[], seeds: T[]): T[] {
  const ids = new Set(current.map((item) => item.id));
  const missing = seeds.filter((seed) => !ids.has(seed.id)).map((seed) => ({ ...seed }));
  return missing.length > 0 ? [...current, ...missing] : current;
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
    const missingDistros = SEED_DISTROS.filter((seed) => !migrated.distros.some((product) => product.id === seed.id));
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
  return migrated;
}

/** Capability fields describing long-range transmitter hardware that seed data owns. */
const LONG_RANGE_CAPABILITY_KEYS = ['longRange', 'supportsExpandedMode', 'ports', 'maxPixelsPerPort', 'maxPixelsTotal'] as const;

/** Patches built-in long-range capability fields on seed-matching controllers, preserving user edits elsewhere. */
export function patchLongRangeCapabilities(controllers: Libraries['controllers']): Libraries['controllers'] {
  const seedById = new Map(SEED_CONTROLLERS.map((seed) => [seed.id, seed]));
  return controllers.map((controller) => {
    const seed = seedById.get(controller.id);
    if (!seed?.longRange) return controller;
    const next = { ...controller };
    for (const key of LONG_RANGE_CAPABILITY_KEYS) {
      if (seed[key] === undefined) delete next[key];
      else (next as Record<string, unknown>)[key] = seed[key];
    }
    return next;
  });
}

/** Normalizes libraries imported from older backups: merges missing seed receivers and patches built-in long-range capability fields. */
export function normalizeImportedLibraries(libraries: Libraries): Libraries {
  return {
    ...libraries,
    controllers: patchLongRangeCapabilities(libraries.controllers),
    receivers: mergeMissingSeedItems(libraries.receivers ?? [], SEED_RECEIVERS),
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
