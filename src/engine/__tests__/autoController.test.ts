import { describe, expect, it } from 'vitest';
import { createSeedLibraries } from '../../data/seedLibraries';
import { calculateDataPlan } from '../dataPlan';
import { calculateRunLoad } from '../load';
import { preferredControllerId } from '../autoController';
import { DEFAULT_ASSUMPTIONS } from '../constants';
import type { Project, ProjectController, Run } from '../../types/models';

const libraries = createSeedLibraries();
const DIG_QUAD = 'ctrl-quinled-dig-quad'; // 4 ports × 800 px, 3000 total
const PIXLITE4 = 'ctrl-advatek-pixlite-4-rugged'; // 4 ports × 1020 px
const LED = libraries.leds.find((candidate) => candidate.voltage === 12 && candidate.protocol === 'single_wire')!;

function controller(id: string, libraryId: string, label = id): ProjectController {
  return { id, controllerLibraryId: libraryId, label, protocol: 'Art-Net', ipAddress: '', startUniverse: 0 };
}

function run(id: string, pixels: number, overrides: Partial<Run> = {}): Run {
  return {
    id,
    projectId: 'project-1',
    name: id,
    ledProductId: LED.id,
    inputMode: 'pixels',
    lengthMeters: pixels / (LED.pixelsPerUnit ?? 60),
    pixelCount: pixels,
    brightnessCapPercent: 100,
    wattageMode: 'product_default',
    feedPosition: 'start',
    feedWireLengthMeters: 1,
    ...overrides,
  };
}

function project(runs: Run[], controllers: ProjectController[], assumptions: Partial<Project['assumptions']> = {}): Project {
  return {
    id: 'project-1',
    schemaVersion: 1,
    name: 'Test',
    client: '',
    siteNotes: '',
    mainsVoltage: 120,
    breakerRatingAmps: 15,
    currency: 'USD',
    markupPercent: 0,
    laborHours: 0,
    laborRate: 0,
    taxPercent: 0,
    assumptions: { ...DEFAULT_ASSUMPTIONS, ...assumptions },
    controllers,
    psus: [],
    distros: [],
    runs,
    bomOverrides: {},
    customBomLines: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function planOf(p: Project) {
  const loads = p.runs.map((r) => calculateRunLoad(r, libraries.leds.find((led) => led.id === r.ledProductId)!));
  return calculateDataPlan(p, libraries, loads);
}

describe('automatic controller assignment', () => {
  it('default scope: first-fit automatic allocation with no preferences', () => {
    const p = project([run('a', 100), run('b', 100)], [controller('c1', DIG_QUAD)]);
    const plan = planOf(p);
    expect(plan.assignments.every((a) => a.assigned && !a.manual)).toBe(true);
    expect(plan.assignments.map((a) => a.controllerId)).toEqual(['c1', 'c1']);
    expect(plan.assignments.map((a) => a.port)).toEqual([1, 1]);
  });

  it('reserves dedicated outputs for auto-port runs without splitting explicit chains or moving pins', () => {
    const p = project(
      [
        run('auto', 100),
        run('root', 100, { controllerInstanceId: 'c1' }),
        run('child', 50, { dataFromRunId: 'root' }),
        run('pin1', 100, { controllerInstanceId: 'c1', controllerPort: 1 }),
        run('pin2', 100, { controllerInstanceId: 'c1', controllerPort: 1 }),
        run('another', 100),
        run('overflow', 100),
      ],
      [controller('c1', DIG_QUAD)],
      { autoControllerPortMode: 'onePerOutput' },
    );
    const plan = planOf(p);
    expect(plan.portUsage.map(({ port, runIds }) => [port, runIds])).toEqual([
      [1, ['pin1', 'pin2']],
      [2, ['root', 'child']],
      [3, ['auto']],
      [4, ['another']],
    ]);
    expect(plan.unassignedRunIds).toEqual(['overflow']);
    expect(plan.assignments.find(({ runId }) => runId === 'overflow')?.reason).toContain('No unused compatible output');
  });

  it('uses spare outputs on other controllers only when the model preference permits them', () => {
    const p = project(
      [
        ...Array.from({ length: 5 }, (_, i) => run(`preferred-${i + 1}`, 100, { preferredControllerId: DIG_QUAD })),
        run('unconstrained', 100),
      ],
      [controller('quad', DIG_QUAD), controller('pix', PIXLITE4)],
      { autoControllerScope: 'perRun', autoControllerPortMode: 'onePerOutput' },
    );
    const plan = planOf(p);
    expect(plan.portUsage.filter(({ controllerId }) => controllerId === 'quad').map(({ port }) => port)).toEqual([1, 2, 3, 4]);
    expect(plan.unassignedRunIds).toEqual(['preferred-5']);
    expect(plan.assignments.find(({ runId }) => runId === 'unconstrained')).toMatchObject({ controllerId: 'pix', port: 1, assigned: true });
  });

  it('project-wide scope constrains automatic assignment to the preferred model', () => {
    const p = project(
      [run('a', 100)],
      [controller('quad', DIG_QUAD), controller('pix', PIXLITE4)],
      { autoControllerScope: 'global', preferredControllerId: PIXLITE4 },
    );
    const plan = planOf(p);
    expect(plan.assignments[0].controllerId).toBe('pix');
    expect(plan.assignments[0].assigned).toBe(true);
  });

  it('per-run scope honors distinct preferred models per run', () => {
    const p = project(
      [run('a', 100, { preferredControllerId: DIG_QUAD }), run('b', 100, { preferredControllerId: PIXLITE4 })],
      [controller('quad', DIG_QUAD), controller('pix', PIXLITE4)],
      { autoControllerScope: 'perRun' },
    );
    const plan = planOf(p);
    expect(plan.assignments.find((a) => a.runId === 'a')?.controllerId).toBe('quad');
    expect(plan.assignments.find((a) => a.runId === 'b')?.controllerId).toBe('pix');
  });

  it('preferredControllerId helper: off wins, scope selects the source', () => {
    const base = project([run('a', 100, { preferredControllerId: DIG_QUAD })], [], {
      autoControllerScope: 'perRun',
    });
    expect(preferredControllerId(base, base.runs[0])).toBe(DIG_QUAD);
    expect(preferredControllerId({ ...base, assumptions: { ...base.assumptions, autoControllerEnabled: false } }, base.runs[0])).toBeUndefined();
    const global = project([run('a', 100)], [], { autoControllerScope: 'global', preferredControllerId: PIXLITE4 });
    expect(preferredControllerId(global, global.runs[0])).toBe(PIXLITE4);
    expect(preferredControllerId(project([run('a', 100)], []), run('x', 1))).toBeUndefined();
  });

  it('off: unconstrained runs are unassigned with an actionable reason; exact manual pins still resolve', () => {
    const p = project(
      [run('auto', 100), run('wired', 100, { controllerInstanceId: 'c1', controllerPort: 2 })],
      [controller('c1', DIG_QUAD)],
      { autoControllerEnabled: false },
    );
    const plan = planOf(p);
    const auto = plan.assignments.find((a) => a.runId === 'auto')!;
    const wired = plan.assignments.find((a) => a.runId === 'wired')!;
    expect(auto.assigned).toBe(false);
    expect(auto.reason).toBe('Automatic controller assignment is off. Select a controller and port.');
    expect(wired.assigned).toBe(true);
    expect(wired.manual).toBe(true);
    expect(wired.port).toBe(2);
  });

  it('off: controller-only manual instance is unassigned with the choose-port reason', () => {
    const p = project(
      [run('a', 100, { controllerInstanceId: 'c1' })],
      [controller('c1', DIG_QUAD)],
      { autoControllerEnabled: false },
    );
    const a = planOf(p).assignments[0];
    expect(a.assigned).toBe(false);
    expect(a.reason).toContain('Select a controller and port');
  });

  it('explicit pins are reserved before automatic units regardless of run order', () => {
    // 700px auto is listed FIRST: naive ordering would fill port 1 with it. Pin priority
    // must reserve port 1 for the explicit run first, pushing the automatic run to port 2.
    const p = project(
      [run('auto1', 700), run('pinned', 200, { controllerInstanceId: 'c1', controllerPort: 1 })],
      [controller('c1', DIG_QUAD)],
    );
    const plan = planOf(p);
    const pinned = plan.assignments.find((a) => a.runId === 'pinned')!;
    const auto = plan.assignments.find((a) => a.runId === 'auto1')!;
    expect(pinned.assigned).toBe(true);
    expect(pinned.port).toBe(1);
    expect(auto.assigned).toBe(true);
    expect(auto.port).toBe(2);
  });

  it('manual chains lead the physical channel layout ahead of same-port automatic runs', () => {
    // auto (100) listed first, pinned chain root (200) + chained child (50) share port 1.
    // All fit together, but the manual chain must lead the port's run order.
    const p = project(
      [
        run('auto1', 100),
        run('pinned', 200, { controllerInstanceId: 'c1', controllerPort: 1 }),
        run('child', 50, { dataFromRunId: 'pinned' }),
      ],
      [controller('c1', DIG_QUAD)],
    );
    const plan = planOf(p);
    expect(plan.assignments.every((a) => a.assigned)).toBe(true);
    expect(plan.portUsage[0].port).toBe(1);
    expect(plan.portUsage[0].runIds).toEqual(['pinned', 'child', 'auto1']);
  });

  it('controller-only manual instances are reserved before automatic units', () => {
    const p = project(
      [run('auto1', 700), run('manualish', 700, { controllerInstanceId: 'c1' })],
      [controller('c1', DIG_QUAD)],
    );
    const plan = planOf(p);
    expect(plan.assignments.every((a) => a.assigned)).toBe(true);
    expect(plan.assignments.find((a) => a.runId === 'manualish')?.manual).toBe(true);
  });

  it('chained runs follow the root preference and cumulative capacity', () => {
    const p = project(
      [
        run('root', 400, { preferredControllerId: PIXLITE4 }),
        run('child', 200, { dataFromRunId: 'root' }),
      ],
      [controller('quad', DIG_QUAD), controller('pix', PIXLITE4)],
      { autoControllerScope: 'perRun' },
    );
    const plan = planOf(p);
    const rootA = plan.assignments.find((a) => a.runId === 'root')!;
    const childA = plan.assignments.find((a) => a.runId === 'child')!;
    expect(rootA.controllerId).toBe('pix');
    expect(childA.controllerId).toBe('pix');
    expect(childA.port).toBe(rootA.port);
  });

  it('disconnected runs stay unassigned and untouched', () => {
    const p = project([run('a', 100, { dataDisconnected: true })], [controller('c1', DIG_QUAD)]);
    const a = planOf(p).assignments[0];
    expect(a.assigned).toBe(false);
    expect(a.reason).toBe('Data cable disconnected');
  });

  it('preferred model missing from the library: actionable reason, no fallback', () => {
    const p = project(
      [run('a', 100)],
      [controller('c1', DIG_QUAD)],
      { autoControllerScope: 'global', preferredControllerId: 'ctrl-does-not-exist' },
    );
    const a = planOf(p).assignments[0];
    expect(a.assigned).toBe(false);
    expect(a.reason).toContain('missing from the controller library');
  });

  it('preferred model not added to the project: actionable reason, no fallback to other models', () => {
    const p = project(
      [run('a', 100)],
      [controller('c1', DIG_QUAD)],
      { autoControllerScope: 'global', preferredControllerId: PIXLITE4 },
    );
    const a = planOf(p).assignments[0];
    expect(a.assigned).toBe(false);
    expect(a.reason).toContain('No Advatek PixLite 4 Rugged Mk2 controller added to this project');
  });

  it('preferred model present but full: exhausted reason, no fallback', () => {
    // dig-quad 3000px total; two preference-bound runs exceed it while the other controller is free
    const p = project(
      [run('big1', 800, { preferredControllerId: DIG_QUAD }), run('big2', 800, { preferredControllerId: DIG_QUAD }), run('big3', 800, { preferredControllerId: DIG_QUAD }), run('big4', 800, { preferredControllerId: DIG_QUAD })],
      [controller('quad', DIG_QUAD), controller('pix', PIXLITE4)],
      { autoControllerScope: 'perRun' },
    );
    const plan = planOf(p);
    const assigned = plan.assignments.filter((a) => a.assigned);
    const unassigned = plan.assignments.filter((a) => !a.assigned);
    // 4x800=3200 > 3000 total, so at least one run cannot fit the preferred quad
    expect(unassigned.length).toBeGreaterThan(0);
    expect(unassigned[0].reason).toContain('full or incompatible');
    expect(assigned.every((a) => a.controllerId === 'quad')).toBe(true);
  });

  it('toggling scope never erases stored preferences and auto reuses them', () => {
    const p = project(
      [run('a', 100, { preferredControllerId: DIG_QUAD })],
      [controller('quad', DIG_QUAD), controller('pix', PIXLITE4)],
      { autoControllerScope: 'perRun' },
    );
    expect(planOf(p).assignments[0].controllerId).toBe('quad');
    // switch to global without touching the per-run preference
    const globalP = { ...p, assumptions: { ...p.assumptions, autoControllerScope: 'global' as const, preferredControllerId: PIXLITE4 } };
    expect(planOf(globalP).assignments[0].controllerId).toBe('pix');
    expect(globalP.runs[0].preferredControllerId).toBe(DIG_QUAD); // preserved
    // switch back — per-run preference applies again
    expect(planOf(p).assignments[0].controllerId).toBe('quad');
  });

  it('SPI runs cannot auto-route onto data-only receiver ports while non-clocked runs can', () => {
    const T8 = 'ctrl-advatek-pixlite-t8-s-mk3';
    const spi = libraries.leds.find((candidate) => candidate.protocol === 'spi')!;
    const t8: ProjectController = {
      ...controller('sender', T8),
      expandedMode: true,
      receivers: [{ id: 'board', label: 'Board', receiverProductId: 'rcvr-advatek-pixlite-r4d-s', senderPort: 1 }],
    };
    const p = project(
      [
        run('spi-run', 100, { ledProductId: spi.id, preferredControllerId: T8 }),
        run('plain', 100, { preferredControllerId: T8 }),
      ],
      [t8, controller('quad', DIG_QUAD)],
      { autoControllerScope: 'perRun' },
    );
    const plan = planOf(p);
    const spiAssignment = plan.assignments.find((a) => a.runId === 'spi-run')!;
    const plainAssignment = plan.assignments.find((a) => a.runId === 'plain')!;
    // clocked SPI cannot use the data-only receiver outputs — no silent fallback to the quad
    expect(spiAssignment.assigned).toBe(false);
    expect(spiAssignment.reason).toContain('full or incompatible');
    // non-clocked patches onto the receiver board output of the preferred sender
    expect(plainAssignment.assigned).toBe(true);
    expect(plainAssignment.controllerId).toBe('sender');
    const patch = plan.patchTable.find((entry) => entry.runId === 'plain')!;
    expect(patch.receiverLabel).toBe('Board');
    expect(patch.receiverOutput).toBe(1);
  });
});
