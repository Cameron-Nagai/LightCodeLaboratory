import { autoPsuGroupLabel } from '../../engine/autoPsu';
import { useAppStore } from '../../store/useAppStore';
import type { Libraries, Project, ProjectDistro } from '../../types/models';
import { PsuModelSelect } from '../LibraryModelSelect';
import type { PickerProduct } from '../runs/LedProductPicker';

interface Props {
  project: Project;
  libraries: Libraries;
  distro: ProjectDistro;
  autoLabel?: string;
  emptyLabel?: string;
}

export function DistroSupplyPicker({ project, libraries, distro, autoLabel, emptyLabel = 'No PSU assigned' }: Props) {
  const update = useAppStore(state => state.updateProjectDistro);
  const { psuInstanceId, psuProductId, autoSupply } = distro;
  const value = psuInstanceId ? `inst:${psuInstanceId}` : psuProductId ? `prod:${psuProductId}` : autoSupply ? 'auto' : '';
  const supplies: PickerProduct[] = project.psus.map(instance => {
    const model = libraries.powerSupplies.find(p => p.id === instance.psuProductId);
    return {
      id: `inst:${instance.id}`, name: instance.label, badges: ['Project supply'],
      detail: model ? `${model.modelNumber} · ${model.voltage}V · ${model.wattage}W` : 'Missing product',
    };
  });
  if (autoSupply) {
    const disabled = project.assumptions.autoPsuEnabled === false;
    supplies.unshift({
      id: 'auto', disabled, badges: [`${autoSupply.voltage}V`], detail: 'Automatic supply',
      name: disabled ? 'Unassigned (automatic PSUs off)' : `Auto supply — ${autoLabel ?? autoPsuGroupLabel(autoSupply.groupId, libraries)}`,
    });
  }
  return <PsuModelSelect aria-label="Feeding power supply" className="mt-1" products={libraries.powerSupplies}
    value={value} emptyLabel={emptyLabel} missingLabel={psuInstanceId ? 'Missing supply instance' : 'Missing product'}
    extraGroup={{ label: 'Project supplies', products: supplies }} productPrefix="prod:"
    onPick={picked => {
      if (picked === 'auto') return;
      update(project.id, distro.id, {
        psuInstanceId: picked.startsWith('inst:') ? picked.slice(5) : undefined,
        psuProductId: picked.startsWith('prod:') ? picked.slice(5) : undefined,
        autoSupply: undefined,
      });
    }} />;
}
