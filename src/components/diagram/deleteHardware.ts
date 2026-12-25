import { editMains, projectMains } from '../../engine/mains';
import { pruneLightingInputs } from '../../engine/lighting';
import type { AppStore } from '../../store/useAppStore';
import type { Project } from '../../types/models';
import type { HardwareNode } from './editorGraph';

type Hardware = HardwareNode['data'];

function canRemoveHardware(project: Project, { kind, key, senderId }: Hardware): boolean {
  switch (kind) {
    case 'showPc':
    case 'networkSwitch':
    case 'gateway':
    case 'decoder':
    case 'pwmLed': return !!project.lightingModules?.some(m => m.id === key);
    case 'run': return project.runs.some(run => run.id === key);
    case 'psu': return project.psus.some(psu => psu.id === key);
    case 'controller': return project.controllers.some(controller => controller.id === key);
    case 'receiver': return project.controllers.some(controller => controller.id === senderId && controller.receivers?.some(board => board.id === key));
    case 'distro': return project.distros.some(distro => distro.id === key);
    case 'stepDown': return Boolean(project.stepDowns?.some(stepDown => stepDown.id === key));
    case 'mains': {
      const mains = projectMains(project);
      return mains.length > 1 && mains.some(main => main.id === key);
    }
    default: return false;
  }
}

export function isRemovableHardware(project: Project, item: Hardware): boolean {
  return canRemoveHardware(project, item);
}

export function hardwareRemoval(store: AppStore, projectId: string, items: Hardware[]) {
  const project = store.getState().projects.find(candidate => candidate.id === projectId);
  if (!project) return;
  const selectedControllers = new Set(items.filter(item => item.kind === 'controller').map(item => item.key));
  const selectedMains = new Set(items.filter(item => item.kind === 'mains').map(item => item.key));
  const mains = projectMains(project);
  const retainedMain = mains.every(main => selectedMains.has(main.id)) ? mains[0].id : undefined;
  const cascaded = items.filter(item => item.kind === 'receiver' && item.senderId && selectedControllers.has(item.senderId)).length;
  const removable = items.filter(item => canRemoveHardware(project, item) &&
    !(item.kind === 'receiver' && item.senderId && selectedControllers.has(item.senderId)) &&
    !(item.kind === 'mains' && item.key === retainedMain));
  if (!removable.length) return;
  const hasProtected = removable.length + cascaded < items.length;
  const suffix = `${hasProtected ? ' Protected modules stay in the diagram.' : ''}${cascaded ? ' Selected receivers are removed with their controller.' : ''}`;
  return {
    count: removable.length,
    message: removable.length === 1 && items.length === 1
      ? `Remove "${removable[0].label}" from the project and clear its assignments?`
      : `Remove ${removable.length} selected module${removable.length === 1 ? '' : 's'} and clear their assignments?${suffix}`,
    apply: () => store.getState().batchEdits(() => {
      const state = store.getState();
      const removedLighting = new Set(removable.filter(item => item.lighting).map(item => item.key));
      if (removedLighting.size) {
        const lightingModules = pruneLightingInputs((project.lightingModules ?? []).filter(m => !removedLighting.has(m.id)));
        const keys = new Set(removable.flatMap(item => item.lighting && item.mainsKey ? [item.mainsKey] : []));
        state.updateProject(projectId, {
          lightingModules,
          ...(keys.size && {
            mainsAssignments: project.mainsAssignments && Object.fromEntries(Object.entries(project.mainsAssignments).filter(([key]) => !keys.has(key))),
            disconnectedMains: project.disconnectedMains?.filter(key => !keys.has(key)),
          }),
        });
      }
      const removedMains = new Set(removable.filter(item => item.kind === 'mains').map(item => item.key));
      for (const { kind, key, senderId } of removable) {
        if (kind === 'run') state.deleteRun(projectId, key);
        else if (kind === 'psu') state.deleteProjectPsu(projectId, key);
        else if (kind === 'controller') state.deleteProjectController(projectId, key);
        else if (kind === 'receiver' && senderId) state.deleteProjectReceiver(projectId, senderId, key);
        else if (kind === 'distro') state.deleteProjectDistro(projectId, key);
        else if (kind === 'stepDown') state.deleteProjectStepDown(projectId, key);
      }
      const current = store.getState().projects.find(candidate => candidate.id === projectId);
      if (current && removedMains.size) state.updateProject(projectId, editMains(current, projectMains(current).filter(main => !removedMains.has(main.id))));
    }),
  };
}
