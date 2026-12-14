import { describe, expect, it } from 'vitest';
import { createSeedLibraries } from '../../data/seedLibraries';
import { calculateProjectPlan } from '..';
import { calculateDataPlan } from '../dataPlan';
import { calculateRunLoad } from '../load';
import { validateProjectPlan } from '../validation';
import {
  chainOfLogicalPort,
  controllerMaxPixelsPerPort,
  controllerOutputs,
  controllerPortCount,
  localOutputCount,
  senderPortNumbers,
} from '../receivers';
import { F16V4_LAYOUTS, falconF16v4ChainPorts, falconF16v4Layout, falconF16v4LocalPorts } from '../falconF16v4';
import type { FalconF16v4BoardMode, Libraries, Project, ProjectController } from '../../types/models';
import { testProject, testRun } from './helpers';

const F16V4 = 'ctrl-falcon-f16v4';
const SRX1 = 'rcvr-falcon-srx1-v5';

function f16v4(mode?: FalconF16v4BoardMode, overrides: Partial<ProjectController> = {}): ProjectController {
  return {
    id: 'ctrl-1',
    label: 'F16v4',
    controllerLibraryId: F16V4,
    protocol: 'E1.31',
    ipAddress: '192.168.1.71',
    startUniverse: 0,
    f16v4BoardMode: mode,
    ...overrides,
  };
}

function board(id: string, receiverProductId: string, senderPort: number | undefined) {
  return { id, label: id, receiverProductId, senderPort };
}

// mode, firmware ports, max pixels per port, planner local output count, active chain port ids
const TABLE: Array<[number, number, number, number, number[]]> = [
  [0, 16, 1024, 16, []],
  [1, 24, 1024, 16, [1, 2]],
  [2, 32, 1024, 32, []],
  [3, 40, 704, 32, [1, 2]],
  [4, 32, 1024, 16, [3, 4, 5, 6]],
  [5, 40, 704, 16, [1, 2, 3, 4, 5, 6]],
  [6, 48, 704, 48, []],
  [7, 48, 704, 32, [7, 8, 9, 10]],
  [8, 48, 704, 32, [3, 4, 5, 6]],
  [9, 48, 704, 16, [3, 4, 5, 6, 7, 8, 9, 10]],
];

describe('F16v4 Board Configuration geometry', () => {
  const libraries = createSeedLibraries();
  const product = libraries.controllers.find((c) => c.id === F16V4)!;

  it.each(TABLE)('mode %i: %i firmware ports, %i px, %i locals, chains %j', (mode, firmware, maxPixels, locals, chains) => {
    const ctrl = f16v4(mode as FalconF16v4BoardMode);
    const layout = falconF16v4Layout(product, ctrl)!;
    expect(layout.pixelPorts).toBe(firmware);
    expect(controllerPortCount(product, ctrl)).toBe(firmware);
    expect(controllerMaxPixelsPerPort(product, ctrl)).toBe(maxPixels);
    expect(localOutputCount(product, ctrl)).toBe(locals);
    expect(falconF16v4LocalPorts(layout)).toHaveLength(locals);
    expect(senderPortNumbers(product, ctrl)).toEqual(chains);
    // Receiver-addressed outputs share the mode's cap too.
    const withBoard = controllerOutputs(f16v4(mode as FalconF16v4BoardMode, {
      receivers: chains.length ? [board('b1', SRX1, chains[0])] : [],
    }), libraries);
    for (const output of withBoard) expect(output.maxPixelsPerPort).toBeLessThanOrEqual(maxPixels);
  });

  it('mode 8 includes local port 33 but not 17 (differential occupies the first expansion block)', () => {
    const locals = falconF16v4LocalPorts(falconF16v4Layout(product, f16v4(8))!);
    expect(locals).toContain(33);
    expect(locals).not.toContain(17);
    expect(locals).toContain(16);
  });

  it('legacy projects without a mode keep port 17 as receiver A on onboard RCVR1', () => {
    const ctrl = f16v4(undefined, { receivers: [board('b1', SRX1, 1)] });
    delete ctrl.f16v4BoardMode;
    const outputs = controllerOutputs(ctrl, libraries);
    const first = outputs.find((o) => o.receiver?.id === 'b1' && o.output === 1)!;
    expect(first.port).toBe(17);
    expect(first.label).toBe('b1 · Onboard RCVR1 · 17A');
    expect(first.sharedPixelBudgetPort).toBe(17);
  });

  it('mode 3 labels RCVR1 firmware port 33A and keeps local 17 distinct from receiver logical 49', () => {
    const ctrl = f16v4(3, { receivers: [board('b1', SRX1, 1)] });
    const outputs = controllerOutputs(ctrl, libraries);
    const first = outputs.find((o) => o.receiver?.id === 'b1' && o.output === 1)!;
    expect(first.port).toBe(49);
    expect(first.label).toBe('b1 · Onboard RCVR1 · 33A');
    const local17 = outputs.find((o) => o.port === 17)!;
    expect(local17.receiver).toBeUndefined();
    expect(local17.label).toContain('Expansion');
    expect(outputs.filter((o) => o.port === 49)).toHaveLength(1);
  });

  it('chainOfLogicalPort is undefined for inactive jacks', () => {
    expect(chainOfLogicalPort(product, 17, f16v4(1))).toBe(1);
    // Mode 1 has only chains 1-2: chain 3's logical block is not active.
    expect(chainOfLogicalPort(product, 65, f16v4(1))).toBeUndefined();
    expect(chainOfLogicalPort(product, 1, f16v4(1))).toBeUndefined();
  });

  it('covers every documented mode in the layout table', () => {
    expect(F16V4_LAYOUTS).toHaveLength(10);
    expect(falconF16v4ChainPorts(falconF16v4Layout(product, f16v4(7))!).map((jack) => jack.shortLabel)).toEqual(
      ['EXP2-1', 'EXP2-2', 'EXP2-3', 'EXP2-4'],
    );
  });
});

function chainProject(ctrl: ProjectController, runs: Array<{ id: string; pixelCount: number; controllerPort?: number; auto?: boolean }>): { project: Project; libraries: Libraries } {
  const libraries = createSeedLibraries();
  const led = libraries.leds.find((l) => l.voltage === 12 && l.protocol === 'single_wire' && l.unitMode === 'per_meter')!;
  return {
    libraries,
    project: testProject({
      controllers: [ctrl],
      runs: runs.map((run) => testRun({
        id: run.id,
        projectId: 'project-1',
        name: run.id,
        ledProductId: led.id,
        inputMode: 'pixels',
        pixelCount: run.pixelCount,
        lengthMeters: run.pixelCount / (led.unitMode === 'per_meter' ? led.pixelsPerUnit : 60),
        controllerInstanceId: run.controllerPort !== undefined ? ctrl.id : undefined,
        controllerPort: run.controllerPort,
      })),
    }),
  };
}

describe('F16v4 numbered-port pixel budgets', () => {
  it('shares each numbered firmware port across SmartReceivers A–F on the same jack', async () => {
    // Mode 7: EXP2-1 is sender port 7, firstPixelPort 33; chain base 48 + 6 * 24 = 192.
    // Board A outputs 1-4 → logical 193-196 (33A-36A); board B outputs 1-4 → 197-200 (33B-36B).
    const ctrl = f16v4(7, { receivers: [board('bA', SRX1, 7), board('bB', SRX1, 7)] });
    const outputs = controllerOutputs(ctrl, createSeedLibraries());
    expect(outputs.find((o) => o.port === 193)?.label).toBe('bA · Expansion 2 RJ45 1 · 33A');
    expect(outputs.find((o) => o.port === 197)?.label).toBe('bB · Expansion 2 RJ45 1 · 33B');
    expect(outputs.find((o) => o.port === 194)?.label).toBe('bA · Expansion 2 RJ45 1 · 34A');
    expect(outputs.find((o) => o.port === 193)?.sharedPixelBudgetPort).toBe(33);
    expect(outputs.find((o) => o.port === 197)?.sharedPixelBudgetPort).toBe(33);
    expect(outputs.find((o) => o.port === 194)?.sharedPixelBudgetPort).toBe(34);

    const { project, libraries } = chainProject(ctrl, [
      { id: 'r1', pixelCount: 600, controllerPort: 193 },
      { id: 'r2', pixelCount: 250, controllerPort: 197 },
      { id: 'r3', pixelCount: 600, controllerPort: 194 },
    ]);
    const plan = calculateProjectPlan(project, libraries);
    const issues = validateProjectPlan(project, libraries, plan);
    expect(issues.filter((i) => i.code === 'receiver-duplicate-port')).toHaveLength(0);
    const overloads = issues.filter((i) => i.code === 'receiver-chain-pixel-overload');
    expect(overloads).toHaveLength(1);
    expect(overloads[0].message).toContain('Differential pixel port 33');
    expect(overloads[0].message).toContain('850');
    expect(overloads[0].message).toContain('704');
    // Internal sparse logical IDs drive state; patches carry the physical firmware address.
    const patch = plan.dataPlan.patchTable.find((entry) => entry.runId === 'r1');
    expect(patch?.port).toBe(193);
    expect(patch?.hardwareAddress).toEqual({ pixelPort: '33A', senderJack: 'EXP2-1' });
    const { generatePatchTableCsv } = await import('../../export/csvExport');
    expect(generatePatchTableCsv(project, plan)).toContain('r1,F16v4,33A,bA,EXP2-1,1');
  });

  it('does not flag numbered ports whose combined load fits the budget', () => {
    const ctrl = f16v4(7, { receivers: [board('bA', SRX1, 7), board('bB', SRX1, 7)] });
    const { project, libraries } = chainProject(ctrl, [
      { id: 'r1', pixelCount: 400, controllerPort: 193 },
      { id: 'r2', pixelCount: 300, controllerPort: 197 },
    ]);
    const issues = validateProjectPlan(project, libraries, calculateProjectPlan(project, libraries));
    expect(issues.filter((i) => i.code === 'receiver-chain-pixel-overload')).toHaveLength(0);
  });

  it('auto assignment avoids a numbered port whose shared lane is full', () => {
    const ctrl = f16v4(7, { receivers: [board('bA', SRX1, 7), board('bB', SRX1, 7)] });
    const libraries = createSeedLibraries();
    const led = libraries.leds.find((l) => l.voltage === 12 && l.protocol === 'single_wire' && l.unitMode === 'per_meter')!;
    // Fill every local port with a manual 500px run so a 400px automatic run cannot fit locally.
    const manualLocals = falconF16v4LocalPorts(falconF16v4Layout(
      libraries.controllers.find((c) => c.id === F16V4)!, ctrl,
    )!).map((port) => testRun({
      id: `local-${port}`,
      projectId: 'project-1',
      name: `local-${port}`,
      ledProductId: led.id,
      inputMode: 'pixels',
      pixelCount: 500,
      lengthMeters: 500 / 60,
      controllerInstanceId: ctrl.id,
      controllerPort: port,
    }));
    const fixed = testRun({
      id: 'fixed', projectId: 'project-1', name: 'fixed', ledProductId: led.id,
      inputMode: 'pixels', pixelCount: 600, lengthMeters: 10,
      controllerInstanceId: ctrl.id, controllerPort: 193,
    });
    const auto = testRun({
      id: 'auto', projectId: 'project-1', name: 'auto', ledProductId: led.id,
      inputMode: 'pixels', pixelCount: 400, lengthMeters: 400 / 60,
    });
    const project = testProject({ controllers: [ctrl], runs: [...manualLocals, fixed, auto] });
    const loads = project.runs.map((r) => calculateRunLoad(r, led));
    const plan = calculateDataPlan(project, libraries, loads);
    const patch = plan.assignments.find((a) => a.runId === 'auto');
    expect(patch?.assigned).toBe(true);
    expect(patch?.port).toBe(194);
    // Lane 33 logical ports (193, 197) must not have been chosen.
    expect([193, 197]).not.toContain(patch?.port);
  });

  it('flags a manual run over the reduced 704-pixel cap on 48-port modes', () => {
    const { project, libraries } = chainProject(f16v4(6), [
      { id: 'r1', pixelCount: 800, controllerPort: 1 },
    ]);
    const issues = validateProjectPlan(project, libraries, calculateProjectPlan(project, libraries));
    expect(issues.some((i) => i.code === 'port-overload')).toBe(true);
  });

  it('auto assignment honors the lower cap on 48-port modes but not on 1024-cap modes', () => {
    const libraries = createSeedLibraries();
    const led = libraries.leds.find((l) => l.voltage === 12 && l.protocol === 'single_wire' && l.unitMode === 'per_meter')!;
    const make = (mode: FalconF16v4BoardMode) => testProject({
      controllers: [f16v4(mode)],
      runs: [testRun({
        id: 'big', projectId: 'project-1', name: 'big', ledProductId: led.id,
        inputMode: 'pixels', pixelCount: 800, lengthMeters: 800 / 60,
      })],
    });
    const planFor = (mode: FalconF16v4BoardMode) => {
      const proj = make(mode);
      return calculateDataPlan(proj, libraries, proj.runs.map((r) => calculateRunLoad(r, led)));
    };
    expect(planFor(2).assignments.find((a) => a.runId === 'big')?.assigned).toBe(true);
    expect(planFor(6).assignments.find((a) => a.runId === 'big')?.assigned).not.toBe(true);
  });
});

describe('F16v4 expansion BOM', () => {
  it('lists physical expansion boards implied by each instance mode, grouped by kind', () => {
    const libraries = createSeedLibraries();
    const led = libraries.leds.find((l) => l.voltage === 12 && l.protocol === 'single_wire' && l.unitMode === 'per_meter')!;
    // Mode 6: two local expansions. Mode 7: one local + one differential.
    const project = testProject({
      controllers: [
        f16v4(6, { id: 'ctrl-a', label: 'A' }),
        f16v4(7, { id: 'ctrl-b', label: 'B' }),
      ],
      runs: [testRun({ ledProductId: led.id, inputMode: 'pixels', pixelCount: 100, lengthMeters: 2 })],
    });
    const plan = calculateProjectPlan(project, libraries);
    const local = plan.bom.lines.find((line) => line.id === 'controller:falcon-f16v4-expansion-local');
    const diff = plan.bom.lines.find((line) => line.id === 'controller:falcon-f16v4-expansion-differential');
    expect(local).toMatchObject({ quantity: 3, category: 'controller', sourceId: 'falcon-f16v4-expansion-local' });
    expect(diff).toMatchObject({ quantity: 1 });
    expect(local?.supplierLink).toContain('pixelcontroller.com');
    expect(local?.unitPrice).toBeGreaterThan(0);
    expect(diff?.unitPrice).toBeGreaterThan(0);
    // Local expansion boards must point users at their own DC feed, never phantom mainboard power.
    expect(local?.notes).toContain('separate DC feed');
    expect(plan.bom.lines.filter((line) => line.notes?.includes('PWR'))).toHaveLength(0);
    // The base controller line stays a single F16v4 per instance — expansions are not double-counted.
    expect(plan.bom.lines.find((line) => line.id === `controller:${F16V4}`)?.quantity).toBe(2);
  });

  it('adds no expansion lines for onboard-only modes', () => {
    const libraries = createSeedLibraries();
    const led = libraries.leds.find((l) => l.voltage === 12 && l.protocol === 'single_wire' && l.unitMode === 'per_meter')!;
    const project = testProject({
      controllers: [f16v4(1)],
      runs: [testRun({ ledProductId: led.id, inputMode: 'pixels', pixelCount: 100, lengthMeters: 2 })],
    });
    const plan = calculateProjectPlan(project, libraries);
    expect(plan.bom.lines.some((line) => line.id.includes('expansion'))).toBe(false);
  });
});
