import { describe, expect, it } from 'vitest';
import { createSeedLibraries } from '../../data/seedLibraries';
import { calculateDataPlan } from '../dataPlan';
import { compatibleReceivers, controllerOutputs, isLongRangeSender, receiverCapacity, senderPortNumbers } from '../receivers';
import { validateProjectPlan } from '../validation';
import { calculateProjectPlan, calculateRunLoad } from '..';
import { DEFAULT_ASSUMPTIONS } from '../constants';
import type { Project, ProjectController, Run } from '../../types/models';

const libraries = createSeedLibraries();
const T8 = 'ctrl-advatek-pixlite-t8-s-mk3';
const T16X = 'ctrl-advatek-pixlite-t16x-s-mk3';
const R1F = 'rcvr-advatek-pixlite-r1f-s';
const R2F = 'rcvr-advatek-pixlite-r2f-s';
const R4D = 'rcvr-advatek-pixlite-r4d-s';
const MK2 = 'ctrl-sheet-advatek-pixlite-16-long-range-mk2';
const MK2_RX = 'rcvr-advatek-pixlite-mk2-long-range-receiver';
const ISOLATED = 'rcvr-advatek-pixlite-mk2-isolated-receiver';

function sender(controllerLibraryId: string, overrides: Partial<ProjectController> = {}): ProjectController {
  return {
    id: 'ctrl-instance-1',
    controllerLibraryId,
    label: 'Sender',
    protocol: 'Art-Net',
    ipAddress: '',
    startUniverse: 0,
    ...overrides,
  };
}

describe('PixLite long-range pairing limits', () => {
  it.each([
    [T8, false, [R2F, R1F], 8],
    [T8, true, [R4D, R2F], 8],
    [T16X, false, [R1F], 16],
    [T16X, true, [R1F, R2F], 16],
    [MK2, false, [MK2_RX, ISOLATED], 8],
    [MK2, true, [MK2_RX, ISOLATED], 8],
  ] as const)('limits %s (expanded: %s) to its physical jacks and compatible boards even with stale inventory', (id, expandedMode, allowed, jacks) => {
    const saved = createSeedLibraries();
    const product = saved.controllers.find(p => p.id === id)!;
    const all = saved.receivers.map(r => r.id);
    product.longRange = { maxReceivers: 32, receiverProductIds: all, expandedReceiverProductIds: all, chainSlotsPerPort: 6 };
    const ctrl = sender(id, { expandedMode });
    expect(compatibleReceivers(product, ctrl, saved).map(r => r.id)).toEqual(allowed);
    expect(senderPortNumbers(product, ctrl)).toHaveLength(jacks);
    for (const receiver of saved.receivers) {
      ctrl.receivers = Array.from({ length: jacks + 1 }, (_, i) => ({
        id: `board-${i}`, label: `Receiver ${i}`, receiverProductId: receiver.id, senderPort: i + 1,
      }));
      const outputs = controllerOutputs(ctrl, saved);
      if (!allowed.some(allowedId => allowedId === receiver.id)) {
        expect(outputs).toHaveLength(0);
        expect(receiverCapacity(product, ctrl, receiver).outputs).toBe(0);
        continue;
      }
      const dataOnly = expandedMode || (id === T8 && receiver.id === R1F);
      expect(outputs).toHaveLength(expandedMode ? 32 : 16);
      expect(outputs.every(output => Boolean(output.dataOnly) === dataOnly)).toBe(true);
      expect(outputs.reduce((sum, output) => sum + output.maxPixelsPerPort, 0)).toBe(16320);
      expect(outputs.reduce((sum, output) => sum + output.maxRgbwPixelsPerPort!, 0)).toBe(12288);
    }
    expect(product.longRange.receiverProductIds).toEqual(all);
  });

  it('respects a custom transmitter pinout and never substitutes a deleted receiver', () => {
    const saved = createSeedLibraries();
    const product = saved.controllers.find(p => p.id === T8)!;
    saved.receivers = saved.receivers.filter(r => r.id === R4D);
    const ctrl = sender(T8, { receivers: [{ id: 'board', label: 'B', receiverProductId: R4D, senderPort: 1 }] });
    expect(compatibleReceivers(product, ctrl, saved)).toEqual([]);
    expect(controllerOutputs(ctrl, saved)).toEqual([]);
    product.isCustom = true;
    product.longRange = { maxReceivers: 4, receiverProductIds: [R4D], expandedReceiverProductIds: [R1F] };
    expect(controllerOutputs(ctrl, saved)).toHaveLength(4);
    ctrl.expandedMode = true;
    expect(compatibleReceivers(product, ctrl, saved)).toEqual([]);
  });
});

describe('controllerOutputs', () => {
  it('exposes sequential ports for direct controllers', () => {
    const outputs = controllerOutputs(sender('ctrl-advatek-pixlite-16-mkii'), libraries);
    expect(outputs).toHaveLength(16);
    expect(outputs[0]).toMatchObject({ port: 1, output: 1 });
    expect(outputs[0].receiver).toBeUndefined();
    expect(outputs[15].port).toBe(16);
  });

  it('T8 normal mode prefers R2F-S to the partial R1F-S pairing and excludes R4D-S', () => {
    const ctrl = sender(T8);
    const product = libraries.controllers.find((candidate) => candidate.id === T8)!;
    const compatible = compatibleReceivers(product, ctrl, libraries).map((receiver) => receiver.id);
    expect(compatible).toEqual([R2F, R1F]);
    // R4D-S is expanded-only on the T8
    expect(compatible).not.toContain(R4D);
    // pair-defined senders document their RJ45 wiring
    expect(product.longRange?.differentialPairsPerPort).toBe(4);
    expect(libraries.controllers.find((candidate) => candidate.id === T16X)?.longRange?.differentialPairsPerPort).toBe(2);
  });

  it('T8 expanded mode supports R4D-S first and R2F-S', () => {
    const ctrl = sender(T8, { expandedMode: true });
    const product = libraries.controllers.find((candidate) => candidate.id === T8)!;
    expect(compatibleReceivers(product, ctrl, libraries).map((receiver) => receiver.id)).toEqual([R4D, R2F]);
  });

  it('runtime fallback never offers R1F first for T8 expanded when the saved list is missing', () => {
    const product = libraries.controllers.find((candidate) => candidate.id === T8)!;
    // simulate a stale/legacy library with no expanded list at all
    const stale = { ...product, longRange: { ...product.longRange!, expandedReceiverProductIds: undefined } };
    const ctrl = sender(T8, { expandedMode: true });
    const ids = compatibleReceivers(stale, ctrl, libraries).map((receiver) => receiver.id);
    expect(ids[0]).toBe(R4D);
    expect(ids).toEqual([R4D, R2F]);
    expect(ids).not.toContain(R1F);
  });

  it('does not treat an old R1F-S expanded wiring entry as T8-S Expanded Mode support', () => {
    const product = libraries.controllers.find(candidate => candidate.id === T8)!;
    const stale = { ...product, longRange: { ...product.longRange!, expandedReceiverProductIds: [R1F] } };
    expect(compatibleReceivers(stale, sender(T8, { expandedMode: true }), libraries).map(receiver => receiver.id)).toEqual([R4D, R2F]);
    expect(stale.longRange.expandedReceiverProductIds).toEqual([R1F]);
  });

  it('maps T8 receiver outputs to global ports by RJ45 position (width 2 normal)', () => {
    const ctrl = sender(T8, {
      receivers: [
        { id: 'b1', label: 'R1', receiverProductId: R2F, senderPort: 1 },
        { id: 'b2', label: 'R2', receiverProductId: R2F, senderPort: 3 },
      ],
    });
    const outputs = controllerOutputs(ctrl, libraries);
    expect(outputs.map((output) => [output.port, output.output, output.receiver?.id])).toEqual([
      [1, 1, 'b1'], [2, 2, 'b1'], [5, 1, 'b2'], [6, 2, 'b2'],
    ]);
    expect(outputs[0].label).toContain('RJ45 1');
    expect(outputs[0].label).toContain('R1');
    expect(outputs[0].maxPixelsPerPort).toBe(1020);
  });

  it('maps T8 expanded outputs with width 4 and caps pixels by R4D limit', () => {
    const ctrl = sender(T8, {
      expandedMode: true,
      receivers: [{ id: 'b1', label: 'R1', receiverProductId: R4D, senderPort: 2 }],
    });
    const outputs = controllerOutputs(ctrl, libraries);
    expect(outputs.map((output) => output.port)).toEqual([5, 6, 7, 8]);
    expect(outputs[0].maxPixelsPerPort).toBe(510);
  });

  it('T16X normal mode is R1F-S-only; expanded adds R2F-S', () => {
    const product = libraries.controllers.find((candidate) => candidate.id === T16X)!;
    expect(compatibleReceivers(product, sender(T16X), libraries).map((receiver) => receiver.id)).toEqual([R1F]);
    expect(compatibleReceivers(product, sender(T16X, { expandedMode: true }), libraries).map((receiver) => receiver.id)).toEqual([R1F, R2F]);
    // R2F-S is incompatible in normal mode: no outputs
    const normal = controllerOutputs(sender(T16X, { receivers: [{ id: 'b1', label: 'R', receiverProductId: R2F, senderPort: 1 }] }), libraries);
    expect(normal).toHaveLength(0);
    // expanded R2F-S exposes the full 2-wide stride
    const expanded = controllerOutputs(sender(T16X, { expandedMode: true, receivers: [{ id: 'b1', label: 'R', receiverProductId: R2F, senderPort: 1 }] }), libraries);
    expect(expanded.map((output) => output.port)).toEqual([1, 2]);
    expect(expanded[0].maxPixelsPerPort).toBe(510);
    expect(expanded[0].dataOnly).toBe(true);
  });

  it('T16X R1F-S exposes 1 output normal / 2 data-only outputs expanded across the full stride', () => {
    // normal width 1: RJ45 16 lands on global port 16
    const normal = controllerOutputs(sender(T16X, { receivers: [{ id: 'b1', label: 'R', receiverProductId: R1F, senderPort: 16 }] }), libraries);
    expect(normal.map((output) => output.port)).toEqual([16]);
    expect(normal[0].maxPixelsPerPort).toBe(1020);
    expect(normal[0].dataOnly).toBeUndefined();
    // expanded width 2: even the slimline R1F-S drives both outputs of the stride
    // (sharing its single 10A connector), so RJ45 16 lands on global ports 31 and 32
    const expanded = controllerOutputs(sender(T16X, { expandedMode: true, receivers: [{ id: 'b1', label: 'R', receiverProductId: R1F, senderPort: 16 }] }), libraries);
    expect(expanded.map((output) => [output.port, output.output])).toEqual([[31, 1], [32, 2]]);
    expect(expanded[0].maxPixelsPerPort).toBe(510);
    expect(expanded[0].dataOnly).toBe(true);
    // R2F-S expanded maps the same stride
    const expandedR2f = controllerOutputs(sender(T16X, { expandedMode: true, receivers: [{ id: 'b1', label: 'R', receiverProductId: R2F, senderPort: 16 }] }), libraries);
    expect(expandedR2f.map((output) => output.port)).toEqual([31, 32]);
  });

  it('T8 normal R1F-S limited pinout exposes 2 data-only outputs at full pixel capacity', () => {
    const outputs = controllerOutputs(sender(T8, { receivers: [{ id: 'b1', label: 'R', receiverProductId: R1F, senderPort: 1 }] }), libraries);
    expect(outputs.map((output) => output.port)).toEqual([1, 2]);
    expect(outputs[0].maxPixelsPerPort).toBe(1020);
    expect(outputs[0].dataOnly).toBe(true);
    // expanded-mode senders never apply the limited pinout (R1F-S is incompatible there anyway)
    const expandedT8 = controllerOutputs(sender(T8, { expandedMode: true, receivers: [{ id: 'b1', label: 'R', receiverProductId: R1F, senderPort: 1 }] }), libraries);
    expect(expandedT8).toHaveLength(0);
  });

  it('Mk2 receivers carry 1020 px in normal mode and 510 px in expanded mode', () => {
    const normal = controllerOutputs(sender(MK2, { receivers: [{ id: 'b1', label: 'R', receiverProductId: MK2_RX, senderPort: 1 }] }), libraries);
    // normal mode width = 16/8 = 2 outputs per RJ45
    expect(normal.map((output) => output.port)).toEqual([1, 2]);
    expect(normal[0].maxPixelsPerPort).toBe(1020);
    const expanded = controllerOutputs(sender(MK2, { expandedMode: true, receivers: [{ id: 'b1', label: 'R', receiverProductId: MK2_RX, senderPort: 1 }] }), libraries);
    // expanded width = 32/8 = 4 outputs per RJ45, halved pixel capacity
    expect(expanded.map((output) => output.port)).toEqual([1, 2, 3, 4]);
    expect(expanded[0].maxPixelsPerPort).toBe(510);
  });

  it('excludes disconnected, incompatible, missing and duplicate-RJ45 boards', () => {
    const ctrl = sender(T8, {
      receivers: [
        { id: 'ok', label: 'OK', receiverProductId: R2F, senderPort: 1 },
        { id: 'disconnected', label: 'D', receiverProductId: R2F },
        { id: 'incompatible', label: 'I', receiverProductId: R4D, senderPort: 2 },
        { id: 'missing', label: 'M', receiverProductId: 'no-such-product', senderPort: 3 },
        { id: 'dupe', label: 'Dupe', receiverProductId: R2F, senderPort: 1 },
        { id: 'oor', label: 'OOR', receiverProductId: R2F, senderPort: 99 },
      ],
    });
    const outputs = controllerOutputs(ctrl, libraries);
    expect(outputs.map((output) => output.receiver?.id)).toEqual(['ok', 'ok']);
  });

  it('isLongRangeSender distinguishes senders from direct controllers', () => {
    expect(isLongRangeSender(sender(T8), libraries)).toBe(true);
    expect(isLongRangeSender(sender('ctrl-advatek-pixlite-16-mkii'), libraries)).toBe(false);
  });
});

describe('dataPlan with receivers', () => {
  const baseRun: Run = {
    id: 'run-1', projectId: 'p1', name: 'Run 1', ledProductId: libraries.leds[0].id,
    inputMode: 'length', lengthMeters: 5, pixelCount: 100, brightnessCapPercent: 100,
    wattageMode: 'product_default', feedPosition: 'start', feedWireLengthMeters: 2,
  };
  function projectWithSender(runPort?: number, receivers?: ProjectController['receivers']): Project {
    return {
      id: 'p1', schemaVersion: 1, name: 'P', client: '', siteNotes: '', mainsVoltage: 120, breakerRatingAmps: 15,
      currency: 'USD', markupPercent: 0, laborHours: 0, laborRate: 0, taxPercent: 0,
      assumptions: { ...DEFAULT_ASSUMPTIONS },
      controllers: [sender(T8, {
        receivers: receivers ?? [{ id: 'b1', label: 'R1', receiverProductId: R2F, senderPort: 1 }],
      })],
      psus: [], distros: [],
      runs: [{ ...baseRun, controllerInstanceId: 'ctrl-instance-1', controllerPort: runPort }],
      bomOverrides: {}, customBomLines: [], createdAt: '', updatedAt: '',
    };
  }
  function dataPlanOf(project: Project) {
    const runLoads = project.runs.map((run) => {
      const led = libraries.leds.find((candidate) => candidate.id === run.ledProductId)!;
      return calculateRunLoad(run, led);
    });
    return calculateDataPlan(project, libraries, runLoads);
  }

  it('accepts manual runs on receiver-mapped ports and reports usage', () => {
    const plan = dataPlanOf(projectWithSender(2));
    const patch = plan.patchTable.find((entry) => entry.runId === 'run-1');
    expect(patch?.port).toBe(2);
    const usage = plan.portUsage.find((entry) => entry.controllerId === 'ctrl-instance-1' && entry.port === 2);
    expect(usage?.runIds).toContain('run-1');
  });

  it('does not expose ports of a sender without receivers', () => {
    const plan = dataPlanOf(projectWithSender(1, []));
    expect(plan.portUsage.filter((entry) => entry.controllerId === 'ctrl-instance-1')).toHaveLength(0);
    const patch = plan.patchTable.find((entry) => entry.runId === 'run-1');
    expect(patch?.port).toBeUndefined();
  });

  it('sparse RJ45 placement leaves gaps in the global port space', () => {
    const project = projectWithSender(undefined, [
      { id: 'b1', label: 'R1', receiverProductId: R2F, senderPort: 4 },
    ]);
    project.runs = [
      { ...project.runs[0], controllerPort: 7 },
      { ...project.runs[0], id: 'run-2', name: 'Run 2', controllerPort: 8 },
      { ...project.runs[0], id: 'run-3', name: 'Run 3', controllerPort: 3 },
    ];
    const plan = dataPlanOf(project);
    const ports = plan.portUsage.filter((entry) => entry.controllerId === 'ctrl-instance-1').map((entry) => entry.port);
    expect(ports).toEqual([7, 8]);
    expect(plan.patchTable.find((entry) => entry.runId === 'run-1')?.port).toBe(7);
    expect(plan.patchTable.find((entry) => entry.runId === 'run-2')?.port).toBe(8);
    // port 3 is a gap with no receiver behind it: never wired direct to the sender
    expect(plan.patchTable.find((entry) => entry.runId === 'run-3')?.port).toBeUndefined();
    // receiver pixel caps flow into usage
    expect(plan.portUsage.find((entry) => entry.port === 7)?.maxPixelsPerPort).toBe(1020);
  });

  describe('data-only outputs and clocked SPI pixels', () => {
    const spiLed = libraries.leds.find((led) => led.protocol === 'spi')!;
    function spiProject(runPort?: number): Project {
      const project = projectWithSender(runPort, [{ id: 'b1', label: 'R1', receiverProductId: R1F, senderPort: 1 }]);
      project.runs = [{ ...project.runs[0], ledProductId: spiLed.id }];
      return project;
    }

    it('rejects manual SPI assignments on data-only limited-pinout outputs with a clear reason', () => {
      const plan = dataPlanOf(spiProject(1));
      const assignment = plan.assignments.find((entry) => entry.runId === 'run-1');
      expect(assignment?.assigned).toBe(false);
      expect(assignment?.reason).toBe('Clocked SPI pixels require a data + clock output, not a data-only port');
    });

    it('auto assignment skips data-only ports for SPI runs but uses them for single-wire runs', () => {
      // SPI run with no explicit controller/port (global auto path): the only board is
      // data-only R1F limited pinout -> unassigned
      const globalAuto = spiProject(undefined);
      globalAuto.runs = [{ ...globalAuto.runs[0], controllerInstanceId: undefined }];
      const spiPlan = dataPlanOf(globalAuto);
      expect(spiPlan.assignments.find((entry) => entry.runId === 'run-1')?.assigned).toBe(false);
      // same for the controller-scoped auto-pick path
      expect(dataPlanOf(spiProject(undefined)).assignments.find((entry) => entry.runId === 'run-1')?.assigned).toBe(false);
      // single-wire run on the same setup auto-assigns to the data-only output fine
      const singleWire = projectWithSender(undefined, [{ id: 'b1', label: 'R1', receiverProductId: R1F, senderPort: 1 }]);
      const plan = dataPlanOf(singleWire);
      expect(plan.assignments.find((entry) => entry.runId === 'run-1')?.assigned).toBe(true);
    });

    it('manual SPI assignment on a clocked output still works (R2F-S normal)', () => {
      const project = projectWithSender(1, [{ id: 'b1', label: 'R1', receiverProductId: R2F, senderPort: 1 }]);
      project.runs = [{ ...project.runs[0], ledProductId: spiLed.id }];
      const plan = dataPlanOf(project);
      expect(plan.assignments.find((entry) => entry.runId === 'run-1')?.assigned).toBe(true);
    });
  });
});

describe('validation', () => {
  function validate(controllers: ProjectController[]) {
    const project: Project = {
      id: 'p1', schemaVersion: 1, name: 'P', client: '', siteNotes: '', mainsVoltage: 120, breakerRatingAmps: 15,
      currency: 'USD', markupPercent: 0, laborHours: 0, laborRate: 0, taxPercent: 0,
      assumptions: { ...DEFAULT_ASSUMPTIONS },
      controllers, psus: [], distros: [], runs: [], bomOverrides: {}, customBomLines: [],
      createdAt: '', updatedAt: '',
    };
    const plan = calculateProjectPlan(project, libraries);
    return validateProjectPlan(project, libraries, plan);
  }

  it('warns sender-without-receiver even when no runs exist', () => {
    const issues = validate([sender(T8, { receivers: [] })]);
    expect(issues.some((issue) => issue.code === 'sender-without-receiver')).toBe(true);
    const noBoards = validate([sender(T8)]);
    expect(noBoards.some((issue) => issue.code === 'sender-without-receiver')).toBe(true);
  });

  it('reports duplicate, incompatible, out-of-range and disconnected receivers', () => {
    const issues = validate([sender(T8, {
      receivers: [
        { id: 'a', label: 'A', receiverProductId: R2F, senderPort: 1 },
        { id: 'b', label: 'B', receiverProductId: R2F, senderPort: 1 },
        { id: 'c', label: 'C', receiverProductId: R4D, senderPort: 2 },
        { id: 'd', label: 'D', receiverProductId: R2F, senderPort: 99 },
        { id: 'e', label: 'E', receiverProductId: R2F },
      ],
    })]);
    const codes = issues.map((issue) => issue.code);
    expect(codes).toContain('receiver-duplicate-port');
    expect(codes).toContain('receiver-incompatible');
    expect(codes).toContain('receiver-port-out-of-range');
    expect(codes).toContain('receiver-disconnected');
    expect(issues.some((issue) => issue.code === 'sender-without-receiver')).toBe(false);
  });

  it('warns receiver-limited-pinout for T8 R1F-S boards in normal mode with explicit guidance', () => {
    const issues = validate([sender(T8, {
      receivers: [{ id: 'a', label: 'A', receiverProductId: R1F, senderPort: 1 }],
    })]);
    const limited = issues.find((issue) => issue.code === 'receiver-limited-pinout');
    expect(limited).toBeDefined();
    expect(limited?.severity).toBe('warning');
    expect(limited?.message).toContain('2 data-only runs share one 10 A connector');
    expect(limited?.suggestedFix).toContain('expanded wiring layout with sender Expanded Mode OFF');
    // not incompatible — the pairing is valid, just limited
    expect(issues.some((issue) => issue.code === 'receiver-incompatible')).toBe(false);
  });
});
