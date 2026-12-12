import { create } from 'zustand';
import { DEFAULT_ASSUMPTIONS } from '../engine/constants';
import { calculateRunLoad } from '../engine/load';
import { suggestCheapestControllers } from '../engine/controllerPlan';
import type {
  AccessoryProduct,
  BomLineOverride,
  ControllerProduct,
  CustomBomLine,
  DistroProduct,
  LedProduct,
  Libraries,
  PowerSupplyProduct,
  Project,
  ProjectController,
  ProjectDistro,
  ProjectPsu,
  ReceiverProduct,
  Run,
  UnitSystem,
} from '../types/models';
import { librariesSchema, projectBackupSchema, projectSchema } from '../types/schemas';
import { createExampleProject } from '../data/exampleProject';
import { localStorageRepository, type StorageRepository } from '../data/repository';
import { createSeedLibraries } from '../data/seedLibraries';

export type AppTab = 'setup' | 'data' | 'power' | 'controllers' | 'bom' | 'diagram';
export type Theme = 'dark' | 'light';

export interface ImportResult {
  success: boolean;
  projectId?: string;
  error?: string;
  confirmation?: string;
}

export interface AppState {
  projects: Project[];
  activeProjectId?: string;
  libraries: Libraries;
  theme: Theme;
  unitSystem: UnitSystem;
  activeTab: AppTab;
  selectedRunId?: string;

  createProject: (partial?: Partial<Project>) => string;
  loadExampleProject: () => string;
  updateProject: (projectId: string, updates: Partial<Project>) => void;
  deleteProject: (projectId: string) => void;
  setActiveProject: (projectId?: string) => void;
  importProjectJson: (json: string, confirmed?: boolean) => ImportResult;
  exportProjectJson: (projectId?: string) => string | undefined;

  addRun: (projectId: string, run?: Partial<Run>) => string;
  updateRun: (projectId: string, runId: string, updates: Partial<Run>) => void;
  duplicateRun: (projectId: string, runId: string) => string | undefined;
  deleteRun: (projectId: string, runId: string) => void;
  reorderRuns: (projectId: string, fromIndex: number, toIndex: number) => void;
  bulkUpdateRuns: (projectId: string, runIds: string[], updates: Partial<Run>) => void;

  addProjectController: (projectId: string, controller?: Partial<ProjectController>) => string;
  updateProjectController: (projectId: string, controllerId: string, updates: Partial<ProjectController>) => void;
  deleteProjectController: (projectId: string, controllerId: string) => void;
  applySuggestedControllers: (projectId: string) => void;

  addProjectDistro: (projectId: string, distro?: Partial<ProjectDistro>) => string;
  updateProjectDistro: (projectId: string, distroId: string, updates: Partial<ProjectDistro>) => void;
  deleteProjectDistro: (projectId: string, distroId: string) => void;

  addProjectPsu: (projectId: string, psu?: Partial<ProjectPsu>) => string;
  updateProjectPsu: (projectId: string, psuId: string, updates: Partial<ProjectPsu>) => void;
  deleteProjectPsu: (projectId: string, psuId: string) => void;

  setBomOverride: (projectId: string, lineId: string, override: BomLineOverride) => void;
  clearBomOverride: (projectId: string, lineId: string) => void;
  addCustomBomLine: (projectId: string, line?: Partial<CustomBomLine>) => string;
  updateCustomBomLine: (projectId: string, lineId: string, updates: Partial<CustomBomLine>) => void;
  deleteCustomBomLine: (projectId: string, lineId: string) => void;

  upsertLed: (product: LedProduct) => void;
  deleteLed: (productId: string) => void;
  upsertController: (product: ControllerProduct) => void;
  deleteController: (productId: string) => void;
  upsertPowerSupply: (product: PowerSupplyProduct) => void;
  deletePowerSupply: (productId: string) => void;
  upsertDistro: (product: DistroProduct) => void;
  deleteDistro: (productId: string) => void;
  upsertAccessory: (product: AccessoryProduct) => void;
  deleteAccessory: (productId: string) => void;
  upsertReceiver: (product: ReceiverProduct) => void;
  deleteReceiver: (productId: string) => void;
  resetLibrariesToDefaults: () => void;

  setTheme: (theme: Theme) => void;
  setUnitSystem: (unitSystem: UnitSystem) => void;
  setActiveTab: (tab: AppTab) => void;
  setSelectedRunId: (runId?: string) => void;
}

function id(): string {
  return crypto.randomUUID();
}

function timestamp(): string {
  return new Date().toISOString();
}

function replaceProject(projects: Project[], projectId: string, update: (project: Project) => Project): Project[] {
  return projects.map((project) => project.id === projectId ? { ...update(project), updatedAt: timestamp() } : project);
}

function upsertById<T extends { id: string }>(items: T[], item: T): T[] {
  return items.some((candidate) => candidate.id === item.id)
    ? items.map((candidate) => candidate.id === item.id ? item : candidate)
    : [...items, item];
}

function createBlankProject(partial: Partial<Project> = {}): Project {
  const now = timestamp();
  return {
    id: id(),
    schemaVersion: 1,
    name: 'Untitled LED Install',
    client: '',
    siteNotes: '',
    mainsVoltage: 120,
    breakerRatingAmps: 15,
    currency: 'USD',
    markupPercent: 20,
    laborHours: 0,
    laborRate: 85,
    taxPercent: 0,
    depositPercent: 50,
    assumptions: { ...DEFAULT_ASSUMPTIONS },
    controllers: [],
    psus: [],
    distros: [],
    runs: [],
    bomOverrides: {},
    customBomLines: [],
    createdAt: now,
    updatedAt: now,
    ...partial,
  };
}

function defaultRun(projectId: string, libraries: Libraries, partial: Partial<Run> = {}): Run {
  return {
    id: id(),
    projectId,
    name: `Run ${new Date().toLocaleTimeString()}`,
    ledProductId: libraries.leds[0]?.id ?? '',
    inputMode: 'length',
    lengthMeters: 5,
    pixelCount: 0,
    brightnessCapPercent: 100,
    wattageMode: 'product_default',
    feedPosition: 'start',
    feedWireLengthMeters: 3,
    ...partial,
  };
}

function patchRun(run: Run, updates: Partial<Run>): Run {
  const next = { ...run, ...updates, id: run.id, projectId: run.projectId };
  if (next.psuInstanceId || next.distroInstanceId) delete next.powerDisconnected;
  if (next.controllerInstanceId || ('controllerInstanceId' in updates && !updates.dataDisconnected)) delete next.dataDisconnected;
  if (next.distroInstanceId !== run.distroInstanceId) next.distroOutput = updates.distroOutput;
  if (!next.distroInstanceId) delete next.distroOutput;
  return next;
}

function initialState(repository: StorageRepository) {
  const prefs = repository.loadUiPrefs();
  const projects = repository.loadProjects();
  return {
    projects,
    activeProjectId: projects.some((project) => project.id === prefs.activeProjectId) ? prefs.activeProjectId : projects[0]?.id,
    libraries: repository.loadLibraries(),
    theme: prefs.theme,
    unitSystem: prefs.unitSystem,
    activeTab: 'setup' as AppTab,
    selectedRunId: undefined,
  };
}

export function createAppStore(repository: StorageRepository = localStorageRepository) {
  return create<AppState>()((set, get) => {
    const persist = () => {
      const state = get();
      repository.saveProjects(state.projects);
      repository.saveLibraries(state.libraries);
      repository.saveUiPrefs({ theme: state.theme, unitSystem: state.unitSystem, activeProjectId: state.activeProjectId });
    };
    const mutate = (updater: (state: AppState) => Partial<AppState>) => {
      set(updater);
      persist();
    };
    const mutateProject = (projectId: string, update: (project: Project) => Project) => {
      mutate((state) => ({ projects: replaceProject(state.projects, projectId, update) }));
    };

    return {
      ...initialState(repository),

      createProject: (partial = {}) => {
        const project = createBlankProject(partial);
        mutate((state) => ({ projects: [...state.projects, project], activeProjectId: project.id }));
        return project.id;
      },

      loadExampleProject: () => {
        const project = createExampleProject();
        mutate((state) => ({ projects: [...state.projects, project], activeProjectId: project.id }));
        return project.id;
      },

      updateProject: (projectId, updates) => {
        mutateProject(projectId, (project) => ({ ...project, ...updates }));
      },

      deleteProject: (projectId) => {
        mutate((state) => {
          const projects = state.projects.filter((project) => project.id !== projectId);
          return {
            projects,
            activeProjectId: state.activeProjectId === projectId ? projects[0]?.id : state.activeProjectId,
            selectedRunId: state.activeProjectId === projectId ? undefined : state.selectedRunId,
          };
        });
      },

      setActiveProject: (projectId) => {
        mutate(() => ({ activeProjectId: projectId, selectedRunId: undefined }));
      },

      importProjectJson: (json, confirmed) => {
        try {
          const { backup, ...project } = projectBackupSchema.parse(JSON.parse(json.replace(/^\uFEFF/, '')));
          const state = get();
          const previous = state.projects.find((candidate) => candidate.id === project.id);
          const warnings: string[] = [];
          if (previous && JSON.stringify(projectSchema.parse(previous)) !== JSON.stringify(project)) {
            warnings.push(`Replace the local project "${previous.name}" with the imported version?`);
          }
          let libraries = state.libraries;
          if (backup) {
            const localParsed = librariesSchema.safeParse(state.libraries);
            const local = localParsed.success ? localParsed.data : state.libraries;
            const seedParsed = librariesSchema.safeParse(createSeedLibraries());
            const pristine = !state.projects.length && localParsed.success && seedParsed.success
              && JSON.stringify(local) === JSON.stringify(seedParsed.data);
            if (pristine) {
              libraries = backup.libraries;
            } else {
              let conflicts = 0;
              function merge<T extends { id: string }>(current: T[], incoming: T[]) {
                const byId = new Map(current.map((item) => [item.id, item]));
                for (const item of incoming) {
                  const old = byId.get(item.id);
                  if (old && JSON.stringify(old) !== JSON.stringify(item)) conflicts += 1;
                  byId.set(item.id, item);
                }
                return [...byId.values()];
              }
              libraries = {
                leds: merge(local.leds, backup.libraries.leds),
                controllers: merge(local.controllers, backup.libraries.controllers),
                distros: merge(local.distros, backup.libraries.distros),
                powerSupplies: merge(local.powerSupplies, backup.libraries.powerSupplies),
                receivers: merge(local.receivers, backup.libraries.receivers),
                accessories: merge(local.accessories, backup.libraries.accessories),
              };
              if (conflicts) warnings.push(`Replace ${conflicts} differing shared library items? This may change calculations for other projects.`);
            }
          }
          if (warnings.length && !confirmed) return { success: false, confirmation: warnings.join('\n\n') };
          mutate(() => ({
            projects: upsertById(state.projects, project as Project),
            activeProjectId: project.id,
            selectedRunId: undefined,
            libraries,
            unitSystem: backup?.unitSystem ?? state.unitSystem,
          }));
          return { success: true, projectId: project.id };
        } catch (error) {
          return { success: false, error: error instanceof Error ? error.message : 'Invalid JSON' };
        }
      },

      exportProjectJson: (projectId) => {
        const state = get();
        const idToExport = projectId ?? state.activeProjectId;
        const project = state.projects.find((candidate) => candidate.id === idToExport);
        return project
          ? JSON.stringify(projectBackupSchema.parse({
            ...project,
            backup: { version: 1, libraries: state.libraries, unitSystem: state.unitSystem },
          }), null, 2)
          : undefined;
      },

      addRun: (projectId, run = {}) => {
        const runId = id();
        mutateProject(projectId, (project) => ({
          ...project,
          runs: [...project.runs, defaultRun(projectId, get().libraries, { ...run, id: runId })],
        }));
        set({ selectedRunId: runId });
        persist();
        return runId;
      },

      updateRun: (projectId, runId, updates) => {
        mutateProject(projectId, (project) => ({
          ...project,
          runs: project.runs.map((run) => run.id === runId ? patchRun(run, updates) : run),
        }));
      },

      duplicateRun: (projectId, runId) => {
        const source = get().projects.find((project) => project.id === projectId)?.runs.find((run) => run.id === runId);
        if (!source) return undefined;
        const copyId = id();
        mutateProject(projectId, (project) => ({
          ...project,
          runs: [...project.runs, { ...source, id: copyId, name: `${source.name} Copy`, distroOutput: undefined }],
        }));
        set({ selectedRunId: copyId });
        return copyId;
      },

      deleteRun: (projectId, runId) => {
        mutateProject(projectId, (project) => ({ ...project, runs: project.runs.filter((run) => run.id !== runId) }));
        if (get().selectedRunId === runId) {
          set({ selectedRunId: undefined });
          persist();
        }
      },

      reorderRuns: (projectId, fromIndex, toIndex) => {
        const project = get().projects.find((candidate) => candidate.id === projectId);
        if (!project || fromIndex === toIndex || fromIndex < 0 || toIndex < 0 || fromIndex >= project.runs.length || toIndex >= project.runs.length) return;
        mutateProject(projectId, (current) => {
          const runs = [...current.runs];
          const [moved] = runs.splice(fromIndex, 1);
          runs.splice(toIndex, 0, moved);
          return { ...current, runs };
        });
      },

      bulkUpdateRuns: (projectId, runIds, updates) => {
        const ids = new Set(runIds);
        mutateProject(projectId, (project) => ({
          ...project,
          runs: project.runs.map((run) => ids.has(run.id) ? patchRun(run, updates) : run),
        }));
      },

      addProjectController: (projectId, controller = {}) => {
        const controllerId = id();
        mutateProject(projectId, (project) => ({
          ...project,
          controllers: [...project.controllers, {
            id: controllerId,
            controllerLibraryId: get().libraries.controllers[0]?.id ?? '',
            label: 'New Controller',
            protocol: 'Art-Net',
            ipAddress: '',
            startUniverse: project.assumptions.defaultStartUniverse,
            ...controller,
          }],
        }));
        return controllerId;
      },

      updateProjectController: (projectId, controllerId, updates) => {
        mutateProject(projectId, (project) => ({
          ...project,
          controllers: project.controllers.map((controller) => {
            if (controller.id !== controllerId) return controller;
            const next = { ...controller, ...updates, id: controller.id };
            if (next.powerDistroInstanceId !== controller.powerDistroInstanceId) next.distroOutput = updates.distroOutput;
            return next;
          }),
        }));
      },

      deleteProjectController: (projectId, controllerId) => {
        mutateProject(projectId, (project) => ({
          ...project,
          controllers: project.controllers.filter((controller) => controller.id !== controllerId),
          distros: project.distros.map((distro) => distro.controllerInstanceId === controllerId ? { ...distro, controllerInstanceId: undefined } : distro),
          runs: project.runs.map((run) => run.controllerInstanceId === controllerId ? { ...run, controllerInstanceId: undefined, controllerPort: undefined } : run),
        }));
      },

      applySuggestedControllers: (projectId) => {
        const state = get();
        const project = state.projects.find((candidate) => candidate.id === projectId);
        if (!project) return;
        const ledById = new Map(state.libraries.leds.map((led) => [led.id, led]));
        const runLoads = project.runs.flatMap((run) => {
          const led = ledById.get(run.ledProductId);
          return led ? [calculateRunLoad(run, led)] : [];
        });
        const suggestion = suggestCheapestControllers(project, state.libraries, runLoads);
        const controllers: ProjectController[] = suggestion.selections.flatMap((selection) => (
          Array.from({ length: selection.quantity }, (_, index) => ({
            id: id(),
            controllerLibraryId: selection.controller.id,
            label: `${selection.controller.name} ${index + 1}`,
            protocol: selection.controller.protocolsSupported[0] ?? 'Art-Net',
            ipAddress: '',
            startUniverse: project.assumptions.defaultStartUniverse,
          }))
        ));
        mutateProject(projectId, (current) => ({
          ...current,
          controllers,
          runs: current.runs.map((run) => ({ ...run, controllerInstanceId: undefined, controllerPort: undefined })),
        }));
      },

      addProjectPsu: (projectId, psu = {}) => {
        const psuId = id();
        mutateProject(projectId, (project) => ({
          ...project,
          psus: [...project.psus, {
            id: psuId,
            psuProductId: get().libraries.powerSupplies[0]?.id ?? '',
            label: `PSU ${project.psus.length + 1}`,
            ...psu,
          }],
        }));
        return psuId;
      },

      updateProjectPsu: (projectId, psuId, updates) => {
        mutateProject(projectId, (project) => ({
          ...project,
          psus: project.psus.map((psu) => psu.id === psuId ? { ...psu, ...updates, id: psu.id } : psu),
        }));
      },

      deleteProjectPsu: (projectId, psuId) => {
        mutateProject(projectId, (project) => ({
          ...project,
          psus: project.psus.filter((psu) => psu.id !== psuId),
          runs: project.runs.map((run) => run.psuInstanceId === psuId ? { ...run, psuInstanceId: undefined } : run),
          distros: project.distros.map((distro) => distro.psuInstanceId === psuId ? { ...distro, psuInstanceId: undefined } : distro),
          controllers: project.controllers.map((controller) => controller.powerPsuInstanceId === psuId ? { ...controller, powerPsuInstanceId: undefined } : controller),
        }));
      },

      addProjectDistro: (projectId, distro = {}) => {
        const distroId = id();
        mutateProject(projectId, (project) => ({
          ...project,
          distros: [...project.distros, {
            id: distroId,
            distroLibraryId: get().libraries.distros[0]?.id ?? '',
            label: `Distro ${project.distros.length + 1}`,
            ...distro,
          }],
        }));
        return distroId;
      },

      updateProjectDistro: (projectId, distroId, updates) => {
        mutateProject(projectId, (project) => ({
          ...project,
          distros: project.distros.map((distro) => distro.id === distroId ? { ...distro, ...updates, id: distro.id } : distro),
        }));
      },

      deleteProjectDistro: (projectId, distroId) => {
        mutateProject(projectId, (project) => ({
          ...project,
          distros: project.distros.filter((distro) => distro.id !== distroId),
          runs: project.runs.map((run) => run.distroInstanceId === distroId ? { ...run, distroInstanceId: undefined } : run),
          controllers: project.controllers.map((controller) => controller.powerDistroInstanceId === distroId ? { ...controller, powerDistroInstanceId: undefined } : controller),
        }));
      },

      setBomOverride: (projectId, lineId, override) => {
        mutateProject(projectId, (project) => ({ ...project, bomOverrides: { ...project.bomOverrides, [lineId]: override } }));
      },

      clearBomOverride: (projectId, lineId) => {
        mutateProject(projectId, (project) => {
          const bomOverrides = { ...project.bomOverrides };
          delete bomOverrides[lineId];
          return { ...project, bomOverrides };
        });
      },

      addCustomBomLine: (projectId, line = {}) => {
        const lineId = id();
        mutateProject(projectId, (project) => ({
          ...project,
          customBomLines: [...project.customBomLines, { id: lineId, item: 'Custom Item', spec: '', quantity: 1, unitPrice: 0, ...line }],
        }));
        return lineId;
      },

      updateCustomBomLine: (projectId, lineId, updates) => {
        mutateProject(projectId, (project) => ({
          ...project,
          customBomLines: project.customBomLines.map((line) => line.id === lineId ? { ...line, ...updates, id: line.id } : line),
        }));
      },

      deleteCustomBomLine: (projectId, lineId) => {
        mutateProject(projectId, (project) => ({ ...project, customBomLines: project.customBomLines.filter((line) => line.id !== lineId) }));
      },

      upsertLed: (product) => mutate((state) => ({ libraries: { ...state.libraries, leds: upsertById(state.libraries.leds, product) } })),
      deleteLed: (productId) => mutate((state) => ({ libraries: { ...state.libraries, leds: state.libraries.leds.filter((product) => product.id !== productId) } })),
      upsertController: (product) => mutate((state) => ({ libraries: { ...state.libraries, controllers: upsertById(state.libraries.controllers, product) } })),
      deleteController: (productId) => mutate((state) => ({ libraries: { ...state.libraries, controllers: state.libraries.controllers.filter((product) => product.id !== productId) } })),
      upsertPowerSupply: (product) => mutate((state) => ({ libraries: { ...state.libraries, powerSupplies: upsertById(state.libraries.powerSupplies, product) } })),
      deletePowerSupply: (productId) => mutate((state) => ({ libraries: { ...state.libraries, powerSupplies: state.libraries.powerSupplies.filter((product) => product.id !== productId) } })),
      upsertDistro: (product) => mutate((state) => ({ libraries: { ...state.libraries, distros: upsertById(state.libraries.distros, product) } })),
      deleteDistro: (productId) => mutate((state) => ({ libraries: { ...state.libraries, distros: state.libraries.distros.filter((product) => product.id !== productId) } })),
      upsertAccessory: (product) => mutate((state) => ({ libraries: { ...state.libraries, accessories: upsertById(state.libraries.accessories, product) } })),
      deleteAccessory: (productId) => mutate((state) => ({ libraries: { ...state.libraries, accessories: state.libraries.accessories.filter((product) => product.id !== productId) } })),
      upsertReceiver: (product) => mutate((state) => ({ libraries: { ...state.libraries, receivers: upsertById(state.libraries.receivers, product) } })),
      deleteReceiver: (productId) => mutate((state) => ({ libraries: { ...state.libraries, receivers: state.libraries.receivers.filter((product) => product.id !== productId) } })),
      resetLibrariesToDefaults: () => mutate(() => ({ libraries: createSeedLibraries() })),

      setTheme: (theme) => mutate(() => ({ theme })),
      setUnitSystem: (unitSystem) => mutate(() => ({ unitSystem })),
      setActiveTab: (activeTab) => mutate(() => ({ activeTab })),
      setSelectedRunId: (selectedRunId) => mutate(() => ({ selectedRunId })),
    };
  });
}

export const useAppStore = createAppStore();
