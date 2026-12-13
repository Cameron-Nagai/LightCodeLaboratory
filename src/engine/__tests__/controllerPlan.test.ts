import { describe, expect, it } from 'vitest';
import { calculateControllerPlan, suggestReceivers } from '../controllerPlan';
import { calculateDataPlan } from '../dataPlan';
import { calculateRunLoad } from '../load';
import { controllerProduct, receiverProduct, testLibraries, testProject, testRun } from './helpers';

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

  it('counts explicit receiver boards including idle boards for the BOM', () => {
    const transmitter = controllerProduct({
      id: 'tx', ports: 16, maxPixelsPerPort: 1020, maxPixelsTotal: 16320,
      longRange: { maxReceivers: 8, receiverProductIds: ['r1', 'r2', 'r4'] },
    });
    const r1 = receiverProduct({ id: 'r1', outputs: 1, maxPixelsPerOutput: 1020, price: 99 });
    const r2 = receiverProduct({ id: 'r2', outputs: 2, maxPixelsPerOutput: 1020, price: 149 });
    const libraries = testLibraries({ controllers: [transmitter], receivers: [r1, r2] });
    const project = {
      ...testProject(),
      controllers: [{
        id: 'tx-1', controllerLibraryId: 'tx', label: 'TX', protocol: 'Art-Net' as const, ipAddress: '', startUniverse: 0,
        receivers: [
          { id: 'board-1', label: 'Connected', receiverProductId: 'r2', senderPort: 1 },
          { id: 'board-2', label: 'Idle', receiverProductId: 'r1' },
          { id: 'board-3', label: 'Second R2', receiverProductId: 'r2', senderPort: 2 },
        ],
      }],
      runs: [testRun({ id: 'run-0', inputMode: 'pixels', pixelCount: 300, lengthMeters: 5, controllerInstanceId: 'tx-1', controllerPort: 1 })],
    };
    const loads = project.runs.map((run) => calculateRunLoad(run, libraries.leds[0]));
    const dataPlan = calculateDataPlan(project, libraries, loads);
    const result = calculateControllerPlan(project, libraries, dataPlan, loads);
    expect(result.receiverPlans).toHaveLength(1);
    const plan = result.receiverPlans[0];
    expect(plan.valid).toBe(true);
    // Actual boards are counted as installed — including the idle disconnected board —
    // rather than fictitious auto-purchased receivers derived from port usage.
    expect(plan.selections).toEqual(expect.arrayContaining([
      expect.objectContaining({ receiver: r2, quantity: 2 }),
      expect.objectContaining({ receiver: r1, quantity: 1 }),
    ]));
    expect(plan.totalCost).toBe(2 * 149 + 99);
    expect(plan.receiversUsed).toBe(3);
    expect(result.receiverCost).toBe(397);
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
