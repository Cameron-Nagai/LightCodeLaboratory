import type { ControllerProduct } from '../../types/models';
import { groupControllersByBrand } from './controllerGroups';

/**
 * Renders controller library products as brand-grouped <optgroup> children for
 * a <select>. Keeps controller pickers categorized consistently across the app.
 */
export function ControllerOptions({ controllers, showPrice = false }: { controllers: ControllerProduct[]; showPrice?: boolean }) {
  return (
    <>
      {groupControllersByBrand(controllers).map((group) => (
        <optgroup key={group.brand} label={group.brand}>
          {group.controllers.map((controller) => (
            <option key={controller.id} value={controller.id}>
              {controller.name}{showPrice ? ` — $${controller.price}` : ''}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  );
}
