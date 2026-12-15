import { describe, expect, it } from 'vitest';
import { createSeedLibraries } from '../../data/seedLibraries';
import { calculateProjectPlan } from '..';
import { validateProjectPlan } from '../validation';
import {
  chainBoardsOn,
  chainOfLogicalPort,
  chainPortCount,
  chainPortStride,
  chainSlotCapacity,
  chainSlotsUsed,
  controllerOutputs,
  isChainSender,
  receiverChainSlots,
} from '../receivers';
import { receiverPowerSpec } from '../receiverPower';
import type { Libraries, Project, ProjectController } from '../../types/models';
import { testProject, testRun } from './helpers';

const F16V5 = 'ctrl-falcon-f16v5';
const F16V4 = 'ctrl-falcon-f16v4';
const F48V5 = 'ctrl-falcon-f48v5';
const F48NS = 'ctrl-falcon-f48v4-ns';
const SRX1 = 'rcvr-falcon-srx1-v5';
const SRX2 = 'rcvr-falcon-srx2';
const SRX4 = 'rcvr-falcon-srx4';

function f16v5(overrides: Partial<ProjectController> = {}): ProjectController {
  return {
    id: 'ctrl-1',
    label: 'F16v5',
    controllerLibraryId: F16V5,
    protocol: 'E1.31',
    ipAddress: '192.168.1.70',
    startUniverse: 0,
    ...overrides,
  };
}

function board(id: string, receiverProductId: string, senderPort: number | undefined) {
  return { id, label: id, receiverProductId, senderPort };
}

describe('Falcon chain helpers', () => {
  const libraries = createSeedLibraries();

  it('identifies chain senders and their geometry', () => {
    const v5 = libraries.controllers.find((c) => c.id === F16V5)!;
    expect(isChainSender(v5)).toBe(true);
    expect(chainPortCount(v5)).toBe(4);
    expect(chainSlotCapacity(v5)).toBe(6);
    expect(chainPortStride(v5)).toBe(24);
    expect(v5.longRange?.localOutputs).toBe(16);

    const v4 = libraries.controllers.find((c) => c.id === F16V4)!;
    expect(chainPortCount(v4)).toBe(2);
    expect(v4.longRange?.localOutputs).toBe(16);

    const f48 = libraries.controllers.find((c) => c.id === F48V5)!;
    expect(chainPortCount(f48)).toBe(12);
    expect(chainSlotCapacity(f48)).toBe(6);

    const ns = libraries.controllers.find((c) => c.id === F48NS)!;
    expect(chainPortCount(ns)).toBe(12);
  });

  it('does not treat PixLite senders as chain senders', () => {
    const t8 = libraries.controllers.find((c) => c.id === 'ctrl-advatek-pixlite-t8-s-mk3')!;
    expect(isChainSender(t8)).toBe(false);
  });

  it('counts receiver slot consumption per board type', () => {
    expect(receiverChainSlots(libraries.receivers.find((r) => r.id === SRX1))).toBe(1);
    expect(receiverChainSlots(libraries.receivers.find((r) => r.id === SRX2))).toBe(2);
    expect(receiverChainSlots(libraries.receivers.find((r) => r.id === SRX4))).toBe(4);
    expect(receiverChainSlots(libraries.receivers.find((r) => r.id === 'rcvr-advatek-pixlite-r4d-s'))).toBe(1);
  });

  it('sums slots used on a chain in physical order', () => {
    const ctrl = f16v5({
      receivers: [
        board('b1', SRX2, 1),
        board('b2', SRX1, 1),
        board('b3', SRX4, 2),
      ],
    });
    expect(chainSlotsUsed(ctrl, 1, libraries)).toBe(3);
    expect(chainSlotsUsed(ctrl, 2, libraries)).toBe(4);
    expect(chainSlotsUsed(ctrl, 3, libraries)).toBe(0);
    expect(chainBoardsOn(ctrl, 1).map((b) => b.id)).toEqual(['b1', 'b2']);
  });

  it('maps logical ports to their chain', () => {
    const v5 = libraries.controllers.find((c) => c.id === F16V5)!;
    expect(chainOfLogicalPort(v5, 1)).toBeUndefined();
    expect(chainOfLogicalPort(v5, 16)).toBeUndefined();
    expect(chainOfLogicalPort(v5, 17)).toBe(1);
    expect(chainOfLogicalPort(v5, 40)).toBe(1);
    expect(chainOfLogicalPort(v5, 41)).toBe(2);
    expect(chainOfLogicalPort(v5, 64)).toBe(2);
    expect(chainOfLogicalPort(v5, 112)).toBe(4);
  });
});

describe('controllerOutputs for chain senders', () => {
  const libraries = createSeedLibraries();

  it('exposes only local outputs when no receivers are connected', () => {
    const outputs = controllerOutputs(f16v5(), libraries);
    expect(outputs).toHaveLength(16);
    expect(outputs.every((o) => o.port <= 16 && !o.receiver && o.dataOnly !== true)).toBe(true);
    expect(outputs[0].maxPixelsPerPort).toBe(1024);
  });

  it('addresses chain receiver outputs by slot position within the chain stride', () => {
    const ctrl = f16v5({
      receivers: [
        board('b1', SRX1, 1),
        board('b2', SRX2, 1),
        board('b3', SRX1, 1),
      ],
    });
    const outputs = controllerOutputs(ctrl, libraries);
    const chain1 = outputs.filter((o) => o.port > 16 && o.port <= 40);
    // SRx1 (slot 0): 17-20 · SRx2 (slots 1-2): 21-28 · SRx1 (slot 3): 29-32
    expect(chain1.map((o) => o.port)).toEqual([17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32]);
    expect(chain1.filter((o) => o.receiver?.id === 'b1').map((o) => o.output)).toEqual([1, 2, 3, 4]);
    expect(chain1.filter((o) => o.receiver?.id === 'b2')).toHaveLength(8);
    expect(chain1.filter((o) => o.receiver?.id === 'b3').map((o) => o.port)).toEqual([29, 30, 31, 32]);
    expect(chain1.every((o) => o.dataOnly)).toBe(true);
    // One string may use the entire shared chain budget when nothing else is loaded —
    // the cap is the controller port budget, and the shared total is chain-validated.
    expect(chain1[0].maxPixelsPerPort).toBe(1024);
  });

  it('gives each chain its own non-overlapping logical range', () => {
    const ctrl = f16v5({
      receivers: [board('b1', SRX4, 1), board('b2', SRX1, 2)],
    });
    const outputs = controllerOutputs(ctrl, libraries);
    expect(outputs.filter((o) => o.receiver?.id === 'b1').map((o) => o.port)).toEqual(
      Array.from({ length: 16 }, (_, i) => 17 + i),
    );
    expect(outputs.filter((o) => o.receiver?.id === 'b2').map((o) => o.port)).toEqual([41, 42, 43, 44]);
  });

  it('keeps earlier board addresses stable when a board is appended later in the chain', () => {
    const before = controllerOutputs(f16v5({ receivers: [board('b1', SRX2, 1)] }), libraries);
    const after = controllerOutputs(f16v5({ receivers: [board('b1', SRX2, 1), board('b2', SRX1, 1)] }), libraries);
    const stable = before.filter((o) => o.receiver).map((o) => [o.port, o.output]);
    const later = after.filter((o) => o.receiver?.id === 'b1').map((o) => [o.port, o.output]);
    expect(later).toEqual(stable);
    expect(after.filter((o) => o.receiver?.id === 'b2').map((o) => o.port)).toEqual([25, 26, 27, 28]);
  });

  it('keeps disconnected and overfull boards addressable but disconnected boards invisible', () => {
    const ctrl = f16v5({
      receivers: [board('b1', SRX1, undefined), board('b2', SRX1, 1)],
    });
    const outputs = controllerOutputs(ctrl, libraries);
    expect(outputs.some((o) => o.receiver?.id === 'b1')).toBe(false);
    expect(outputs.filter((o) => o.receiver?.id === 'b2').map((o) => o.port)).toEqual([17, 18, 19, 20]);
  });
});

describe('Falcon receiver power specs', () => {
  it('provides one power output per data output with documented input limits', () => {
    expect(receiverPowerSpec(SRX1)).toMatchObject({ outputs: 4, maxAmps: 30, voltages: [5, 12] });
    expect(receiverPowerSpec(SRX2)).toMatchObject({ outputs: 8, maxAmps: 30 });
    expect(receiverPowerSpec(SRX4)).toMatchObject({ outputs: 16, maxAmps: 30 });
  });
});

function chainProject(ctrl: ProjectController, runs: Array<{ id: string; pixelCount: number; controllerPort?: number }>): { project: Project; libraries: Libraries } {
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

describe('chain validation', () => {
  it('allows multiple compatible boards on the same chain without duplicate-port errors', () => {
    const { project, libraries } = chainProject(
      f16v5({ receivers: [board('b1', SRX1, 1), board('b2', SRX2, 1)] }),
      [],
    );
    const issues = validateProjectPlan(project, libraries, calculateProjectPlan(project, libraries));
    expect(issues.filter((i) => i.code === 'receiver-duplicate-port')).toHaveLength(0);
  });

  it('errors when chain slots overflow the generation limit', () => {
    const { project, libraries } = chainProject(
      f16v5({ receivers: [board('b1', SRX4, 1), board('b2', SRX2, 1), board('b3', SRX1, 1)] }),
      [],
    );
    const issues = validateProjectPlan(project, libraries, calculateProjectPlan(project, libraries));
    const overload = issues.find((i) => i.code === 'receiver-chain-overloaded');
    expect(overload).toBeDefined();
    expect(overload?.message).toContain('7 of 6');
  });

  it('accepts a full-but-legal chain of exactly six slots', () => {
    const { project, libraries } = chainProject(
      f16v5({ receivers: [board('b1', SRX4, 1), board('b2', SRX1, 1), board('b3', SRX1, 1)] }),
      [],
    );
    const issues = validateProjectPlan(project, libraries, calculateProjectPlan(project, libraries));
    expect(issues.filter((i) => i.code === 'receiver-chain-overloaded')).toHaveLength(0);
  });

  it('errors when a chain carries more pixels than the controller port feeding it', () => {
    const { project, libraries } = chainProject(
      f16v5({ receivers: [board('b1', SRX1, 1)] }),
      [
        { id: 'r1', pixelCount: 500, controllerPort: 17 },
        { id: 'r2', pixelCount: 500, controllerPort: 18 },
        { id: 'r3', pixelCount: 500, controllerPort: 19 },
      ],
    );
    const issues = validateProjectPlan(project, libraries, calculateProjectPlan(project, libraries));
    const overload = issues.find((i) => i.code === 'receiver-chain-pixel-overload');
    expect(overload).toBeDefined();
    expect(overload?.message).toContain('1500');
    expect(overload?.message).toContain('1024');
  });

  it('does not error when the same pixels are spread across different chains', () => {
    const { project, libraries } = chainProject(
      f16v5({ receivers: [board('b1', SRX1, 1), board('b2', SRX1, 2)] }),
      [
        { id: 'r1', pixelCount: 500, controllerPort: 17 },
        { id: 'r2', pixelCount: 500, controllerPort: 18 },
        { id: 'r3', pixelCount: 500, controllerPort: 41 },
      ],
    );
    const issues = validateProjectPlan(project, libraries, calculateProjectPlan(project, libraries));
    expect(issues.filter((i) => i.code === 'receiver-chain-pixel-overload')).toHaveLength(0);
  });

  it('still flags duplicate RJ45 occupancy on point-to-point PixLite senders', () => {
    const libraries = createSeedLibraries();
    const project = testProject({
      controllers: [{
        id: 'c1',
        label: 'T8',
        controllerLibraryId: 'ctrl-advatek-pixlite-t8-s-mk3',
        protocol: 'Art-Net',
        ipAddress: '192.168.1.60',
        startUniverse: 0,
        receivers: [
          board('x1', 'rcvr-advatek-pixlite-r2f-s', 1),
          board('x2', 'rcvr-advatek-pixlite-r2f-s', 1),
        ],
      }],
      runs: [],
    });
    const issues = validateProjectPlan(project, libraries, calculateProjectPlan(project, libraries));
    expect(issues.some((i) => i.code === 'receiver-duplicate-port')).toBe(true);
  });
});

describe('chain-aware automatic allocation', () => {
  it('spills runs into the next chain instead of overfilling one chain pixel budget', () => {
    // Fill every local port with a manual 500px assignment so the two automatic 600px
    // runs cannot fit locally (1024 − 500 < 600) and must use receiver chains.
    const fillers = Array.from({ length: 16 }, (_, i) => ({ id: `f${i + 1}`, pixelCount: 500, controllerPort: i + 1 }));
    const { project, libraries } = chainProject(
      f16v5({ receivers: [board('b1', SRX1, 1), board('b2', SRX1, 2)] }),
      [
        ...fillers,
        { id: 'r1', pixelCount: 600 },
        { id: 'r2', pixelCount: 600 },
      ],
    );
    const plan = calculateProjectPlan(project, libraries);
    const a1 = plan.dataPlan.assignments.find((a) => a.runId === 'r1');
    const a2 = plan.dataPlan.assignments.find((a) => a.runId === 'r2');
    expect(a1?.assigned).toBe(true);
    expect(a2?.assigned).toBe(true);
    // 600 + 600 = 1200 > 1024 chain budget — the second run must land off chain 1.
    const chainOf = (port?: number) => (port === undefined ? undefined : port <= 16 ? undefined : Math.floor((port - 17) / 24) + 1);
    expect(chainOf(a1?.port)).not.toBeUndefined();
    if (chainOf(a1?.port) === chainOf(a2?.port)) {
      throw new Error(`both runs landed on chain ${chainOf(a1?.port)}: ports ${a1?.port}, ${a2?.port}`);
    }
  });
});
