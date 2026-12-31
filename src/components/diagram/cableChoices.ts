import type { Connection } from '@xyflow/react';
import type { MainsFeed } from '../../engine/mains';
import type { Project } from '../../types/models';
import { groundJumper, RUN_GROUND_INPUT } from './dcReturns';
import { barReturnKey, connectionAction, type CableEdge, type HardwareNode } from './editorGraph';

export interface ModuleSockets {
  node: HardwareNode;
  outputs: string[];
  inputs: string[];
}

export interface CableChoice extends Connection {
  sourceHandle: string;
  targetHandle: string;
  type: string;
  output: string;
  input: string;
  replaces?: string;
  inUse: boolean;
}

const signals: Record<string, string> = {
  data: 'Data', power: 'DC power', ac: 'AC mains', rj45: 'RJ45', artnet: 'Ethernet', dmx: 'DMX', pwm: 'PWM',
};

function socketName(node: HardwareNode, handle: string, output: boolean) {
  const [kind, pin] = handle.split(':');
  if (kind === 'injection') {
    if (pin === 'add') return `New injection at ${node.data.newInjection?.distance}`;
    if (pin === 'primary') return `Power input at ${node.data.primaryInjection?.distance}`;
    const tap = node.data.injectionTaps?.find(t => handle === `injection:${t.key}`);
    return `Injection at ${tap?.distance}`;
  }
  if (kind === 'rj45' && output) {
    if (node.data.kind === 'receiver') return 'Chain out';
    const socket = node.data.controllerChainSockets?.find(s => s.pin === Number(pin));
    if (socket) return socket.label;
  }
  if (kind === 'gnd' && node.data.barPolarity === 'negative') return pin ? `Negative ${pin}` : 'IN -';
  if (kind === 'gnd' && node.data.kind === 'distro') return pin ? `Negative ${pin}` : 'Common GND';
  if (handle === 'dc-in-negative') return 'IN -';
  if (kind === 'gnd' || handle === RUN_GROUND_INPUT) return pin ? `GND ${pin}` : 'GND';
  if (kind === 'ac') return output ? 'AC out' : 'AC in';
  const index = handle.split(':').pop();
  return `${signals[kind]} ${output ? 'out' : 'in'}${pin ? ` ${index}` : ''}`;
}

// Use the actual sockets on each rendered card (including sparse controller ports)
// and the same validation as a dragged wire. Never manufacture a port from a count.
export function cableChoices(project: Project, nodes: HardwareNode[], edges: CableEdge[], feeds: readonly MainsFeed[],
  first: ModuleSockets, second: ModuleSockets, reviewable?: (from: HardwareNode, to: HardwareNode, output: string) => boolean) {
  const choices: CableChoice[] = [];
  function previousPort(edge: CableEdge, bond: boolean) {
    const module = nodes.find(n => n.id === (bond ? edge.target : edge.source));
    if (!module) return 'another module';
    if (bond || !edge.sourceHandle) return module.data.label;
    const handle = edge.data.kind === 'negative' && edge.data.returnKey ? 'gnd' : edge.sourceHandle;
    return `${module.data.label}, ${socketName(module, handle, true)}`;
  }
  for (const [from, to] of [[first, second], [second, first]]) {
    const source = from.node.id, target = to.node.id;
    const inputs = new Set(to.inputs);
    // A DC ground terminal can receive a bond even when drawn as a source.
    if (to.node.data.dcGroundNode && to.outputs.includes('gnd')) inputs.add('gnd');
    for (const handle of to.outputs) if (handle.startsWith('gnd:')) inputs.add(handle);
    for (const sourceHandle of from.outputs) {
      const kind = sourceHandle.split(':')[0];
      if (from.node.data.pixelGroundPortCount && to.node.data.kind === 'distro' && sourceHandle.startsWith('gnd:')) continue;
      for (const targetHandle of inputs) {
        const injection = targetHandle.startsWith('injection:');
        const ground = targetHandle === 'gnd' || targetHandle === RUN_GROUND_INPUT;
        const barFeed = to.node.data.barPolarity === 'negative';
        const barBranch = from.node.data.barPolarity === 'negative';
        if (barFeed && !barBranch && targetHandle.startsWith('gnd:')) continue;
        // Present the physical negative socket, not a second alias on DC IN.
        if (barBranch && (targetHandle === 'power' || targetHandle === 'injection:primary')
          && (inputs.has('gnd') || inputs.has(RUN_GROUND_INPUT))) continue;
        if (kind !== 'gnd' && !(kind === 'power' && injection) && kind !== targetHandle.split(':')[0]) continue;
        if (targetHandle === 'injection:add' && (!to.node.data.newInjection || to.node.data.newInjection.spareOutput === false)) continue;
        if (kind === 'power') {
          const voltage = from.node.data.voltage ?? from.node.data.injectionSupplyVoltage;
          const load = to.node.data;
          if (voltage && load.voltage && (load.kind === 'run' || load.kind === 'distro') && voltage !== load.voltage) continue;
          if (voltage && load.supportedVoltages && !load.supportedVoltages.includes(voltage)) continue;
          if (load.kind === 'run' && load.voltage && from.node.data.supportedVoltages && !from.node.data.supportedVoltages.includes(load.voltage)) continue;
        }
        const connection = { source, target, sourceHandle, targetHandle };
        const jumper = kind === 'gnd' && groundJumper(connection, from.node.data, to.node.data);
        if (jumper && jumper.source !== source) continue;
        if (!connectionAction(project, nodes, connection, feeds) && !reviewable?.(from.node, to.node, sourceHandle)) continue;

        const bond = !jumper && !barFeed && ground && sourceHandle === 'gnd';
        const current = jumper ? undefined : edges.find(edge => {
          if (barFeed) return edge.target === target && edge.data.barReturn?.pin === 0;
          if (bond) {
            if (edge.data.groundControllerId) return edge.data.groundControllerId === from.node.data.key || edge.data.groundControllerId === to.node.data.key;
            return edge.data.dcGroundBond && [source, target].includes(edge.source) && [source, target].includes(edge.target);
          }
          if (edge.target !== target) return false;
          if (barBranch) return edge.data.kind === 'negative' && edge.data.returnKey
            && edge.data.pairedSource !== edge.source && edge.data.returnKey === barReturnKey(to.node.data, targetHandle);
          if (kind === 'gnd') return ground ? edge.data.pixelSignalGround : edge.data.returnKey && edge.data.kind === 'negative' && edge.targetHandle === targetHandle;
          return edge.data.kind === kind && (edge.targetHandle === targetHandle || (targetHandle === 'power' && edge.data.primaryInjection));
        });
        if (bond && current && [source, target].includes(current.source) && [source, target].includes(current.target)) continue;
        if (current?.source === source && (kind === 'ac' || current.sourceHandle === sourceHandle
          || (kind === 'gnd' && current.data.returnKey))) continue;
        const type = jumper || (from.node.data.kind === 'distro' && targetHandle.startsWith('gnd:')) ? 'Ground only'
          : barFeed || barBranch ? 'DC return' : kind === 'gnd' ? (ground ? 'Ground' : 'DC return') : injection ? 'Power injection' : signals[kind];
        if (bond && choices.some(choice => choice.sourceHandle === 'gnd' && choice.type === type)) continue;
        if (kind === 'ac' && choices.some(choice => choice.type === type)) continue;
        const inUse = edges.some(edge => edge.source === source && edge.sourceHandle === sourceHandle);
        choices.push({
          ...connection, type, inUse,
          output: socketName(from.node, sourceHandle, true),
          input: socketName(to.node, targetHandle, false),
          replaces: current && previousPort(current, bond),
        });
      }
    }
  }
  const rank = (choice: CableChoice) => (choice.type === 'DC return' ? 16 : choice.type === 'Ground' ? 8 : 0) + (choice.replaces ? 4 : 0)
    + (choice.source !== first.node.id ? 2 : 0) + Number(choice.inUse);
  return choices.sort((a, b) => rank(a) - rank(b));
}
