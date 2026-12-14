import { Fragment } from 'react';
import type { ControllerProduct, ReceiverProduct } from '../../types/models';
import { groupControllersByBrand } from './controllerGroups';
import { receiverPickValue } from './receiverPick';

/**
 * Infers a receiver board's brand from its name. Receiver products carry no
 * manufacturer field, so the longest matching controller brand prefix wins
 * ("Experience Lights Genius…" → "Experience Lights", not just "Experience"),
 * falling back to the leading name token.
 */
export function receiverBrand(receiver: ReceiverProduct, brands: string[]): string {
  const name = receiver.name.trim();
  const match = brands
    .filter((brand) => name.toLowerCase().startsWith(brand.toLowerCase()))
    .sort((a, b) => b.length - a.length)[0];
  if (match) return match;
  const first = name.split(/[\s-]/)[0];
  return first && first.length > 1 ? first : 'Other';
}

/**
 * Renders controller library products as brand-grouped <optgroup> children for
 * a <select>. Keeps controller pickers categorized consistently across the app.
 * When `receivers` is provided (add-hardware pickers only), long-range receiver
 * boards render in a "<Brand> Receiver boards" optgroup directly after that
 * brand's controllers — receiver brands without a matching controller group are
 * appended at the end. Values are `receiver:`-prefixed so they never collide
 * with controller product ids. `receiversUnavailableNote` disables the receiver
 * options with an explanatory suffix — used in controller model dropdowns when
 * no long-range sender can host a board.
 */
export function ControllerOptions({ controllers, receivers, showPrice = false, receiversUnavailableNote }: { controllers: ControllerProduct[]; receivers?: ReceiverProduct[]; showPrice?: boolean; receiversUnavailableNote?: string }) {
  const controllerGroups = groupControllersByBrand(controllers);
  const receiverGroups = new Map<string, ReceiverProduct[]>();
  for (const receiver of receivers ?? []) {
    const brand = receiverBrand(receiver, controllerGroups.map((group) => group.brand));
    const list = receiverGroups.get(brand) ?? [];
    list.push(receiver);
    receiverGroups.set(brand, list);
  }
  for (const list of receiverGroups.values()) list.sort((a, b) => a.name.localeCompare(b.name));
  const receiverOptions = (list: ReceiverProduct[]) => list.map((receiver) => (
    <option key={receiver.id} value={receiverPickValue(receiver.id)} disabled={Boolean(receiversUnavailableNote)}>
      {receiver.name}{showPrice ? ` — $${receiver.price}` : ''}{receiversUnavailableNote ? ` (${receiversUnavailableNote})` : ''}
    </option>
  ));
  const orphanBrands = [...receiverGroups.keys()].filter((brand) => !controllerGroups.some((group) => group.brand === brand)).sort();
  return (
    <>
      {controllerGroups.map((group) => (
        <Fragment key={group.brand}>
          <optgroup label={group.brand}>
            {group.controllers.map((controller) => (
              <option key={controller.id} value={controller.id}>
                {controller.name}{showPrice ? ` — $${controller.price}` : ''}
              </option>
            ))}
          </optgroup>
          {receiverGroups.has(group.brand) && (
            <optgroup label={`${group.brand} Receiver boards`}>
              {receiverOptions(receiverGroups.get(group.brand) ?? [])}
            </optgroup>
          )}
        </Fragment>
      ))}
      {orphanBrands.map((brand) => (
        <optgroup key={brand} label={`${brand} Receiver boards`}>
          {receiverOptions(receiverGroups.get(brand) ?? [])}
        </optgroup>
      ))}
    </>
  );
}
