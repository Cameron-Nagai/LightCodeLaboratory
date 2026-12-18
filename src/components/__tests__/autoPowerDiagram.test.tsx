import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { calculateProjectPlan } from '../../engine';
import { DEFAULT_ASSUMPTIONS } from '../../engine/constants';
import { distroProduct, ledProduct, psuProduct, testLibraries, testProject, testRun } from '../../engine/__tests__/helpers';
import { canDisconnectCable, connectionAction, editorGraph, nodeId } from '../diagram/editorGraph';
import { WiringDiagramSvg } from '../diagram/WiringDiagramSvg';
import type { ProjectDistro, Run } from '../../types/models';

const psu = psuProduct({ id: 'psu-300', voltage: 12, wattage: 300, modelNumber: 'LED-DRJ-300-12' });
const board: ProjectDistro = { id: 'board', label: 'Distro 1', distroLibraryId: 'distro-1', autoSupply: { groupId: 'voltage:12', voltage: 12 } };
const libraries = testLibraries({ powerSupplies: [psu], distros: [distroProduct()], leds: [ledProduct({ voltage: 12 })] });
const assumptions = { ...DEFAULT_ASSUMPTIONS, autoPsuScope: 'global' as const, preferredPsuId: psu.id };
function run(id: string, watts: number, patch: Partial<Run> = {}) {
  return testRun({ id, name: id, distroInstanceId: board.id, inputMode: 'pixels', pixelCount: 100, feedWireLengthMeters: 0,
    wattageMode: 'custom', customWattsPerPixel: watts / 100, injectionModeOverride: 'manual', ...patch });
}

function fixture() {
  const runs = Array.from({ length: 10 }, (_, i) => run(`run-${i + 1}`, 32.16));
  const project = testProject({ controllers: [], assumptions, distros: [board], runs });
  const plan = calculateProjectPlan(project, libraries);
  return { project, plan };
}

describe('physical automatic PSU allocation diagram', () => {
  it('wires each split board to its own supply module with independent AC leads and no crossfeed', () => {
    const { project, plan } = fixture();
    const { nodes, edges } = editorGraph({ project, plan, libraries, unitSystem: 'metric' });
    expect(nodes.filter((node) => node.data.kind === 'group')).toHaveLength(2);
    expect(nodes.filter((node) => node.data.kind === 'distro')).toHaveLength(2);
    const groupIds = new Set<string>();
    for (const distro of plan.powerPlan.distroPlans) {
      const source = nodeId('group', distro.autoPsu!.groupId);
      const target = nodeId('distro', distro.distro.id);
      groupIds.add(source);
      expect(edges.filter((edge) => edge.target === target && ['power', 'negative'].includes(edge.data!.kind)).map((edge) => [edge.source, edge.data!.kind]))
        .toEqual([[source, 'power'], [source, 'negative']]);
      expect(edges.filter((edge) => edge.target === source && edge.data!.kind === 'ac')).toHaveLength(1);
      expect(edges.filter((edge) => edge.source === target && edge.data!.kind === 'power').map((edge) => edge.target))
        .toEqual(distro.runIds.map((id) => nodeId('run', id)));
    }
    expect(groupIds.size).toBe(2);
  });

  it('shows planned wattage in board stats and hides it when watts detail is hidden', () => {
    const { project, plan } = fixture();
    const { nodes } = editorGraph({ project, plan, libraries, unitSystem: 'metric' });
    for (const distro of plan.powerPlan.distroPlans) {
      const node = nodes.find((candidate) => candidate.id === nodeId('distro', distro.distro.id))!;
      const expected = `${distro.totalAmps.toFixed(1)} A · ${distro.totalWatts.toFixed(1)} W · ${distro.outputCountRequired}/${distro.product?.outputCount ?? '?'} outputs`;
      expect(node.data.stats).toBe(expected);
    }
    const hidden = { ...project, hiddenDiagramDetails: ['watts' as const] };
    const filtered = editorGraph({ project: hidden, plan, libraries, unitSystem: 'metric' });
    for (const distro of plan.powerPlan.distroPlans) {
      const node = filtered.nodes.find((candidate) => candidate.id === nodeId('distro', distro.distro.id))!;
      expect(node.data.stats).toBe(`${distro.totalAmps.toFixed(1)} A · ${distro.outputCountRequired}/${distro.product?.outputCount ?? '?'} outputs`);
    }
  });

  it('refuses manual DC edits on generated boards and split supply outputs', () => {
    const { project, plan } = fixture();
    const { nodes } = editorGraph({ project, plan, libraries, unitSystem: 'metric' });
    const splitDistro = plan.powerPlan.distroPlans.find((distro) => distro.autoSplitFrom)!;
    const generated = nodes.find((node) => node.id === nodeId('distro', splitDistro.distro.id))!;
    const module = nodes.find((node) => node.id === nodeId('group', splitDistro.autoPsu!.groupId))!;
    const runNode = nodes.find((node) => node.id === nodeId('run', splitDistro.runIds[0]))!;
    const originalBoard = nodes.find((node) => node.id === nodeId('distro', board.id))!;
    const power = { sourceHandle: 'power:12', targetHandle: 'power' };
    // Split supply outputs are planned: no manual pinning from the module.
    expect(connectionAction(project, nodes, { source: module.id, target: runNode.id, ...power })).toBeUndefined();
    // Nothing may feed into or out of the generated board manually.
    expect(connectionAction(project, nodes, { source: originalBoard.id, target: generated.id, ...power })).toBeUndefined();
    expect(connectionAction(project, nodes, { source: generated.id, target: runNode.id, ...power })).toBeUndefined();
    // The generated positive input cannot be deleted, but its negative can.
    expect(canDisconnectCable(generated.data, { kind: 'power', output: 1 })).toBe(false);
    expect(canDisconnectCable(generated.data, { kind: 'negative', output: 1 })).toBe(true);
    // Ordinary physical wiring is still allowed on the real board's free outputs.
    const freeRun = nodes.find((node) => node.id === nodeId('run', splitDistro.runIds[1]))!;
    expect(connectionAction(project, nodes, { source: originalBoard.id, target: freeRun.id, ...power })).toBeTypeOf('function');
  });

  it('renders independent PSU cards, AC routes and DC pairs in the schematic SVG', () => {
    const { project, plan } = fixture();
    const html = renderToStaticMarkup(<WiringDiagramSvg project={project} plan={plan} libraries={libraries} unitSystem="metric" />);
    expect(html.match(/data-psu-card=/g)).toHaveLength(2);
    expect(html.match(/data-psu-ac-to=/g)).toHaveLength(2);
    for (const distro of plan.powerPlan.distroPlans) {
      expect(html).toContain(`data-psu-dc-from="${distro.autoPsu!.groupId}" data-psu-dc-to="${distro.distro.id}"`);
    }
    expect(html).toContain('Auto PSU 1 of 2');
    expect(html).toContain('Auto PSU 2 of 2');
  });
});

describe('automatic distro planning in the diagram', () => {
  const autoLibraries = testLibraries({ powerSupplies: [psu], distros: [distroProduct({ outputCount: 2 })], leds: [ledProduct({ voltage: 12 })] });
  const autoAssumptions = { ...assumptions, autoDistroEnabled: true, preferredDistroId: 'distro-1' };
  function autoFixture() {
    const runs = Array.from({ length: 3 }, (_, i) => run(`run-${i + 1}`, 24, { distroInstanceId: undefined }));
    const project = testProject({ controllers: [], assumptions: autoAssumptions, distros: [], runs });
    const plan = calculateProjectPlan(project, autoLibraries);
    return { project, plan };
  }

  it('wires generated boards between the group and runs without direct DC', () => {
    const { project, plan } = autoFixture();
    const { nodes, edges } = editorGraph({ project, plan, libraries: autoLibraries, unitSystem: 'metric' });
    const boards = plan.powerPlan.distroPlans.filter((distro) => distro.autoGenerated);
    expect(boards).toHaveLength(2);
    const group = plan.powerPlan.psuGroups[0];
    const source = nodeId('group', group.groupId);
    expect(edges.filter((edge) => edge.target === source && edge.data!.kind === 'ac')).toHaveLength(1);
    for (const distro of boards) {
      const target = nodeId('distro', distro.distro.id);
      expect(edges.filter((edge) => edge.target === target && ['power', 'negative'].includes(edge.data!.kind)).map((edge) => [edge.source, edge.data!.kind]))
        .toEqual([[source, 'power'], [source, 'negative']]);
      for (const runId of distro.runIds) {
        const runTarget = nodeId('run', runId);
        expect(edges.filter((edge) => edge.target === runTarget && ['power', 'negative'].includes(edge.data!.kind)).map((edge) => [edge.source, edge.data!.kind]))
          .toEqual([[target, 'power'], [target, 'negative']]);
      }
    }
    // No direct group -> run DC wiring remains.
    expect(edges.filter((edge) => edge.source === source && edge.target.startsWith('run:') && ['power', 'negative'].includes(edge.data!.kind))).toHaveLength(0);
    // Generated boards remain bondable DC ground terminals.
    for (const distro of boards) {
      const node = nodes.find((candidate) => candidate.id === nodeId('distro', distro.distro.id))!;
      expect(node.data.dcGroundNode).toBe(`distro:${distro.distro.id}`);
    }
  });

  it('protects generated board inputs and blocks manual edits to planned boards', () => {
    const { project, plan } = autoFixture();
    const { nodes } = editorGraph({ project, plan, libraries: autoLibraries, unitSystem: 'metric' });
    const board = plan.powerPlan.distroPlans.find((distro) => distro.autoGenerated)!;
    const generated = nodes.find((node) => node.id === nodeId('distro', board.distro.id))!;
    const other = plan.powerPlan.distroPlans.filter((distro) => distro.autoGenerated)[1];
    const otherNode = nodes.find((node) => node.id === nodeId('distro', other.distro.id))!;
    const runNode = nodes.find((node) => node.id === nodeId('run', board.runIds[0]))!;
    const power = { sourceHandle: 'power:12', targetHandle: 'power' };
    expect(connectionAction(project, nodes, { source: generated.id, target: runNode.id, ...power })).toBeUndefined();
    expect(connectionAction(project, nodes, { source: otherNode.id, target: generated.id, ...power })).toBeUndefined();
    expect(connectionAction(project, nodes, { source: generated.id, target: otherNode.id, ...power })).toBeUndefined();
    expect(canDisconnectCable(generated.data, { kind: 'power', output: 1 })).toBe(false);
    expect(canDisconnectCable(generated.data, { kind: 'negative', output: 1 })).toBe(true);
  });

  it('renders group-to-board DC pairs for each generated board in the schematic', () => {
    const { project, plan } = autoFixture();
    const html = renderToStaticMarkup(<WiringDiagramSvg project={project} plan={plan} libraries={autoLibraries} unitSystem="metric" />);
    const boards = plan.powerPlan.distroPlans.filter((distro) => distro.autoGenerated);
    expect(boards).toHaveLength(2);
    for (const distro of boards) {
      expect(html).toContain(`data-psu-dc-from="voltage:12" data-psu-dc-to="${distro.distro.id}"`);
    }
  });
});
