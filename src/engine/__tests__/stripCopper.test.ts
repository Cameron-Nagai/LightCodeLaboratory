import { describe, expect, it } from 'vitest';
import { createSeedLibraries } from '../../data/seedLibraries';
import type { Run } from '../../types/models';
import { calculateProjectPlan } from '../index';
import { resolveEffectiveLedProduct } from '../load';
import { feetToMeters } from '../units';
import { testProject, testRun } from './helpers';

const libraries = createSeedLibraries();
const gs8208 = libraries.leds.find(led => led.chip === 'GS8208')!;
const run = testRun({
  ledProductId: gs8208.id, lengthMeters: feetToMeters(7.3), feedPosition: 'start',
  psuInstanceId: 'supply', feedWireLengthMeters: feetToMeters(10), feedWireGaugeAwg: 18,
});

function power(overrides: Partial<Run>) {
  const project = testProject({
    controllers: [], runs: [{ ...run, ...overrides }],
    psus: [{ id: 'supply', label: '12 V', psuProductId: 'psu-lrs-350-12' }],
  });
  return calculateProjectPlan(project, libraries).powerPlan.runPowerPlans[0];
}

describe('strip copper calibration', () => {
  it('uses the 3 oz reference on every stock strip but not other products', () => {
    for (const product of libraries.leds) {
      if (product.type === 'strip') {
        expect(product, product.id).toMatchObject({ stripCopperOz: 3, stripResistanceOhmsPerMeter: 0.325 });
      } else {
        const effective = resolveEffectiveLedProduct({ ...run, stripCopperOzOverride: 1 }, product);
        expect(effective.stripCopperOz).toBeUndefined();
        expect(effective.stripResistanceOhmsPerMeter).toBe(product.stripResistanceOhmsPerMeter);
      }
    }
  });

  it.each([
    [{ loopOhmsPerMeter: 0.1625 }, 0.5, 1],
    [4, 0.75, 1], [undefined, 1, 1], [2, 1.5, 2], [1, 3, 3],
  ] as const)('models the 2.765 A bench load and stock automatic injections for %s oz', (stripCopperOzOverride, drop, taps) => {
    const bench: Partial<Run> = {
      stripCopperOzOverride, injectionModeOverride: 'manual', wattageMode: 'custom',
      customWattsPerPixel: 2.765 * 12 / 134,
    };
    const single = power(bench);
    expect(single.amps).toBeCloseTo(2.765);
    expect(single.voltageDrop.feedDropVolts).toBeCloseTo(0.353, 3);
    expect(single.voltageDrop.stripDropVolts).toBeCloseTo(drop, 2);
    // Two ideal end feeds lower the worst drop to one quarter, halfway along the strip.
    const injected = power({ ...bench, feedWireLengthMeters: 0, manualInjectionPositionsMeters: [run.lengthMeters] });
    expect(injected.voltageDrop.stripDropVolts).toBeCloseTo(drop / 4, 2);
    expect(injected.circuit?.worstPositionMeters).toBeCloseTo(run.lengthMeters / 2);

    const auto = power({ stripCopperOzOverride });
    expect(auto.amps).toBeCloseTo(2.68);
    expect(auto.injection.injectionCount).toBe(taps);
  });

  it('allows a run to select a preset without changing its custom library resistance', () => {
    const custom = { ...gs8208, stripCopperOz: 'custom' as const, stripResistanceOhmsPerMeter: 0.28 };
    expect(resolveEffectiveLedProduct({ ...run, stripCopperOzOverride: 2 }, custom).stripResistanceOhmsPerMeter).toBe(0.4875);
    expect(resolveEffectiveLedProduct(run, custom).stripResistanceOhmsPerMeter).toBe(0.28);
  });
});
