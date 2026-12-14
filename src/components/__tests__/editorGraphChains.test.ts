import { describe, expect, it } from 'vitest';
import { createSeedLibraries } from '../../data/seedLibraries';
import { calculateProjectPlan } from '../../engine';
import { testProject, testRun } from '../../engine/__tests__/helpers';
import { editorGraph, nodeId } from '../diagram/editorGraph';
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

  it('links runs on hybrid local outputs straight from the sender card', () => {
    const { edges } = graph(f16v5Project(twoBoards, [{ pixelCount: 50, controllerInstanceId: 'ctrl-1', controllerPort: 3 }]));
    const sender = nodeId('controller', 'ctrl-1');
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
