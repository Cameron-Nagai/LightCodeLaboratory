import type { LedProduct, LedType, Run, StripCopperOz } from '../types/models';

export const STRIP_COPPER_WEIGHTS = [4, 3, 2, 1] as const;

// 3 oz GS8208, 60 LEDs/m, single end feed: 2 * (11.6 - 10.6) / (2.765 A * 2.225 m).
// Other weights assume identical traces: R(oz) = R(3 oz) * 3 / oz.
const loopOhmsPerMeter: Record<StripCopperOz, number> = {
  4: 0.24375,
  3: 0.325,
  2: 0.4875,
  1: 0.975,
};

export function stripCopperPreset(oz: StripCopperOz) {
  return { stripCopperOz: oz, stripResistanceOhmsPerMeter: loopOhmsPerMeter[oz] };
}

export const DEFAULT_STRIP_COPPER = stripCopperPreset(3);

export function ledResistance(product: LedProduct, type: LedType, override?: Run['stripCopperOzOverride']) {
  if (type !== 'strip') {
    // Switching a strip to a different product type must not carry over an estimated PCB trace rating.
    const fromPreset = product.type === 'strip' && typeof product.stripCopperOz === 'number';
    return { stripCopperOz: undefined, stripResistanceOhmsPerMeter: fromPreset ? 0.02 : product.stripResistanceOhmsPerMeter };
  }
  if (typeof override === 'object') {
    return { stripCopperOz: 'custom' as const, stripResistanceOhmsPerMeter: override.loopOhmsPerMeter };
  }
  const oz = override ?? (product.type === 'strip' ? product.stripCopperOz : DEFAULT_STRIP_COPPER.stripCopperOz);
  return typeof oz === 'number'
    ? stripCopperPreset(oz)
    : { stripCopperOz: oz, stripResistanceOhmsPerMeter: product.stripResistanceOhmsPerMeter };
}
