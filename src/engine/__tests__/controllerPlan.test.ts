import { describe, expect, it } from 'vitest';
import { calculateControllerPlan, suggestCheapestControllers, suggestReceivers } from '../controllerPlan';
import { calculateDataPlan } from '../dataPlan';
import { calculateRunLoad } from '../load';
import { controllerProduct, receiverProduct, testLibraries, testProject, testRun } from './helpers';

describe('suggestCheapestControllers', () => {
  const small = controllerProduct({ id: 'small', name: 'Small', ports: 1, maxPixelsPerPort: 500, maxPixelsTotal: 500, price: 40 });
  const medium = controllerProduct({ id: 'medium', name: 'Medium', ports: 2, maxPixelsPerPort: 400, maxPixelsTotal: 800, price: 70 });
  const large = controllerProduct({ id: 'large', name: 'Large', ports: 4, maxPixelsPerPort: 300, maxPixelsTotal: 1200, price: 150 });

  it('finds the cheapest multi-controller set covering ports and pixels', () => {
    const runs = [350, 350, 350].map((pixels, index) => {
      const run = testRun({ id: `run-${index}`, inputMode: 'pixels', pixelCount: pixels, lengthMeters: pixels / 60 });
      return calculateRunLoad(run, testLibraries().leds[0]);
    });
    const result = suggestCheapestControllers(testProject(), { leds: [], controllers: [small], powerSupplies: [], distros: [], receivers: [], accessories: [] }, runs);
    expect(result.valid).toBe(true);
    expect(result.selections).toEqual([expect.objectContaining({ controller: small, quantity: 3 })]);
    expect(result.totalCost).toBe(120);
  });

  it('evaluates mixed-model combinations and selects the lowest cost valid combination', () => {
    const runs = [350, 350, 350].map((pixels, index) => {
      const run = testRun({ id: `run-${index}`, inputMode: 'pixels', pixelCount: pixels, lengthMeters: pixels / 60 });
      return calculateRunLoad(run, testLibraries().leds[0]);
    });
    const result = suggestCheapestControllers(testProject(), { leds: [], controllers: [small, medium, large], powerSupplies: [], distros: [], receivers: [], accessories: [] }, runs);
    expect(result.valid).toBe(true);
    expect(result.totalCost).toBe(110);
    expect(result.selections).toEqual(expect.arrayContaining([
      expect.objectContaining({ controller: small, quantity: 1 }),
      expect.objectContaining({ controller: medium, quantity: 1 }),
    ]));
  });

  it('excludes long-range transmitters since they cannot drive pixels without receivers', () => {
    const transmitter = controllerProduct({
      id: 'cheap-tx', name: 'Cheap TX', ports: 16, maxPixelsPerPort: 1020, maxPixelsTotal: 16320, price: 1,
      longRange: { maxReceivers: 8, receiverProductIds: [] },
    });
    const runs = [300].map((pixels, index) => {
      const run = testRun({ id: `run-${index}`, inputMode: 'pixels', pixelCount: pixels, lengthMeters: pixels / 60 });
      return calculateRunLoad(run, testLibraries().leds[0]);
    });
    const result = suggestCheapestControllers(testProject(), { leds: [], controllers: [transmitter, small], powerSupplies: [], distros: [], receivers: [], accessories: [] }, runs);
    expect(result.valid).toBe(true);
    expect(result.selections).toEqual([expect.objectContaining({ controller: small, quantity: 1 })]);
  });

  it('never includes receiver products as controller candidates', () => {
    const receiverAsLibraryItem = receiverProduct({ id: 'r-cheap', outputs: 16, maxPixelsPerOutput: 1020, price: 1 });
    const libraries = { ...testLibraries(), controllers: [small], receivers: [receiverAsLibraryItem] };
    const runs = [300].map((pixels, index) => {
      const run = testRun({ id: `run-${index}`, inputMode: 'pixels', pixelCount: pixels, lengthMeters: pixels / 60 });
      return calculateRunLoad(run, testLibraries().leds[0]);
    });
    const result = suggestCheapestControllers(testProject(), libraries, runs);
    expect(result.valid).toBe(true);
    expect(result.selections.every((selection) => selection.controller.id === small.id)).toBe(true);
  });

  it('rejects combinations when no controller can hold the largest run on one port', () => {
    const run = testRun({ inputMode: 'pixels', pixelCount: 600, lengthMeters: 10 });
    const load = calculateRunLoad(run, testLibraries().leds[0]);
    const result = suggestCheapestControllers(testProject(), { leds: [], controllers: [small, medium, large], powerSupplies: [], distros: [], receivers: [], accessories: [] }, [load]);
    expect(result.valid).toBe(false);
    expect(result.reason).toMatch(/No library controller combination/);
  });
});

describe('calculateControllerPlan', () => {
  it('summarizes demand, cost, unassigned runs, and overloaded ports', () => {
    const libraries = testLibraries();
    const run = testRun({ inputMode: 'pixels', pixelCount: 501, lengthMeters: 8.35, controllerInstanceId: 'controller-instance-1', controllerPort: 1 });
    const project = { ...testProject(), runs: [run] };
    const load = calculateRunLoad(run, libraries.leds[0]);
    const dataPlan = calculateDataPlan(project, libraries, [load]);
    const result = calculateControllerPlan(project, libraries, dataPlan, [load]);
    expect(result.requiredPorts).toBe(1);
    expect(result.requiredPixels).toBe(501);
    expect(result.largestRunPixels).toBe(501);
    expect(result.projectControllerCost).toBe(200);
    expect(result.unassignedRunIds).toEqual([]);
    expect(result.overloadedPorts).toBe(1);
    expect(result.receiverPlans).toEqual([]);
  });

  it('plans receivers for long-range transmitters from assigned port usage', () => {
    const transmitter = controllerProduct({
      id: 'tx', ports: 16, maxPixelsPerPort: 1020, maxPixelsTotal: 16320,
      longRange: { maxReceivers: 8, receiverProductIds: ['r1', 'r2', 'r4'] },
    });
    const r1 = receiverProduct({ id: 'r1', outputs: 1, maxPixelsPerOutput: 1020, price: 99 });
    const r2 = receiverProduct({ id: 'r2', outputs: 2, maxPixelsPerOutput: 1020, price: 149 });
    const r4 = receiverProduct({ id: 'r4', outputs: 4, maxPixelsPerOutput: 510, price: 175 });
    const libraries = testLibraries({ controllers: [transmitter], receivers: [r1, r2, r4] });
    const project = {
      ...testProject(),
      controllers: [{ id: 'tx-1', controllerLibraryId: 'tx', label: 'TX', protocol: 'Art-Net' as const, ipAddress: '', startUniverse: 0 }],
      runs: [300, 300, 300, 300, 800].map((pixels, index) => testRun({ id: `run-${index}`, inputMode: 'pixels', pixelCount: pixels, lengthMeters: pixels / 60, controllerInstanceId: 'tx-1', controllerPort: index + 1 })),
    };
    const loads = project.runs.map((run) => calculateRunLoad(run, libraries.leds[0]));
    const dataPlan = calculateDataPlan(project, libraries, loads);
    const result = calculateControllerPlan(project, libraries, dataPlan, loads);
    expect(result.receiverPlans).toHaveLength(1);
    const plan = result.receiverPlans[0];
    expect(plan.valid).toBe(true);
    // 4×300px ports fit one R4 (≤510/output); the 800px port needs an R1 or R2 slot.
    expect(plan.selections).toEqual(expect.arrayContaining([
      expect.objectContaining({ receiver: r4, quantity: 1 }),
      expect.objectContaining({ receiver: r1, quantity: 1 }),
    ]));
    expect(plan.totalCost).toBe(175 + 99);
    expect(plan.receiversUsed).toBe(2);
    expect(result.receiverCost).toBe(274);
  });
});

describe('suggestReceivers', () => {
  const r1 = receiverProduct({ id: 'r1', outputs: 1, maxPixelsPerOutput: 1020, price: 99 });
  const r2 = receiverProduct({ id: 'r2', outputs: 2, maxPixelsPerOutput: 1020, price: 149 });
  const r4 = receiverProduct({ id: 'r4', outputs: 4, maxPixelsPerOutput: 510, price: 175 });
  const ports = (pixels: number[]) => pixels.map((value, index) => ({ port: index + 1, pixels: value }));

  it('needs no receivers when no ports are active', () => {
    const result = suggestReceivers(ports([0, 0]), [r1, r2, r4], 8);
    expect(result.valid).toBe(true);
    expect(result.selections).toEqual([]);
  });

  it('prefers the cheapest receiver covering the active ports', () => {
    expect(suggestReceivers(ports([300]), [r1, r2, r4], 8).selections).toEqual([expect.objectContaining({ receiver: r1, quantity: 1 })]);
    expect(suggestReceivers(ports([300, 300]), [r1, r2, r4], 8).totalCost).toBe(149);
    expect(suggestReceivers(ports([300, 300, 300, 300]), [r1, r2, r4], 8).totalCost).toBe(175);
  });

  it('falls back to higher-capacity receivers when ports exceed the cheaper cap', () => {
    const result = suggestReceivers(ports([800, 800, 800, 800]), [r1, r2, r4], 8);
    expect(result.selections).toEqual([expect.objectContaining({ receiver: r2, quantity: 2 })]);
    expect(result.totalCost).toBe(298);
  });

  it('is invalid when a port exceeds every receiver output capacity', () => {
    const result = suggestReceivers(ports([1200]), [r1, r2, r4], 8);
    expect(result.valid).toBe(false);
    expect(result.uncoveredPorts).toEqual([1]);
    expect(result.reason).toMatch(/exceed the 1020-pixel/);
  });

  it('is invalid when ports need more receivers than the transmitter outputs allow', () => {
    const result = suggestReceivers(ports([300, 300, 300]), [r1], 2);
    expect(result.valid).toBe(false);
    expect(result.reason).toMatch(/more than the 2 receiver outputs/);
  });

  it('is invalid when the library has no compatible receivers', () => {
    const result = suggestReceivers(ports([300]), [], 8);
    expect(result.valid).toBe(false);
    expect(result.reason).toMatch(/No compatible receivers/);
  });
});
