import type { DistroProduct } from '../types/models';

const notes = 'Listing: 0-32 V DC, 30 A maximum total input. One feed modeled; input terminals support expansion to other modules. Input: 7.62 mm pitch, 30 A per position, 26-10 AWG, 8 mm strip, M3 slotted screw. Output: 5.0 mm pitch, 26-12 AWG, 7 mm strip, M2.5 slotted screw. Factory-installed 3 A fuse per output; listing states up to 10 A with a replacement fuse. Planner uses the 10 A replacement-fuse rating, so verify the datasheet, exact variant, and fuse installed in each output before use.';

function template(size: 6 | 12 | 18): DistroProduct {
  return {
    id: `custom-distro-din-rail-fused-${size}`,
    name: `DIN-Rail Fused DC Distro (${size} Position)`,
    supportedVoltages: [5, 12, 24],
    continuousAmps: 30,
    inputCount: 1,
    inputMaxAmps: 30,
    outputCount: size,
    outputMaxAmps: 10,
    price: 0,
    supplierLink: 'https://www.amazon.com/dp/B08PT3PXSB',
    notes,
    verified: false,
    isCustom: false,
  };
}

export const SEED_DIN_RAIL_DISTROS: readonly DistroProduct[] = [template(6), template(12), template(18)];
