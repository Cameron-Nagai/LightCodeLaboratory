import { resolveEffectiveLedProduct } from '../../engine/load';
import { newLightingModule } from '../../engine/lighting';
import { isNetworkDevice, type LightingModule } from '../../types/lighting';
import { appendAcMain, setMainSource } from '../../engine/mains';
import { newStripInjection, runConfiguration } from '../../engine/runConfiguration';
import type { AppState } from '../../store/useAppStore';
import type { Run } from '../../types/models';
import { droppedRunSettings, type DiagramProps, type DropSources } from './editorGraph';

function lastRunTemplate(project: DiagramProps['project'], libraries: DiagramProps['libraries']): { settings: Partial<Run>; voltage: Run['voltageOverride'] } {
  // Prefer the run the user last configured; otherwise the last array run. Either
  // way, fall back to the most recent run whose LED product still exists, then to
  // library defaults.
  const configured = project.lastConfiguredRunId
    ? project.runs.find((run) => run.id === project.lastConfiguredRunId)
    : undefined;
  const templateRun = [configured, ...[...project.runs].reverse()]
    .find((run) => run && libraries.leds.some((candidate) => candidate.id === run.ledProductId));
  const product = libraries.leds.find((candidate) => candidate.id === templateRun?.ledProductId);
  if (!templateRun || !product) return { settings: {}, voltage: libraries.leds[0]?.voltage };
  return {
    settings: runConfiguration(templateRun),
    voltage: resolveEffectiveLedProduct(templateRun, product).voltage,
  };
}

/**
 * Adds hardware from the wiring diagram toolbar. When the project auto-connect switch is off,
 * nothing is wired automatically: runs start fully disconnected, supplies are disconnected from
 * mains, controllers keep their power and data unassigned, and new AC mains do not rebalance
 * existing feeds. Already wired hardware is never touched.
 */
export function addDiagramHardware(store: AppState, { project, libraries, plan }: DiagramProps, kind: 'mains' | 'run' | 'psu' | 'controller' | 'distro' | 'stepDown' | LightingModule['kind'], sources?: DropSources): string {
  const id = project.id;
  if (isNetworkDevice(kind) || kind === 'decoder' || kind === 'pwmLed') {
    const modules = project.lightingModules ?? [];
    const module = newLightingModule(kind, modules);
    store.updateProject(id, {
      lightingModules: [...modules, module],
      ...(isNetworkDevice(kind) && project.autoConnectDroppedRuns && setMainSource(project, `${kind}:${module.id}`, 'auto')),
    });
    return module.id;
  }
  const automatic = project.autoConnectDroppedRuns === true;
  if (kind === 'run') {
    const template = lastRunTemplate(project, libraries);
    return store.addRun(id, {
      name: `Strip ${project.runs.length + 1}`,
      ...template.settings,
      ...newStripInjection(project.assumptions),
      ...(!automatic || sources ? droppedRunSettings(project, libraries, sources, template.voltage) : {}),
    });
  }
  if (kind === 'psu') return store.addProjectPsu(id, {}, !(automatic && project.assumptions.autoMainsEnabled === true));
  if (kind === 'distro') return store.addProjectDistro(id);
  if (kind === 'stepDown') return store.addProjectStepDown(id);
  if (kind === 'mains') {
    const added = appendAcMain(project);
    if (!automatic) {
      const assignments = { ...added.patch.mainsAssignments };
      for (const feed of plan.powerPlan.mains.feeds) if (feed.mainId) assignments[feed.key] = feed.mainId;
      if (Object.keys(assignments).length) added.patch.mainsAssignments = assignments;
    }
    store.updateProject(id, added.patch);
    return added.id;
  }
  const preferred = project.assumptions.preferredControllerId
    ? libraries.controllers.find((controller) => controller.id === project.assumptions.preferredControllerId)
    : undefined;
  return store.addProjectController(id, {
    ...(preferred ? { controllerLibraryId: preferred.id, label: preferred.name } : { label: `Controller ${project.controllers.length + 1}` }),
    protocol: (preferred ?? libraries.controllers[0])?.protocolsSupported[0] ?? 'Art-Net',
    ...(!automatic ? { powerDisconnected: true, receivers: [] } : {}),
  }, automatic ? undefined : plan.dataPlan.unassignedRunIds);
}
