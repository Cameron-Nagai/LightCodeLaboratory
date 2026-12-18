import { describe, expect, it } from 'vitest';
import { distroProductSchema } from '../../types/schemas';
import { createSeedLibraries, SEED_DISTROS } from '../seedLibraries';
import { SEED_DIN_RAIL_DISTROS } from '../dinRailDistroTemplates';

const expectedNotes = 'Listing: 0-32 V DC, 30 A maximum total input. One feed modeled; input terminals support expansion to other modules. Input: 7.62 mm pitch, 30 A per position, 26-10 AWG, 8 mm strip, M3 slotted screw. Output: 5.0 mm pitch, 26-12 AWG, 7 mm strip, M2.5 slotted screw. Factory-installed 3 A fuse per output; listing states up to 10 A with a replacement fuse. Planner uses the 10 A replacement-fuse rating, so verify the datasheet, exact variant, and fuse installed in each output before use.';
const supplierUrl = 'https://www.amazon.com/dp/B08PT3PXSB';

describe('seed DIN-rail fused distros', () => {
  it('defines schema-valid conservative public 6, 12, and 18 position models from the supplied listing', () => {
    expect(SEED_DIN_RAIL_DISTROS).toHaveLength(3);
    for (const [index, size] of [6, 12, 18].entries()) {
      const product = SEED_DIN_RAIL_DISTROS[index];
      expect(distroProductSchema.parse(product)).toMatchObject({
        id: `custom-distro-din-rail-fused-${size}`,
        name: `DIN-Rail Fused DC Distro (${size} Position)`,
        supportedVoltages: [5, 12, 24],
        continuousAmps: 30,
        inputCount: 1,
        inputMaxAmps: 30,
        outputCount: size,
        outputMaxAmps: 10,
        price: 0,
        supplierLink: supplierUrl,
        notes: expectedNotes,
        verified: false,
        isCustom: false,
      });
      expect(product.supportedVoltages).not.toContain(48);
    }
  });

  it('is present exactly once in the shared seed distro catalog and seed library copies', () => {
    for (const distros of [SEED_DISTROS, createSeedLibraries().distros]) {
      for (const product of SEED_DIN_RAIL_DISTROS) {
        const matches = distros.filter((candidate) => candidate.id === product.id);
        expect(matches).toHaveLength(1);
        expect(matches[0]).toMatchObject({ outputMaxAmps: 10, inputMaxAmps: 30, supplierLink: supplierUrl, isCustom: false });
        expect(matches[0].supportedVoltages).toEqual([5, 12, 24]);
      }
    }
    const power7Index = SEED_DISTROS.findIndex((product) => product.id === 'distro-quinled-dig-octa-power-7');
    const firstDinIndex = SEED_DISTROS.findIndex((product) => product.id === 'custom-distro-din-rail-fused-6');
    expect(firstDinIndex).toBeGreaterThan(power7Index);
  });
});
