import { describe, expect, it } from 'vitest';
import { calculateProjectPlan } from '../../engine';
import { memoryRepository } from '../../data/repository';
import { createAppStore } from '../../store/useAppStore';
import { projectSchema } from '../../types/schemas';
import type { DcGroundPair, Project } from '../../types/models';
import { testLibraries, testProject, testRun } from '../../engine/__tests__/helpers';
import { canDisconnectCable, connectionAction, disconnectCable, editorGraph, wireColors } from '../diagram/editorGraph';
import { commonGroundColor } from '../diagram/dcReturns';

const libraries = testLibraries();

function graph(project: Project) {
  return editorGraph({ project, plan: calculateProjectPlan(project, libraries), libraries, unitSystem: 'metric' });
}

function storeFor(project: Project) {
  return createAppStore(memoryRepository({ projects: [project], libraries }));
}

function twoSupplyProject(overrides: Partial<Project> = {}): Project {
  return testProject({
    controllers: [{
      id: 'controller-instance-1', controllerLibraryId: 'controller-1', label: 'Controller A',
      protocol: 'Art-Net', ipAddress: '192.168.1.50', startUniverse: 0, powerPsuInstanceId: 'psu-a',
    }],
    psus: [
      { id: 'psu-a', psuProductId: 'psu-100-5', label: 'PSU A' },
      { id: 'psu-b', psuProductId: 'psu-100-5', label: 'PSU B' },
    ],
    distros: [
      { id: 'distro-a', distroLibraryId: 'distro-1', label: 'Distro A', psuInstanceId: 'psu-a' },
      { id: 'distro-b', distroLibraryId: 'distro-1', label: 'Distro B', psuInstanceId: 'psu-b' },
    ],
    runs: [
      testRun({ id: 'run-a', name: 'Run A', distroInstanceId: 'distro-a', controllerInstanceId: 'controller-instance-1', controllerPort: 1 }),
      testRun({ id: 'run-b', name: 'Run B', distroInstanceId: 'distro-b', controllerInstanceId: 'controller-instance-1', controllerPort: 2 }),
    ],
    ...overrides,
  });
}

function bondEdges(project: Project) {
  return graph(project).edges.filter(edge => edge.data.dcGroundBond);
}

describe('automatic DC ground bridges in the editor graph', () => {
  it('bridge_psu yields one dashed PSU↔PSU gnd edge that cannot be deleted', () => {
    const project = twoSupplyProject({ dcGroundTopology: 'bridge_psu' });
    const bonds = bondEdges(project);
    expect(bonds).toHaveLength(1);
    const [bond] = bonds;
    expect([bond.source, bond.target].sort()).toEqual(['psu:psu-a', 'psu:psu-b']);
    expect(bond.sourceHandle).toBe('gnd');
    expect(bond.targetHandle).toBe('gnd');
    expect(bond.data.dcGroundBond?.automatic).toBe(true);
    expect(bond.data.kind).toBe('negative');
    // no positive power feed carries this signature — it is a dedicated bond edge
    expect(bond.data.output).toBe(0);
    const target = graph(project).nodes.find(n => n.id === bond.target)!;
    expect(canDisconnectCable(target.data, bond.data)).toBe(false);
  });

  it('bridge_distro yields one distro↔distro gnd edge', () => {
    const project = twoSupplyProject({ dcGroundTopology: 'bridge_distro' });
    const bonds = bondEdges(project);
    expect(bonds).toHaveLength(1);
    expect([bonds[0].source, bonds[0].target].sort()).toEqual(['distro:distro-a', 'distro:distro-b']);
  });

  it('styles automatic and manual bonds neon common-ground blue, unlike ordinary negatives', () => {
    const project = twoSupplyProject({
      dcGroundTopology: 'bridge_psu',
      dcGroundBonds: [['distro:distro-a', 'distro:distro-b']],
    });
    const { edges } = graph(project);
    const automatic = edges.find(edge => edge.data.dcGroundBond?.automatic === true)!;
    const manual = edges.find(edge => edge.data.dcGroundBond?.automatic === false)!;
    expect(automatic.style?.stroke).toBe(commonGroundColor);
    expect(manual.style?.stroke).toBe(commonGroundColor);
    // Automatic bridges stay dashed; explicit manual bonds stay solid.
    expect(automatic.style?.strokeDasharray).toBe('6 3');
    expect(manual.style?.strokeDasharray).toBeUndefined();
    const ordinary = edges.find(edge => edge.data.kind === 'negative' && !edge.data.dcGroundBond)!;
    expect(ordinary.style?.stroke).toBe(wireColors.negative);
  });

  it('plans zero bonds for a single PSU with no cross-domain data', () => {
    const project = testProject({
      controllers: [{
        id: 'controller-instance-1', controllerLibraryId: 'controller-1', label: 'Controller A',
        protocol: 'Art-Net', ipAddress: '192.168.1.50', startUniverse: 0, powerPsuInstanceId: 'psu-a',
      }],
      psus: [{ id: 'psu-a', psuProductId: 'psu-100-5', label: 'PSU A' }],
      distros: [],
      runs: [testRun({ id: 'run-a', psuInstanceId: 'psu-a', controllerInstanceId: 'controller-instance-1', controllerPort: 1 })],
      dcGroundTopology: 'bridge_psu',
    });
    expect(bondEdges(project)).toHaveLength(0);
    expect(calculateProjectPlan(project, libraries).commonGround.bonds).toHaveLength(0);
  });

  it('bridges a dedicated distro supply to a planned PSU using their diagram terminals', () => {
    const base = twoSupplyProject();
    const project: Project = {
      ...base,
      dcGroundTopology: 'bridge_psu',
      psus: [],
      controllers: [{ ...base.controllers[0], powerPsuInstanceId: undefined, powerDistroInstanceId: 'distro-a' }],
      distros: [{ ...base.distros[0], psuInstanceId: undefined, psuProductId: 'psu-100-5' }],
      runs: [base.runs[0], { ...base.runs[1], distroInstanceId: undefined, inputMode: 'pixels', pixelCount: 10 }],
    };
    expect(bondEdges(project).map(edge => edge.data.dcGroundBond?.terminals))
      .toEqual([['dedicated:distro-a', 'group:voltage:5']]);
  });
});

describe('manual DC ground bonds via drag connection', () => {
  it.each<[string, string, string, DcGroundPair]>([
    ['psu:psu-a', 'psu:psu-b', 'PSU to PSU', ['psu:psu-a', 'psu:psu-b']],
    ['distro:distro-a', 'distro:distro-b', 'distro to distro', ['distro:distro-a', 'distro:distro-b']],
    ['psu:psu-a', 'distro:distro-b', 'PSU to distro', ['distro:distro-b', 'psu:psu-a']],
    ['distro:distro-b', 'psu:psu-a', 'distro to PSU (inverse)', ['distro:distro-b', 'psu:psu-a']],
  ])('%s drag stores one sorted pair', (source, target, _label, expected) => {
    const project = twoSupplyProject();
    const store = storeFor(project);
    const { nodes } = graph(project);
    const action = connectionAction(project, nodes, { source, target, sourceHandle: 'gnd', targetHandle: 'gnd' });
    expect(action).toBeTypeOf('function');
    action!(store.getState());
    const stored = store.getState().projects[0].dcGroundBonds;
    expect(stored).toEqual([expected]);
    expect(stored![0][0] < stored![0][1]).toBe(true);
    // topology and primary power/return wiring unchanged
    expect(store.getState().projects[0].dcGroundTopology).toBe(project.dcGroundTopology);
    expect(store.getState().projects[0].distros).toEqual(project.distros);
    expect(store.getState().projects[0].dcReturns).toBe(project.dcReturns);
    // schema round-trips the pair exactly
    const parsed = projectSchema.parse(JSON.parse(JSON.stringify(store.getState().projects[0])));
    expect(parsed.dcGroundBonds).toEqual([expected]);
  });

  it('rejects duplicates, reverse duplicates, self bonds, and non-ground handles', () => {
    const project = twoSupplyProject({ dcGroundBonds: [['psu:psu-a', 'psu:psu-b']] });
    const { nodes } = graph(project);
    // exact and reverse duplicates
    expect(connectionAction(project, nodes, { source: 'psu:psu-a', target: 'psu:psu-b', sourceHandle: 'gnd', targetHandle: 'gnd' })).toBeUndefined();
    expect(connectionAction(project, nodes, { source: 'psu:psu-b', target: 'psu:psu-a', sourceHandle: 'gnd', targetHandle: 'gnd' })).toBeUndefined();
    // self bond
    expect(connectionAction(project, nodes, { source: 'psu:psu-a', target: 'psu:psu-a', sourceHandle: 'gnd', targetHandle: 'gnd' })).toBeUndefined();
    // ground onto an AC input is not a bond
    expect(connectionAction(project, nodes, { source: 'psu:psu-a', target: 'psu:psu-b', sourceHandle: 'gnd', targetHandle: 'ac' })).toBeUndefined();
    // output-to-output wiring is never enabled by loose mode
    expect(connectionAction(project, nodes, { source: 'psu:psu-a', target: 'psu:psu-b', sourceHandle: 'power:1', targetHandle: 'power:1' })).toBeUndefined();
    // bogus handles rejected
    expect(connectionAction(project, nodes, { source: 'psu:psu-a', target: 'run:run-a', sourceHandle: 'power', targetHandle: 'power' })).toBeUndefined();
  });

  it('manual bond edges disconnect cleanly with undo/redo, automatic topology unchanged', () => {
    const project = twoSupplyProject();
    const store = storeFor(project);
    connectionAction(project, graph(project).nodes, { source: 'psu:psu-a', target: 'psu:psu-b', sourceHandle: 'gnd', targetHandle: 'gnd' })!(store.getState());
    const wired = store.getState().projects[0];
    expect(wired.dcGroundBonds).toHaveLength(1);
    const { nodes, edges } = graph(wired);
    const bond = edges.find(edge => edge.data.dcGroundBond)!;
    expect(bond.data.dcGroundBond?.automatic).toBe(false);
    const target = nodes.find(n => n.id === bond.target)!;
    expect(canDisconnectCable(target.data, bond.data)).toBe(true);
    disconnectCable(store.getState(), wired, target.data, bond.data);
    expect(store.getState().projects[0].dcGroundBonds).toBeUndefined();
    expect(store.getState().projects[0].distros).toEqual(project.distros);
    expect(store.getState().undo()).toBe(true);
    expect(store.getState().projects[0].dcGroundBonds).toEqual([['psu:psu-a', 'psu:psu-b']]);
    expect(store.getState().redo()).toBe(true);
    expect(store.getState().projects[0].dcGroundBonds).toBeUndefined();
  });
});

describe('manual and automatic bond interaction', () => {
  it('an explicit bond over an automatic pair renders one edge, survives topology none, and deleting it restores the automatic edge', () => {
    const project = twoSupplyProject({ dcGroundTopology: 'bridge_psu' });
    const store = storeFor(project);
    // drag over the automatic pair
    connectionAction(project, graph(project).nodes, { source: 'psu:psu-a', target: 'psu:psu-b', sourceHandle: 'gnd', targetHandle: 'gnd' })!(store.getState());
    const manual = store.getState().projects[0];
    const edges = bondEdges(manual);
    expect(edges).toHaveLength(1);
    expect(edges[0].data.dcGroundBond?.automatic).toBe(false);
    // persists when the automatic topology is switched off
    const noTopo = { ...manual, dcGroundTopology: 'none' as const };
    const persisted = bondEdges(noTopo);
    expect(persisted).toHaveLength(1);
    expect(persisted[0].data.dcGroundBond?.automatic).toBe(false);
    // deleting the manual bond while the automatic topology is active restores the automatic edge
    const { nodes } = graph(manual);
    const target = nodes.find(n => n.id === edges[0].target)!;
    disconnectCable(store.getState(), manual, target.data, edges[0].data);
    const after = store.getState().projects[0];
    expect(after.dcGroundBonds).toBeUndefined();
    const restored = bondEdges(after);
    expect(restored).toHaveLength(1);
    expect(restored[0].data.dcGroundBond?.automatic).toBe(true);
  });

  it('stale saved bonds to missing devices are ignored', () => {
    const project = twoSupplyProject({ dcGroundBonds: [['psu:psu-a', 'psu:missing']] });
    expect(bondEdges(project)).toHaveLength(0);
    expect(calculateProjectPlan(project, libraries).commonGround.unbondedGroups.length).toBeGreaterThan(0);
  });
});

describe('grounding validation follows actual continuity', () => {
  const warningFor = (project: Project) => calculateProjectPlan(project, libraries).validationIssues
    .filter(issue => issue.code === 'missing-common-dc-ground');

  it('warns with no bonds, clears once all supply domains are bonded, and returns on an intentionally open return', () => {
    const open = twoSupplyProject();
    expect(warningFor(open)).toHaveLength(1);
    // PSU-domain bond through the distro chain: distro-a is fed by psu-a, so bonding the two distros joins both domains
    const bonded = twoSupplyProject({ dcGroundBonds: [['distro:distro-a', 'distro:distro-b']] });
    expect(warningFor(bonded)).toHaveLength(0);
    // intentionally open load return on distro-b breaks the continuity credit again
    const broken: Project = { ...bonded, dcReturns: { [JSON.stringify(['distro:distro-b', null])]: null } };
    expect(warningFor(broken)).toHaveLength(1);
    // a PSU-only bridge must not count the floating distro as grounded
    expect(warningFor({ ...broken, dcGroundBonds: undefined, dcGroundTopology: 'bridge_psu' })).toHaveLength(1);
  });

  it('credits a physical jumper through a negative bar only when it reaches the other supply', () => {
    const project = twoSupplyProject();
    project.distros.push({ id: 'bar', distroLibraryId: 'bus-bar-negative', label: 'Minus',
      busBar: { terminals: 5, continuousAmps: 30, maxVoltage: 48, terminalAmps: 8, returnPsuId: 'psu-a' } });
    expect(warningFor(project)).toHaveLength(1);
    const link = { source: 'distro:bar', sourceHandle: 'gnd:1', target: 'distro:distro-b', targetHandle: 'gnd:1' };
    expect(warningFor({ ...project, groundLinks: [link] })).toHaveLength(0);
    expect(warningFor({ ...project, groundLinks: [{ ...link, targetHandle: 'gnd:999' }] })).toHaveLength(1);
  });

  it('mixed PSU↔distro bond connects both supply domains', () => {
    // run A direct on PSU A, run B on distro B fed by PSU B: psu-a↔distro-b joins both domains
    const project = testProject({
      controllers: [{
        id: 'controller-instance-1', controllerLibraryId: 'controller-1', label: 'Controller A',
        protocol: 'Art-Net', ipAddress: '192.168.1.50', startUniverse: 0, powerPsuInstanceId: 'psu-a',
      }],
      psus: [
        { id: 'psu-a', psuProductId: 'psu-100-5', label: 'PSU A' },
        { id: 'psu-b', psuProductId: 'psu-100-5', label: 'PSU B' },
      ],
      distros: [{ id: 'distro-b', distroLibraryId: 'distro-1', label: 'Distro B', psuInstanceId: 'psu-b' }],
      runs: [
        testRun({ id: 'run-a', name: 'Run A', psuInstanceId: 'psu-a', controllerInstanceId: 'controller-instance-1', controllerPort: 1 }),
        testRun({ id: 'run-b', name: 'Run B', distroInstanceId: 'distro-b', controllerInstanceId: 'controller-instance-1', controllerPort: 2 }),
      ],
    });
    expect(warningFor(project)).toHaveLength(1);
    const bonded: Project = { ...project, dcGroundBonds: [['distro:distro-b', 'psu:psu-a']] };
    expect(warningFor(bonded)).toHaveLength(0);
  });

  it('three supply domains still warn when only two are bonded', () => {
    const project = testProject({
      controllers: [{
        id: 'controller-instance-1', controllerLibraryId: 'controller-1', label: 'Controller A',
        protocol: 'Art-Net', ipAddress: '192.168.1.50', startUniverse: 0, powerPsuInstanceId: 'psu-a',
      }],
      psus: [
        { id: 'psu-a', psuProductId: 'psu-100-5', label: 'PSU A' },
        { id: 'psu-b', psuProductId: 'psu-100-5', label: 'PSU B' },
        { id: 'psu-c', psuProductId: 'psu-100-5', label: 'PSU C' },
      ],
      distros: [],
      runs: [
        testRun({ id: 'run-a', psuInstanceId: 'psu-a', controllerInstanceId: 'controller-instance-1', controllerPort: 1 }),
        testRun({ id: 'run-b', psuInstanceId: 'psu-b', controllerInstanceId: 'controller-instance-1', controllerPort: 2 }),
        testRun({ id: 'run-c', psuInstanceId: 'psu-c', controllerInstanceId: 'controller-instance-1', controllerPort: 3 }),
      ],
      dcGroundBonds: [['psu:psu-a', 'psu:psu-b']],
    });
    expect(warningFor(project)).toHaveLength(1);
    const fully: Project = { ...project, dcGroundBonds: [['psu:psu-a', 'psu:psu-b'], ['psu:psu-b', 'psu:psu-c']] };
    expect(warningFor(fully)).toHaveLength(0);
  });
});
