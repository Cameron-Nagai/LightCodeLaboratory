import type { CalculationAssumptions, Run } from '../types/models';

/** A fresh strip gets its mode and interval from settings, not the last edited strip. */
export function newStripInjection(settings: CalculationAssumptions) {
  const mode = settings.autoInjectionEnabled ? settings.newStripInjectionMode : undefined;
  return {
    injectionModeOverride: mode,
    customInjectionIntervalPixels: mode === 'custom_interval' ? settings.customInjectionIntervalPixels : undefined,
    customInjectionIntervalMeters: mode === 'custom_interval' ? settings.customInjectionIntervalMeters : undefined,
  };
}

/**
 * The configuration a new run inherits from the last configured run: LED product
 * and overrides, sizing, wattage, feed position and wire settings, and injection
 * tuning — never selection, name, notes, or wiring assignments.
 */
export function runConfiguration(run: Run): Partial<Run> {
  return {
    ledProductId: run.ledProductId,
    ledTypeOverride: run.ledTypeOverride,
    voltageOverride: run.voltageOverride,
    pixelsPerMeterOverride: run.pixelsPerMeterOverride,
    ledsPerPixelOverride: run.ledsPerPixelOverride,
    stripCopperOzOverride: run.stripCopperOzOverride,
    inputMode: run.inputMode,
    lengthMeters: run.lengthMeters,
    pixelCount: run.pixelCount,
    brightnessCapPercent: run.brightnessCapPercent,
    wattageMode: run.wattageMode,
    wattagePresetId: run.wattagePresetId,
    customWattsPerPixel: run.customWattsPerPixel,
    customWattsPerLed: run.customWattsPerLed,
    customWattsPerMeter: run.customWattsPerMeter,
    customAmpsPerPixel: run.customAmpsPerPixel,
    feedPosition: run.feedPosition,
    feedWireLengthMeters: run.feedWireLengthMeters,
    dataWireLengthMeters: run.dataWireLengthMeters,
    feedWireGaugeAwg: run.feedWireGaugeAwg,
    injectionGaugesAwg: run.injectionGaugesAwg && { ...run.injectionGaugesAwg },
    manualInjectionPositionsMeters: run.manualInjectionPositionsMeters ? [...run.manualInjectionPositionsMeters] : undefined,
    injectionModeOverride: run.injectionModeOverride,
    customInjectionIntervalPixels: run.customInjectionIntervalPixels,
    customInjectionIntervalMeters: run.customInjectionIntervalMeters,
  };
}
