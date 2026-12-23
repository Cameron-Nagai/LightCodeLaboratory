import type { LedProduct, Run } from '../types/models';
import { PIXEL_WATTAGE_PRESETS } from './constants';
import { ledResistance } from './stripCopper';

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

/** Keep the estimated watts per physical LED constant when resizing a strip. */
export function resizeLedProduct(product: LedProduct, pixelsPerUnit: number, ledsPerPixel: number): LedProduct {
  if (pixelsPerUnit === product.pixelsPerUnit && ledsPerPixel === (product.ledsPerPixel ?? 1)) {
    return { ...product, ledsPerPixel };
  }
  const ratedWatts = product.maxWattsPerPixel ?? product.maxWattsPerUnit / product.pixelsPerUnit;
  const scale = product.type === 'strip' ? ledsPerPixel / (product.ledsPerPixel ?? 1) : 1;
  const wattsPerPixel = ratedWatts * scale;
  return {
    ...product, pixelsPerUnit, ledsPerPixel,
    maxWattsPerPixel: product.maxWattsPerPixel === undefined ? undefined : wattsPerPixel,
    maxWattsPerUnit: wattsPerPixel * pixelsPerUnit,
  };
}

export function resolveEffectiveLedProduct(run: Run, product: LedProduct): LedProduct {
  const type = run.ledTypeOverride ?? product.type;
  return resizeLedProduct({
    ...product,
    ...ledResistance(product, type, run.stripCopperOzOverride),
    type,
    voltage: run.voltageOverride ?? product.voltage,
  }, run.pixelsPerMeterOverride ?? product.pixelsPerUnit, run.ledsPerPixelOverride ?? product.ledsPerPixel ?? 1);
}

export function changeWattageMode(run: Run, wattageMode: Run['wattageMode'], product?: LedProduct): Partial<Run> {
  if (product && wattageMode === 'custom_amps' && run.wattageMode === 'custom' && run.customWattsPerPixel) {
    return { wattageMode, customAmpsPerPixel: run.customWattsPerPixel / product.voltage };
  }
  if (product && wattageMode === 'custom' && run.wattageMode === 'custom_amps' && run.customAmpsPerPixel) {
    return { wattageMode, customWattsPerPixel: run.customAmpsPerPixel * product.voltage };
  }
  const density = product && product.pixelsPerUnit * (product.ledsPerPixel ?? 1);
  if (density && wattageMode === 'custom_meter' && run.wattageMode === 'custom_led') {
    return { wattageMode, customWattsPerMeter: run.customWattsPerLed && run.customWattsPerLed * density };
  }
  if (density && wattageMode === 'custom_led' && run.wattageMode === 'custom_meter') {
    return { wattageMode, customWattsPerLed: run.customWattsPerMeter && run.customWattsPerMeter / density };
  }
  return { wattageMode };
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
  const ledsPerPixel = product.ledsPerPixel ?? 1;
  let effectiveWattsPerPixel = product.maxWattsPerPixel ?? product.maxWattsPerUnit / pixelsPerMeter;

  if (run.wattageMode === 'preset') {
    const presetId = run.wattagePresetId ?? product.wattagePresetId;
    const preset = presetId ? PIXEL_WATTAGE_PRESETS[presetId] : undefined;
    if (preset) {
      const scale = product.type === 'strip' ? ledsPerPixel / (preset.ledsPerPixel ?? 1) : 1;
      effectiveWattsPerPixel = preset.wattsPerPixel * scale;
    }
  } else if (run.wattageMode === 'custom_amps' && run.customAmpsPerPixel !== undefined) {
    effectiveWattsPerPixel = run.customAmpsPerPixel * product.voltage;
  } else if (run.wattageMode === 'custom_meter' && run.customWattsPerMeter !== undefined) {
    effectiveWattsPerPixel = run.customWattsPerMeter / pixelsPerMeter;
  } else if (run.wattageMode === 'custom_led' && run.customWattsPerLed !== undefined) {
    effectiveWattsPerPixel = run.customWattsPerLed * ledsPerPixel;
  } else if (run.wattageMode === 'custom' && run.customWattsPerPixel !== undefined) {
    effectiveWattsPerPixel = run.customWattsPerPixel;
  }

  const maxWattsFullWhite = pixels * effectiveWattsPerPixel;
  const watts = maxWattsFullWhite * (run.brightnessCapPercent / 100);
  return {
    runId: run.id,
    pixels,
    ledsPerPixel,
    totalLeds: pixels * ledsPerPixel,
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
