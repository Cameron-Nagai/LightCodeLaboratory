import { appendAcMain } from '../../engine/mains';
import type { AppState } from '../../store/useAppStore';
import { droppedRunSettings, type DiagramProps, type DropSources } from './editorGraph';

/**
 * Adds hardware from the wiring diagram toolbar. When the project auto-connect switch is off,
 * nothing is wired automatically: runs start fully disconnected, supplies are disconnected from
 * mains, controllers keep their power and data unassigned, and new AC mains do not rebalance
 * existing feeds. Already wired hardware is never touched.
 */
export function addDiagramHardware(store: AppState, { project, libraries, plan }: DiagramProps, kind: 'mains' | 'run' | 'psu' | 'controller' | 'distro' | 'stepDown', sources?: DropSources): string {
  const id = project.id;
  const automatic = project.autoConnectDroppedRuns === true;
  if (kind === 'run') return store.addRun(id, { name: `Run ${project.runs.length + 1}`, ...(!automatic || sources ? droppedRunSettings(project, libraries, sources) : {}) });
  if (kind === 'psu') return store.addProjectPsu(id, {}, !automatic);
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
