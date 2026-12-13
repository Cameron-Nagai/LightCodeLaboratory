import { useWorkspaceStore } from '../../store/useAppStore';
import type { Libraries, Project, ProjectController } from '../../types/models';

export function ControllerPowerSourceSelect({ project, controller, libraries, className }: {
  project: Project;
  controller: ProjectController;
  libraries: Libraries;
  className?: string;
}) {
  const store = useWorkspaceStore();
  const autoOff = project.assumptions.autoPsuEnabled === false;
  const value = controller.powerPsuInstanceId
    ? `psu:${controller.powerPsuInstanceId}`
    : controller.powerDistroInstanceId
      ? `distro:${controller.powerDistroInstanceId}`
      : controller.powerDisconnected
        ? 'off'
        : controller.autoSupply
          ? `bound:${controller.autoSupply.groupId}`
          : 'auto';
  return <select aria-label={`Power source for ${controller.label}`} className={className} value={value} onChange={(event) => {
    const next = event.target.value;
    const update = store.getState().updateProjectController;
    if (next.startsWith('psu:')) {
      update(project.id, controller.id, { powerPsuInstanceId: next.slice(4), powerDistroInstanceId: undefined, autoSupply: undefined, powerDisconnected: undefined });
    } else if (next.startsWith('distro:')) {
      update(project.id, controller.id, { powerDistroInstanceId: next.slice(7), powerPsuInstanceId: undefined, autoSupply: undefined, powerDisconnected: undefined });
    } else if (next === 'off') {
      update(project.id, controller.id, { powerPsuInstanceId: undefined, powerDistroInstanceId: undefined, autoSupply: undefined, powerDisconnected: true });
    } else if (next === 'auto') {
      update(project.id, controller.id, { powerPsuInstanceId: undefined, powerDistroInstanceId: undefined, autoSupply: undefined, powerDisconnected: undefined });
    }
  }}>
    <option value="auto" disabled={autoOff}>{autoOff ? 'Unassigned (automatic PSUs off)' : 'Auto supply'}</option>
    {controller.autoSupply && <option value={`bound:${controller.autoSupply.groupId}`} disabled={autoOff}>{autoOff ? 'Unassigned (automatic PSUs off)' : `Auto supply — ${controller.autoSupply.groupId} (${controller.autoSupply.voltage}V)`}</option>}
    <option value="off">Separate / disconnected</option>
    <optgroup label="Power supplies in this project">
      {project.psus.map((psu) => {
        const psuProduct = libraries.powerSupplies.find((candidate) => candidate.id === psu.psuProductId);
        return <option key={psu.id} value={`psu:${psu.id}`}>{psu.label}{psuProduct ? ` — ${psuProduct.modelNumber} ${psuProduct.voltage}V` : ''}</option>;
      })}
    </optgroup>
    <optgroup label="Power distribution boards">
      {project.distros.map((distro) => {
        const distroProduct = libraries.distros.find((candidate) => candidate.id === distro.distroLibraryId);
        return <option key={distro.id} value={`distro:${distro.id}`}>{distro.label}{distroProduct ? ` — ${distroProduct.name}` : ''} (uses 1 fused output)</option>;
      })}
    </optgroup>
  </select>;
}
