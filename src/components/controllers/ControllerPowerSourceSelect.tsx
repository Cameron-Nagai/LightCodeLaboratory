import { positiveBar, suppliesPower } from '../../engine/busBar';
import { useWorkspaceStore } from '../../store/useAppStore';
import type { MainsPlan } from '../../engine';
import { MainsSourceSelect } from '../MainsSettings';
import type { Libraries, Project, ProjectController, Voltage } from '../../types/models';

export function ControllerPowerSourceSelect({ project, controller, libraries, className, mains }: {
  project: Project;
  controller: ProjectController;
  libraries: Libraries;
  className?: string;
  mains?: MainsPlan;
}) {
  const store = useWorkspaceStore();
  const product = libraries.controllers.find((candidate) => candidate.id === controller.controllerLibraryId);
  if (product?.acInput && mains) {
    const variants = product.pixelPower?.builtInSupply?.map((variant) => variant.voltage) ?? [];
    return <div className="grid gap-1">
      <MainsSourceSelect project={project} mains={mains} supplyKey={`controller:${controller.id}`} />
      {variants.length > 0 && <select aria-label={`Internal power supply version for ${controller.label}`} className={className} value={controller.internalSupplyVoltage ?? ''} onChange={(event) => {
        const voltage = event.target.value ? Number(event.target.value) as Voltage : undefined;
        store.getState().updateProjectController(project.id, controller.id, {
          internalSupplyVoltage: voltage,
          powerPsuInstanceId: undefined,
          powerDistroInstanceId: undefined,
          distroOutput: undefined,
          psuOutput: undefined,
          autoSupply: undefined,
          powerDisconnected: undefined,
        });
      }}>
        <option value="">Internal power supply version — select</option>
        {variants.map((voltage) => <option key={voltage} value={voltage}>Factory {voltage}V version</option>)}
      </select>}
    </div>;
  }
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
      {project.distros.filter(suppliesPower).map((distro) => {
        const distroProduct = libraries.distros.find((candidate) => candidate.id === distro.distroLibraryId);
        return <option key={distro.id} value={`distro:${distro.id}`}>{distro.label}{distroProduct ? ` — ${distroProduct.name}` : ''} {distro.distroLibraryId === positiveBar ? '(unfused branch)' : '(uses 1 fused output)'}</option>;
      })}
    </optgroup>
  </select>;
}
