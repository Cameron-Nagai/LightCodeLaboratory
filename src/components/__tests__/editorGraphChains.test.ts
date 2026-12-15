import { describe, expect, it } from 'vitest';
import { createSeedLibraries } from '../../data/seedLibraries';
import { calculateProjectPlan } from '../../engine';
import { testProject, testRun } from '../../engine/__tests__/helpers';
import { connectionAction, editorGraph, nodeId } from '../diagram/editorGraph';
import { memoryRepository } from '../../data/repository';
import { createAppStore } from '../../store/useAppStore';
import type { Project, ProjectController } from '../../types/models';

const libraries = createSeedLibraries();
const seedLedId = libraries.leds.find((led) => led.voltage === 12 && led.protocol === 'single_wire')!.id;
const F16V5 = 'ctrl-falcon-f16v5';
const SRX1 = 'rcvr-falcon-srx1-v5';
const SRX2 = 'rcvr-falcon-srx2';

function graph(project: Project) {
  return editorGraph({ project, plan: calculateProjectPlan(project, libraries), libraries, unitSystem: 'metric' });
}

function f16v5Project(receivers: ProjectController['receivers'], runs: Parameters<typeof testRun>[0][] = []): Project {
  return testProject({
    controllers: [{
      id: 'ctrl-1', controllerLibraryId: F16V5, label: 'F16v5', protocol: 'E1.31',
      ipAddress: '192.168.1.70', startUniverse: 0, receivers,
    }],
    runs: runs.map((overrides, index) => testRun({
      id: `run-${index + 1}`,
      ledProductId: seedLedId,
      inputMode: 'pixels',
      ...overrides,
    })),
  });
}

describe('Falcon chain topology in the wiring editor graph', () => {
  const twoBoards = [
    { id: 'b1', label: 'First', receiverProductId: SRX1, senderPort: 1 },
    { id: 'b2', label: 'Second', receiverProductId: SRX1, senderPort: 1 },
  ];

  it('renders hybrid sender cards with local data outputs plus chain sockets', () => {
    const { nodes } = graph(f16v5Project(twoBoards));
    const card = nodes.find((n) => n.id === nodeId('controller', 'ctrl-1'))!.data;
    expect(card.outputCount).toBe(20); // 16 local + 4 chain ports
    expect(card.chainSender).toBe(true);
    expect(card.localOutputCount).toBe(16);
    expect(card.stats).toContain('4 chains');
    expect(card.stats).toContain('16 local');
  });

  it('cables the first board to the sender chain socket and daisy-chains later boards', () => {
    const { edges } = graph(f16v5Project(twoBoards, [{ pixelCount: 50, controllerInstanceId: 'ctrl-1', controllerPort: 17 }, { pixelCount: 50, controllerInstanceId: 'ctrl-1', controllerPort: 21 }]));
    const sender = nodeId('controller', 'ctrl-1');
    const first = nodeId('receiver', 'b1');
    const second = nodeId('receiver', 'b2');
    const rj45 = edges.filter((e) => e.data.kind === 'rj45');
    // first board: sender chain socket 17 (16 locals + chain 1)
    expect(rj45.some((e) => e.source === sender && e.target === first && e.data.output === 17)).toBe(true);
    // second board: chained from the first board's pass-through, never the sender
    expect(rj45.some((e) => e.source === first && e.target === second && e.data.output === 1)).toBe(true);
    expect(rj45.some((e) => e.source === sender && e.target === second)).toBe(false);
  });

  it('cables boards on other chains directly to their own sender chain sockets', () => {
    const { edges } = graph(f16v5Project([
      { id: 'b1', label: 'Chain1', receiverProductId: SRX1, senderPort: 1 },
      { id: 'b2', label: 'Chain2', receiverProductId: SRX2, senderPort: 2 },
    ], [
      { pixelCount: 50, controllerInstanceId: 'ctrl-1', controllerPort: 17 },
      { pixelCount: 50, controllerInstanceId: 'ctrl-1', controllerPort: 41 },
    ]));
    const sender = nodeId('controller', 'ctrl-1');
    // chain 2 board: socket = 16 locals + 2
    expect(edges.some((e) => e.data.kind === 'rj45' && e.source === sender && e.target === nodeId('receiver', 'b2') && e.data.output === 18)).toBe(true);
  });

  it('marks chain receiver cards with the pass-through socket and chain detail', () => {
    const { nodes } = graph(f16v5Project(twoBoards));
    const first = nodes.find((n) => n.id === nodeId('receiver', 'b1'))!.data;
    expect(first.chainOut).toBe(true);
    expect(first.stats).toContain('Chain 1');
    // pass-through in use once the second board is chained from it
    expect(first.usedChainOut).toBe(true);
    const second = nodes.find((n) => n.id === nodeId('receiver', 'b2'))!.data;
    expect(second.chainOut).toBe(true);
    expect(second.usedChainOut).toBe(false);
  });

  it('links runs to hybrid local outputs with no receivers or sender error', () => {
    const { nodes, edges } = graph(f16v5Project(undefined, [{ pixelCount: 50, controllerInstanceId: 'ctrl-1', controllerPort: 3 }]));
    const sender = nodeId('controller', 'ctrl-1');
    expect(nodes.find((node) => node.id === sender)?.data.error).toBe(false);
    expect(nodes.some((node) => node.data.kind === 'receiver')).toBe(false);
    const data = edges.filter((e) => e.data.kind === 'data');
    expect(data.some((e) => e.source === sender && e.data.output === 3 && e.target === nodeId('run', 'run-1'))).toBe(true);
  });

  it('links chain-fed runs from their receiver output, not the sender', () => {
    const { edges } = graph(f16v5Project(twoBoards, [{ pixelCount: 50, controllerInstanceId: 'ctrl-1', controllerPort: 21 }]));
    // logical 21 = second board (outputs 21-24), receiver output 1
    const data = edges.filter((e) => e.data.kind === 'data');
    expect(data.some((e) => e.source === nodeId('receiver', 'b2') && e.data.output === 1 && e.target === nodeId('run', 'run-1'))).toBe(true);
    expect(data.some((e) => e.source === nodeId('controller', 'ctrl-1') && e.target === nodeId('run', 'run-1'))).toBe(false);
  });
});

describe('F16v4 expansion topology in the wiring editor graph', () => {
  const F16V4 = 'ctrl-falcon-f16v4';

  function f16v4Project(mode: ProjectController['f16v4BoardMode'], receivers: ProjectController['receivers'], runs: Parameters<typeof testRun>[0][] = []): Project {
    return testProject({
      controllers: [{
        id: 'ctrl-1', controllerLibraryId: F16V4, label: 'F16v4', protocol: 'E1.31',
        ipAddress: '192.168.1.71', startUniverse: 0, receivers,
        f16v4BoardMode: mode,
      }],
      runs: runs.map((overrides, index) => testRun({
        id: `run-${index + 1}`,
        ledProductId: seedLedId,
        inputMode: 'pixels',
        ...overrides,
      })),
    });
  }

  it('mode 8 exposes sparse expansion data ports and labeled chain sockets', () => {
    const { nodes } = graph(f16v4Project(8, [{ id: 'b1', label: 'Board', receiverProductId: SRX1, senderPort: 3 }]));
    const card = nodes.find((n) => n.id === nodeId('controller', 'ctrl-1'))!.data;
    // Locals: 1-16 onboard plus 33-48 on the local expansion — never phantom power/data 17-32.
    expect(card.controllerLocalPorts).toContain(33);
    expect(card.controllerLocalPorts).not.toContain(17);
    expect(card.controllerLocalPorts).toHaveLength(32);
    expect(card.controllerPowerCount).toBe(16);
    expect(card.outputCount).toBe(36); // 32 rendered locals + 4 chain sockets
    const socket = card.controllerChainSockets?.find((s) => s.port === 3);
    expect(socket).toMatchObject({ pin: 51, label: 'EXP1-1' });
    expect(card.controllerChainSockets?.map((s) => s.pin)).toEqual([51, 52, 53, 54]);
  });

  it('mode 8 cables the first receiver to its expansion jack pin with the physical label', () => {
    const { edges } = graph(f16v4Project(8, [{ id: 'b1', label: 'Board', receiverProductId: SRX1, senderPort: 3 }], [
      { pixelCount: 50, controllerInstanceId: 'ctrl-1', controllerPort: 97 },
    ]));
    const sender = nodeId('controller', 'ctrl-1');
    const rj45 = edges.filter((e) => e.data.kind === 'rj45');
    const linkEdge = rj45.find((e) => e.source === sender && e.target === nodeId('receiver', 'b1'));
    expect(linkEdge?.data.output).toBe(51);
    expect(linkEdge?.label).toBe('EXP1-1');
    // Logical 97 is the first EXP1-1 receiver output: the data cable starts at the board, output 1.
    expect(edges.some((e) => e.source === nodeId('receiver', 'b1') && e.target === nodeId('run', 'run-1') && e.sourceHandle === 'data:1')).toBe(true);
  });

  it('wires active sparse data and RJ45 handles but not holes or expansion power pins', () => {
    const project = f16v4Project(8, [{ id: 'b1', label: 'Board', receiverProductId: SRX1 }], [{ pixelCount: 50 }]);
    const { nodes } = graph(project);
    const store = createAppStore(memoryRepository({ projects: [project], libraries }));
    const source = nodeId('controller', 'ctrl-1');
    const run = nodeId('run', 'run-1');
    const receiver = nodeId('receiver', 'b1');
    expect(connectionAction(project, nodes, { source, target: run, sourceHandle: 'data:17', targetHandle: 'data' })).toBeUndefined();
    expect(connectionAction(project, nodes, { source, target: receiver, sourceHandle: 'rj45:50', targetHandle: 'rj45' })).toBeUndefined();
    expect(connectionAction(project, nodes, { source, target: run, sourceHandle: 'power:33', targetHandle: 'power' })).toBeUndefined();
    const connectData = connectionAction(project, nodes, { source, target: run, sourceHandle: 'data:48', targetHandle: 'data' });
    const connectRj45 = connectionAction(project, nodes, { source, target: receiver, sourceHandle: 'rj45:54', targetHandle: 'rj45' });
    expect(connectData).toBeTypeOf('function');
    expect(connectRj45).toBeTypeOf('function');
    connectData!(store.getState());
    connectRj45!(store.getState());
    expect(store.getState().projects[0].runs[0].controllerPort).toBe(48);
    expect(store.getState().projects[0].controllers[0].receivers?.[0].senderPort).toBe(6);
  });

  it('mode 7 uses sparse jack pins for the second expansion header', () => {
    const { nodes } = graph(f16v4Project(7, [{ id: 'b1', label: 'Board', receiverProductId: SRX1, senderPort: 7 }]));
    const card = nodes.find((n) => n.id === nodeId('controller', 'ctrl-1'))!.data;
    // Mode 7: locals 1-32 onboard+first expansion; chains are header 2 jacks (ports 7-10) at pins 39-42.
    expect(card.controllerLocalPorts).toHaveLength(32);
    expect(card.controllerChainSockets?.map((s) => [s.port, s.pin])).toEqual([[7, 39], [8, 40], [9, 41], [10, 42]]);
    expect(card.outputCount).toBe(36);
  });

  it('mode 1 keeps legacy dense pins identical to non-expansion behavior', () => {
    const { nodes, edges } = graph(f16v4Project(1, [{ id: 'b1', label: 'Board', receiverProductId: SRX1, senderPort: 1 }], [
      { pixelCount: 50, controllerInstanceId: 'ctrl-1', controllerPort: 17 },
    ]));
    const card = nodes.find((n) => n.id === nodeId('controller', 'ctrl-1'))!.data;
    expect(card.controllerChainSockets?.map((s) => [s.port, s.pin])).toEqual([[1, 17], [2, 18]]);
    const linkEdge = edges.find((e) => e.data.kind === 'rj45' && e.target === nodeId('receiver', 'b1'));
    expect(linkEdge?.data.output).toBe(17);
    expect(linkEdge?.label).toBe('RCVR1');
  });
});
