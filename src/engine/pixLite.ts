import type { ControllerLongRangeSpec, ControllerProduct } from '../types/models';

export const pixLiteReceivers = {
  r1f: { id: 'rcvr-advatek-pixlite-r1f-s', pixelGroundPorts: 1 },
  r2f: { id: 'rcvr-advatek-pixlite-r2f-s', pixelGroundPorts: 2 },
  r4d: { id: 'rcvr-advatek-pixlite-r4d-s', pixelGroundPorts: 4 },
  mk2: { id: 'rcvr-advatek-pixlite-mk2-long-range-receiver', pixelGroundPorts: 2 },
  isolated: { id: 'rcvr-advatek-pixlite-mk2-isolated-receiver', pixelGroundPorts: 2 },
};

const { r1f, r2f, r4d, mk2, isolated } = pixLiteReceivers;

// The mode switch is on the transmitter. Put the recommended receiver first for automatic placement.
export const pixLiteSenders = {
  t8: {
    id: 'ctrl-advatek-pixlite-t8-s-mk3',
    longRange: {
      maxReceivers: 8, differentialPairsPerPort: 4,
      receiverProductIds: [r2f.id, r1f.id],
      expandedReceiverProductIds: [r4d.id, r2f.id],
    },
  },
  t16x: {
    id: 'ctrl-advatek-pixlite-t16x-s-mk3',
    longRange: {
      maxReceivers: 16, differentialPairsPerPort: 2,
      receiverProductIds: [r1f.id],
      expandedReceiverProductIds: [r1f.id, r2f.id],
    },
  },
  mk2: {
    id: 'ctrl-sheet-advatek-pixlite-16-long-range-mk2',
    longRange: {
      maxReceivers: 8, differentialPairsPerPort: 4,
      receiverProductIds: [mk2.id, isolated.id],
    },
  },
} satisfies Record<string, { id: string; longRange: ControllerLongRangeSpec }>;

const links = new Map<string, ControllerLongRangeSpec>(Object.values(pixLiteSenders).map(p => [p.id, p.longRange]));

/** Old snapshots can contain impossible pairings. Apply the hardware limits without rewriting the saved catalog. */
export function longRangeSpec(product: ControllerProduct | undefined) {
  if (!product?.longRange || product.isCustom) return product?.longRange;
  return links.get(product.id) ?? product.longRange;
}

/** Expanded wiring on the R1F-S is not Expanded Mode on the T8-S. */
export function partialPixLitePairing(product: ControllerProduct, expanded: boolean, receiverId: string) {
  if (product.isCustom || product.id !== pixLiteSenders.t8.id) return;
  if (!expanded && receiverId === r1f.id) return 'limited-pinout';
  if (expanded && receiverId === r2f.id) return 'shared-connectors';
}
