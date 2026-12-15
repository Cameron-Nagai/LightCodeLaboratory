import type { LedProduct, Run } from '../types/models';
import { PIXEL_WATTAGE_PRESETS } from './constants';

export interface RunLoad {
  runId: string;
  pixels: number;
  ledsPerPixel: number;
  totalLeds: number;
  lengthMeters: number;
  effectiveWattsPerPixel: number;
  maxWattsFullWhite: number;
  watts: number;
  amps: number;
  voltage: LedProduct['voltage'];
  wattsPerMeter: number;
  pixelsPerMeter: number;
}

/** Applies optional per-run LED specification overrides without mutating the library product. */
export function resolveEffectiveLedProduct(run: Run, product: LedProduct): LedProduct {
  return {
    ...product,
    type: run.ledTypeOverride ?? product.type,
    voltage: run.voltageOverride ?? product.voltage,
    pixelsPerUnit: run.pixelsPerMeterOverride ?? product.pixelsPerUnit,
    ledsPerPixel: run.ledsPerPixelOverride ?? product.ledsPerPixel ?? 1,
  };
}

/**
 * Derives electrical load from pixel count and the product's per-pixel rating,
 * falling back to maxWattsPerUnit / pixelsPerUnit at the original library density
 * for legacy ratings (a run's density override resizes the strip but must not
 * rescale its per-pixel power):
 * watts = pixels * wattsPerPixel * brightnessCapPercent / 100. Current is P/V.
 */
export function calculateRunLoad(run: Run, baseProduct: LedProduct): RunLoad {
  const product = resolveEffectiveLedProduct(run, baseProduct);
  const pixelsPerMeter = product.pixelsPerUnit;
  const pixels = run.inputMode === 'pixels' ? run.pixelCount : Math.ceil(run.lengthMeters * pixelsPerMeter);
  const lengthMeters = run.inputMode === 'length' ? run.lengthMeters : run.lengthMeters || pixels / pixelsPerMeter;
  const productWattsPerPixel = baseProduct.maxWattsPerPixel ?? baseProduct.maxWattsPerUnit / baseProduct.pixelsPerUnit;
  let effectiveWattsPerPixel = productWattsPerPixel;

  if (run.wattageMode === 'preset') {
    const presetId = run.wattagePresetId ?? product.wattagePresetId;
    const preset = presetId ? PIXEL_WATTAGE_PRESETS[presetId] : undefined;
    if (preset) effectiveWattsPerPixel = preset.wattsPerPixel;
  } else if (run.wattageMode === 'custom' && run.customWattsPerPixel !== undefined) {
    effectiveWattsPerPixel = run.customWattsPerPixel;
  }

  const maxWattsFullWhite = pixels * effectiveWattsPerPixel;
  const watts = maxWattsFullWhite * (run.brightnessCapPercent / 100);
  return {
    runId: run.id,
    pixels,
    ledsPerPixel: product.ledsPerPixel ?? 1,
    totalLeds: pixels * (product.ledsPerPixel ?? 1),
    lengthMeters,
    effectiveWattsPerPixel,
    maxWattsFullWhite,
    watts,
    amps: watts / product.voltage,
    voltage: product.voltage,
    wattsPerMeter: pixelsPerMeter * effectiveWattsPerPixel,
    pixelsPerMeter,
  };
}
