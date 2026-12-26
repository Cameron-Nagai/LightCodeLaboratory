import { describe, expect, it } from 'vitest';
import { createExampleProject } from '../../data/exampleProject';
import { createSeedLibraries } from '../../data/seedLibraries';
import { calculateProjectPlan } from '../../engine';
import { cableChoices, type ModuleSockets } from '../diagram/cableChoices';
import { editorGraph, type Kind } from '../diagram/editorGraph';

function fixture(project = createExampleProject()) {
  const libraries = createSeedLibraries();
  const plan = calculateProjectPlan(project, libraries);
  const { nodes, edges } = editorGraph({ project, plan, libraries, unitSystem: 'metric' });
  const sockets = (kind: Kind, outputs: string[], inputs: string[], index = 0) => ({
    node: nodes.filter(node => node.data.kind === kind)[index], outputs, inputs,
  });
  return {
    sockets,
    choices: (first: ModuleSockets, second: ModuleSockets) =>
      cableChoices(project, nodes, edges, plan.powerPlan.mains.feeds, first, second),
  };
}

describe('Phone cable choices', () => {
  it('accepts the strip first, skips its current port and prefers free ports over shared ones', () => {
    const { sockets, choices } = fixture();
    const controller = sockets('controller', ['data:1', 'data:2', 'data:4'], ['power']);
    const strip = sockets('run', ['gnd'], ['data']);
    const data = choices(strip, controller).filter(c => c.type === 'Data');
    expect(data.map(c => c.sourceHandle)).toEqual(['data:4', 'data:2']);
    expect(data[0]).toMatchObject({ source: controller.node.id, target: strip.node.id, inUse: false });
    expect(data[0].replaces).toContain('Data out 1');
    expect(data[1].inUse).toBe(true);
  });

  it('rejects mismatched supply voltage, occupied outputs and invalid module pairs', () => {
    const { sockets, choices } = fixture();
    const strip = sockets('run', [], ['power', 'data']);
    const supply = sockets('psu', ['power:1', 'power:2'], ['ac']);
    expect(choices(sockets('mains', ['ac:1'], []), strip)).toEqual([]);
    supply.node.data.outputCount = 2;
    supply.node.data.usedOutputs = [1];
    expect(choices(supply, strip).map(c => c.sourceHandle)).toEqual(['power:2']);
    supply.node.data.voltage = 24;
    expect(choices(supply, strip)).toEqual([]);
  });

  it('offers both directions between strips, but never closes a loop', () => {
    const project = createExampleProject();
    function directions() {
      const { sockets, choices } = fixture(project);
      return choices(sockets('run', ['data:1'], ['data']), sockets('run', ['data:1'], ['data'], 1));
    }
    expect(directions()).toHaveLength(2);
    Object.assign(project.runs[1], { controllerInstanceId: undefined, controllerPort: undefined, dataFromRunId: project.runs[0].id });
    expect(directions()).toEqual([]);
  });
});
