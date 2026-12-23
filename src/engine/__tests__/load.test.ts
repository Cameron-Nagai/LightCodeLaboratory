import { describe, expect, it } from 'vitest';
import { librariesSchema } from '../../types/schemas';
import { SEED_LED_PRODUCTS } from '../../data/seedLibraries';
import { calculateProjectPlan } from '../index';
import { calculateRunLoad, changeWattageMode, resizeLedProduct, resolveEffectiveLedProduct } from '../load';
import { ledProduct, psuProduct, testLibraries, testProject, testRun } from './helpers';

describe('calculateRunLoad', () => {
  const ws2811 = SEED_LED_PRODUCTS.find((led) => led.id === 'led-ws2811-12v-60led-20px-strip')!;

  it.each(['preset', 'product_default'] as const)('counts WS2811 groups once in %s mode', (wattageMode) => {
    const run = testRun({ wattageMode, lengthMeters: 1 });
    const rated = calculateRunLoad(run, ws2811);
    expect(rated.pixels).toBe(20);
    expect(rated.totalLeds).toBe(60);
    expect(rated.watts).toBeCloseTo(14.4);
    expect(rated.amps).toBeCloseTo(1.2);
    const single = calculateRunLoad({ ...run, ledsPerPixelOverride: 1 }, ws2811);
    expect(single.effectiveWattsPerPixel).toBeCloseTo(0.24);
    expect(single.wattsPerMeter).toBeCloseTo(4.8);
    const regrouped = calculateRunLoad({ ...run, ledsPerPixelOverride: 6, pixelsPerMeterOverride: 10 }, ws2811);
    expect(regrouped.watts).toBeCloseTo(14.4);
    expect(regrouped.pixels).toBe(10);
  });

  it('keeps the six-LED UCS2904 strip preset distinct from a complete puck', () => {
    const products = SEED_LED_PRODUCTS.filter((led) => led.wattagePresetId === 'ucs2904-24v-rgbw');
    const run = testRun({ wattageMode: 'preset', inputMode: 'pixels', pixelCount: 10, ledsPerPixelOverride: 3 });
    expect(calculateRunLoad(run, products.find((led) => led.type === 'strip')!).watts).toBeCloseTo(7.2);
    expect(calculateRunLoad(run, products.find((led) => led.type === 'fixture')!).watts).toBeCloseTo(14.4);
  });

  it('resizes library ratings without losing their entry units', () => {
    const resized = resizeLedProduct({ ...ws2811, maxWattsPerPixel: 0.72 }, 30, 2);
    expect(resized.maxWattsPerPixel).toBeCloseTo(0.48);
    expect(resized.maxWattsPerUnit).toBeCloseTo(14.4);
    const grouped = resizeLedProduct(ledProduct(), 60, 3);
    expect(grouped.maxWattsPerPixel).toBeUndefined();
    expect(grouped.maxWattsPerUnit).toBeCloseTo(54);
  });

  it('sums physical LED and addressable pixel measurements across runs after brightness caps', () => {
    const base = testRun({ ledProductId: ws2811.id, inputMode: 'pixels', pixelCount: 20, feedWireLengthMeters: 0 });
    const plan = calculateProjectPlan(testProject({ runs: [
      { ...base, id: 'a', wattageMode: 'custom_led', customWattsPerLed: 0.24, brightnessCapPercent: 50 },
      { ...base, id: 'b', wattageMode: 'custom', customWattsPerPixel: 0.72 },
    ] }), testLibraries({ leds: [ws2811], powerSupplies: [psuProduct({ voltage: 12 })] }));
    expect(plan.runLoads[0].watts).toBeCloseTo(7.2);
    expect(plan.runLoads[1].watts).toBeCloseTo(14.4);
    expect(plan.powerPlan.psuGroups.reduce((sum, group) => sum + group.groupWatts, 0)).toBeCloseTo(21.6);
  });

  it('keeps current per addressable pixel independent of voltage and LED grouping', () => {
    const run = testRun({ inputMode: 'pixels', pixelCount: 100, ledsPerPixelOverride: 3,
      wattageMode: 'custom_amps', customAmpsPerPixel: 0.06, brightnessCapPercent: 50 });
    expect(calculateRunLoad(run, ws2811).amps).toBeCloseTo(3);
    const load = calculateRunLoad({ ...run, voltageOverride: 24 }, ws2811);
    expect(load.amps).toBeCloseTo(3);
    expect(load.watts).toBeCloseTo(72);
    expect(changeWattageMode(run, 'custom', ws2811).customWattsPerPixel).toBeCloseTo(0.72);
  });

  it('converts W/m using the run density without multiplying grouped LEDs twice', () => {
    const run = testRun({ inputMode: 'pixels', pixelCount: 40, pixelsPerMeterOverride: 20,
      ledsPerPixelOverride: 3, brightnessCapPercent: 50, wattageMode: 'custom_meter', customWattsPerMeter: 14.4 });
    const product = resolveEffectiveLedProduct(run, ws2811);
    const perLed = { ...run, ...changeWattageMode(run, 'custom_led', product) };
    expect(perLed.customWattsPerLed).toBeCloseTo(0.24);
    expect(changeWattageMode(perLed, 'custom_meter', product).customWattsPerMeter).toBeCloseTo(14.4);
    expect(calculateRunLoad(run, ws2811).watts).toBeCloseTo(14.4);
    expect(calculateRunLoad({ ...run, pixelsPerMeterOverride: 40 }, ws2811).watts).toBeCloseTo(7.2);
  });

  it('derives pixels and load from length using product default wattage', () => {
    const load = calculateRunLoad(testRun({ lengthMeters: 5 }), ledProduct());
    expect(load.pixels).toBe(300);
    expect(load.effectiveWattsPerPixel).toBeCloseTo(0.3);
    expect(load.maxWattsFullWhite).toBeCloseTo(90);
    expect(load.watts).toBeCloseTo(90);
    expect(load.amps).toBeCloseTo(18);
    expect(load.voltage).toBe(5);
  });

  it('uses pixel count directly in pixels mode and applies brightness linearly', () => {
    const load = calculateRunLoad(testRun({ inputMode: 'pixels', pixelCount: 100, lengthMeters: 2, brightnessCapPercent: 50 }), ledProduct());
    expect(load.pixels).toBe(100);
    expect(load.lengthMeters).toBe(2);
    expect(load.maxWattsFullWhite).toBeCloseTo(30);
    expect(load.watts).toBeCloseTo(15);
    expect(load.amps).toBeCloseTo(3);
  });

  it('uses preset wattage when selected', () => {
    const load = calculateRunLoad(testRun({ wattageMode: 'preset', wattagePresetId: 'sk6812-5v-rgbw', inputMode: 'pixels', pixelCount: 10 }), ledProduct({ channelsPerPixel: 4 }));
    expect(load.effectiveWattsPerPixel).toBeCloseTo(0.4);
    expect(load.watts).toBeCloseTo(4);
  });

  it('uses custom watts per pixel when provided', () => {
    const load = calculateRunLoad(testRun({ wattageMode: 'custom', customWattsPerPixel: 0.12, inputMode: 'pixels', pixelCount: 20 }), ledProduct());
    expect(load.effectiveWattsPerPixel).toBeCloseTo(0.12);
    expect(load.watts).toBeCloseTo(2.4);
  });

  it('uses a saved per-pixel library rating even when the run overrides density', () => {
    const led = ledProduct({ isCustom: true, type: 'bullet_node', unitMode: 'per_unit', pixelsPerUnit: 50, maxWattsPerUnit: 21, maxWattsPerPixel: 0.42 });
    const libraries = librariesSchema.parse(JSON.parse(JSON.stringify(testLibraries({ leds: [led] }))));
    const run = testRun({ inputMode: 'pixels', pixelCount: 100, pixelsPerMeterOverride: 25 });
    const { runLoads: [load] } = calculateProjectPlan(testProject({ runs: [run] }), libraries);
    expect(load.effectiveWattsPerPixel).toBe(0.42);
    expect(load.watts).toBeCloseTo(42);
    expect(load.wattsPerMeter).toBeCloseTo(10.5);
    expect(calculateRunLoad({ ...run, wattageMode: 'custom', customWattsPerPixel: 0.2 }, libraries.leds[0]).watts).toBeCloseTo(20);
  });


  it('tracks LEDs per pixel and total physical LEDs', () => {
    const load = calculateRunLoad(testRun({ inputMode: 'pixels', pixelCount: 100 }), ledProduct({ ledsPerPixel: 3 }));
    expect(load.ledsPerPixel).toBe(3);
    expect(load.totalLeds).toBe(300);
  });

  it('resolves all per-run LED specification overrides without mutating the library product', () => {
    const product = ledProduct({ voltage: 12, pixelsPerUnit: 20, ledsPerPixel: 3 });
    const run = testRun({
      ledTypeOverride: 'fixture',
      voltageOverride: 24,
      pixelsPerMeterOverride: 10,
      ledsPerPixelOverride: 6,
    });
    const effective = resolveEffectiveLedProduct(run, product);
    expect(effective.type).toBe('fixture');
    expect(effective.voltage).toBe(24);
    expect(effective.pixelsPerUnit).toBe(10);
    expect(effective.ledsPerPixel).toBe(6);
    expect(product.voltage).toBe(12);
    expect(product.pixelsPerUnit).toBe(20);
  });

  it('flows voltage and density overrides through run load and project PSU grouping', () => {
    const led = ledProduct({ voltage: 12, pixelsPerUnit: 20, maxWattsPerUnit: 14.4 });
    const run = testRun({ lengthMeters: 2, voltageOverride: 24, pixelsPerMeterOverride: 10 });
    const load = calculateRunLoad(run, led);
    expect(load.pixels).toBe(20);
    expect(load.voltage).toBe(24);
    expect(load.amps).toBeCloseTo(load.watts / 24);

    const libraries = testLibraries({
      leds: [led],
      powerSupplies: [psuProduct({ id: 'psu-24', voltage: 24, modelNumber: 'LRS-100-24' })],
    });
    const project = testProject({ runs: [run] });
    const plan = calculateProjectPlan(project, libraries);
    expect(plan.powerPlan.runPowerPlans[0].voltage).toBe(24);
    expect(plan.powerPlan.psuGroups[0].voltage).toBe(24);
    expect(plan.runLoads[0].pixels).toBe(20);
  });

  it('derives legacy per-pixel wattage at library density when a run overrides density (GS8208)', () => {
    const gs8208 = SEED_LED_PRODUCTS.find((product) => product.id === 'led-gs8208-12v-60-dual-data-strip')!;
    expect(gs8208.maxWattsPerPixel).toBeUndefined();
    const libraries = testLibraries({ leds: [gs8208] });
    const run = testRun({
      ledProductId: gs8208.id,
      inputMode: 'length',
      lengthMeters: 2.642616,
      pixelCount: 0,
      brightnessCapPercent: 100,
      wattageMode: 'product_default',
      pixelsPerMeterOverride: 90,
    });
    const plan = calculateProjectPlan(testProject({ runs: [run] }), libraries);
    const load = plan.runLoads[0];
    expect(load.pixels).toBe(238);
    expect(load.effectiveWattsPerPixel).toBeCloseTo(0.24);
    expect(load.watts).toBeCloseTo(57.12);
    expect(load.wattsPerMeter).toBeCloseTo(21.6);
    expect(load.amps).toBeCloseTo(4.76);
    expect(plan.powerPlan.runPowerPlans[0].watts).toBeCloseTo(57.12);

    const pixelsMode = calculateRunLoad(
      { ...run, inputMode: 'pixels', pixelCount: 238, pixelsPerMeterOverride: undefined },
      gs8208,
    );
    expect(pixelsMode.pixels).toBe(238);
    expect(pixelsMode.watts).toBeCloseTo(load.watts);
  });
});
