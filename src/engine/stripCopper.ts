import type { LedProduct, LedType, StripCopperOz } from '../types/models';

export const STRIP_COPPER_WEIGHTS = [3, 2, 1] as const;

// 3 oz GS8208, 60 LEDs/m, single end feed: 2 * (11.6 - 10.6) / (2.765 A * 2.225 m).
// Until measured, thinner weights assume identical traces: R(oz) = R(3 oz) * 3 / oz.
const loopOhmsPerMeter: Record<StripCopperOz, number> = {
  3: 0.325,
  2: 0.4875,
  1: 0.975,
};

export function stripCopperPreset(oz: StripCopperOz) {
  return { stripCopperOz: oz, stripResistanceOhmsPerMeter: loopOhmsPerMeter[oz] };
}

export const DEFAULT_STRIP_COPPER = stripCopperPreset(3);

export function ledResistance(product: LedProduct, type: LedType, override?: StripCopperOz) {
  if (type !== 'strip') {
    // Switching a strip to a different product type must not carry over an estimated PCB trace rating.
    const fromPreset = product.type === 'strip' && typeof product.stripCopperOz === 'number';
    return { stripCopperOz: undefined, stripResistanceOhmsPerMeter: fromPreset ? 0.02 : product.stripResistanceOhmsPerMeter };
  }
  const oz = override ?? (product.type === 'strip' ? product.stripCopperOz : DEFAULT_STRIP_COPPER.stripCopperOz);
  return typeof oz === 'number'
    ? stripCopperPreset(oz)
    : { stripCopperOz: oz, stripResistanceOhmsPerMeter: product.stripResistanceOhmsPerMeter };
}
