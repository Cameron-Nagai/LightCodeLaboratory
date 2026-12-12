import { describe, expect, it } from 'vitest';
import { calculateDataPlan, calculatePortFps, toArtNetAddress } from '../dataPlan';
import { calculateRunLoad } from '../load';
import { controllerProduct, ledProduct, testLibraries, testProject, testRun } from './helpers';

function planFor(run = testRun({ inputMode: 'pixels', pixelCount: 171, lengthMeters: 2.85 }), projectOverrides = {}, libraryOverrides = {}) {
  const libraries = testLibraries(libraryOverrides);
  const project = testProject(projectOverrides);
  const load = calculateRunLoad(run, libraries.leds[0]);
  return calculateDataPlan({ ...project, runs: [run] }, libraries, [load]);
}

describe('toArtNetAddress', () => {
  it('maps zero-based universe 0 to wire Net 0 Subnet 0 Universe 0', () => {
    expect(toArtNetAddress(0, 'zero_based')).toEqual({ displayUniverse: 0, wireUniverse: 0, net: 0, subnet: 0, universe: 0 });
  });

  it('maps one-based display universe 1 to wire universe 0', () => {
    expect(toArtNetAddress(1, 'one_based')).toEqual({ displayUniverse: 1, wireUniverse: 0, net: 0, subnet: 0, universe: 0 });
  });

  it('decomposes large wire universes into net, subnet, and universe nibbles', () => {
    expect(toArtNetAddress(300, 'zero_based')).toMatchObject({ wireUniverse: 300, net: 1, subnet: 2, universe: 12 });
  });
});

describe('calculatePortFps', () => {
  it('models single-wire data time plus reset latch', () => {
    expect(calculatePortFps(170, 3, 'single_wire', 800)).toBeCloseTo(194.17, 2);
  });

  it('uses 32-bit frames for SPI pixels', () => {
    expect(calculatePortFps(100, 3, 'spi', 1000)).toBeCloseTo(308.74, 2);
  });
});

describe('calculateDataPlan', () => {
  it.each([
    { protocol: 'sACN', multicast: undefined, detail: 'Multicast U5' },
    { protocol: 'sACN', multicast: true, detail: 'Multicast U5' },
    { protocol: 'sACN', multicast: false, detail: 'Unicast 192.168.1.50' },
    { protocol: 'E1.31', multicast: true, detail: 'Multicast U5' },
    { protocol: 'E1.31', multicast: false, detail: 'Unicast 192.168.1.50' },
    { protocol: 'Art-Net', multicast: undefined, detail: 'Net 0 / Subnet 0 / Universe 5' },
    { protocol: 'DDP', multicast: undefined, detail: 'Raw pixel stream (no universes)' },
    { protocol: 'WLED', multicast: undefined, detail: 'Native WLED segment' },
  ] as const)('describes $protocol transport (multicast=$multicast)', ({ protocol, multicast, detail }) => {
    const controller = { ...testProject().controllers[0], protocol, multicast, startUniverse: 5, ipAddress: '192.168.1.50' };
    const plan = planFor(undefined, { controllers: [controller] });
    expect(plan.patchTable[0].protocolDetail).toBe(detail);
    expect(plan.patchTable[0].artNet).toMatchObject({ net: 0, subnet: 0, universe: 5 });
  });

  it('patches 171 RGB pixels across a 512-channel universe boundary', () => {
    const plan = planFor();
    expect(plan.patchTable[0]).toMatchObject({ startUniverse: 0, startChannel: 1, endUniverse: 1, endChannel: 1, channels: 513 });
  });

  it('uses 510-channel universes when configured', () => {
    const project = testProject({ assumptions: { ...testProject().assumptions, channelsPerUniverse: 510 } });
    const run = testRun({ inputMode: 'pixels', pixelCount: 171, lengthMeters: 2.85 });
    const libraries = testLibraries();
    const plan = calculateDataPlan({ ...project, runs: [run] }, libraries, [calculateRunLoad(run, libraries.leds[0])]);
    expect(plan.patchTable[0]).toMatchObject({ startUniverse: 0, endUniverse: 1, endChannel: 3, channels: 513 });
    expect(plan.portUsage[0].universesUsed).toBe(2);
  });

  it('counts four channels for RGBW pixels', () => {
    const libraries = testLibraries({ leds: [ledProduct({ channelsPerPixel: 4, colorOrder: 'RGBW' })] });
    const run = testRun({ inputMode: 'pixels', pixelCount: 129, lengthMeters: 2.15 });
    const project = { ...testProject(), runs: [run] };
    const plan = calculateDataPlan(project, libraries, [calculateRunLoad(run, libraries.leds[0])]);
    expect(plan.patchTable[0].channels).toBe(516);
    expect(plan.patchTable[0]).toMatchObject({ endUniverse: 1, endChannel: 4 });
  });

  it('reports one-based Art-Net display while subtracting one on the wire', () => {
    const projectBase = testProject({ assumptions: { ...testProject().assumptions, artNetUniverseIndexing: 'one_based', defaultStartUniverse: 1 } });
    const project = {
      ...projectBase,
      controllers: [{ ...projectBase.controllers[0], startUniverse: 1 }],
    };
    const run = testRun({ inputMode: 'pixels', pixelCount: 10, lengthMeters: 1 });
    const libraries = testLibraries();
    const plan = calculateDataPlan({ ...project, runs: [run] }, libraries, [calculateRunLoad(run, libraries.leds[0])]);
    expect(plan.patchTable[0].startUniverse).toBe(1);
    expect(plan.patchTable[0].artNet).toMatchObject({ displayUniverse: 1, wireUniverse: 0, net: 0, subnet: 0, universe: 0 });
  });

  it('honors configured controller start universes', () => {
    const projectBase = testProject();
    const project = { ...projectBase, controllers: [{ ...projectBase.controllers[0], startUniverse: 5 }] };
    const run = testRun({ inputMode: 'pixels', pixelCount: 10, lengthMeters: 1 });
    const libraries = testLibraries();
    const plan = calculateDataPlan({ ...project, runs: [run] }, libraries, [calculateRunLoad(run, libraries.leds[0])]);
    expect(plan.patchTable[0].startUniverse).toBe(5);
    expect(plan.patchTable[0].artNet.wireUniverse).toBe(5);
  });

  it('honors per-controller Art-Net indexing overrides', () => {
    const projectBase = testProject();
    const project = { ...projectBase, controllers: [{ ...projectBase.controllers[0], startUniverse: 1, artNetIndexingOverride: 'one_based' as const }] };
    const run = testRun({ inputMode: 'pixels', pixelCount: 10, lengthMeters: 1 });
    const libraries = testLibraries();
    const plan = calculateDataPlan({ ...project, runs: [run] }, libraries, [calculateRunLoad(run, libraries.leds[0])]);
    expect(plan.patchTable[0].artNet.wireUniverse).toBe(0);
  });


  it('reports cumulative pixel ranges for chained runs sharing one port', () => {
    const runs = [
      testRun({ id: 'run-a', name: 'A', inputMode: 'pixels', pixelCount: 100, lengthMeters: 1.67, controllerInstanceId: 'controller-instance-1', controllerPort: 1 }),
      testRun({ id: 'run-b', name: 'B', inputMode: 'pixels', pixelCount: 75, lengthMeters: 1.25, controllerInstanceId: 'controller-instance-1', controllerPort: 1 }),
    ];
    const libraries = testLibraries();
    const project = { ...testProject(), runs };
    const loads = runs.map((run) => calculateRunLoad(run, libraries.leds[0]));
    const plan = calculateDataPlan(project, libraries, loads);
    expect(plan.patchTable[0]).toMatchObject({ runId: 'run-a', pixelStart: 1, pixelEnd: 100 });
    expect(plan.patchTable[1]).toMatchObject({ runId: 'run-b', pixelStart: 101, pixelEnd: 175 });
    expect(plan.portUsage[0].pixelCount).toBe(175);
  });

  it('flags refresh rates below the configured 30 FPS warning threshold', () => {
    const run = testRun({ inputMode: 'pixels', pixelCount: 1500, lengthMeters: 25 });
    const libraries = testLibraries({ controllers: [controllerProduct({ maxPixelsPerPort: 2000, maxPixelsTotal: 8000 })] });
    const project = { ...testProject(), runs: [run] };
    const plan = calculateDataPlan(project, libraries, [calculateRunLoad(run, libraries.leds[0])]);
    expect(plan.portUsage[0].maxFps).toBeLessThan(30);
    expect(plan.portUsage[0].lowFpsWarning).toBe(true);
  });

  it('flags manual port assignments exceeding maxPixelsPerPort', () => {
    const run = testRun({ inputMode: 'pixels', pixelCount: 501, lengthMeters: 8.35, controllerInstanceId: 'controller-instance-1', controllerPort: 1 });
    const libraries = testLibraries();
    const project = { ...testProject(), runs: [run] };
    const plan = calculateDataPlan(project, libraries, [calculateRunLoad(run, libraries.leds[0])]);
    expect(plan.assignments[0]).toMatchObject({ assigned: true, manual: true, port: 1 });
    expect(plan.portUsage[0]).toMatchObject({ pixelCount: 501, overloaded: true });
  });

  it('auto-selects the first suitable port when only a controller is manually selected', () => {
    const runs = [
      testRun({ id: 'run-a', inputMode: 'pixels', pixelCount: 400, lengthMeters: 6.67, controllerInstanceId: 'controller-instance-1' }),
      testRun({ id: 'run-b', inputMode: 'pixels', pixelCount: 400, lengthMeters: 6.67, controllerInstanceId: 'controller-instance-1' }),
    ];
    const libraries = testLibraries({ controllers: [controllerProduct({ maxPixelsPerPort: 500, maxPixelsTotal: 2000 })] });
    const project = { ...testProject(), runs };
    const loads = runs.map((run) => calculateRunLoad(run, libraries.leds[0]));
    const plan = calculateDataPlan(project, libraries, loads);
    expect(plan.assignments).toEqual([
      expect.objectContaining({ runId: 'run-a', port: 1, assigned: true, manual: true }),
      expect.objectContaining({ runId: 'run-b', port: 2, assigned: true, manual: true }),
    ]);
  });

  it('first-fit auto-assigns runs without splitting them across ports', () => {
    const runs = [
      testRun({ id: 'run-a', name: 'A', inputMode: 'pixels', pixelCount: 400, lengthMeters: 6.67 }),
      testRun({ id: 'run-b', name: 'B', inputMode: 'pixels', pixelCount: 400, lengthMeters: 6.67 }),
    ];
    const libraries = testLibraries({ controllers: [controllerProduct({ maxPixelsPerPort: 500, maxPixelsTotal: 2000 })] });
    const project = { ...testProject(), runs };
    const loads = runs.map((run) => calculateRunLoad(run, libraries.leds[0]));
    const plan = calculateDataPlan(project, libraries, loads);
    expect(plan.assignments).toEqual([
      expect.objectContaining({ runId: 'run-a', port: 1, assigned: true }),
      expect.objectContaining({ runId: 'run-b', port: 2, assigned: true }),
    ]);
    expect(plan.portUsage).toHaveLength(2);
  });
});
