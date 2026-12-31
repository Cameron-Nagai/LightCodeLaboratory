import { barSourceFields, pixelGroundKey } from '../../engine/busBar';
import { dcGroundPair } from '../../engine/dcGround';
import { groundLinkId } from '../../engine/groundLinks';
import { setMainSource } from '../../engine/mains';
import { controllerOutputs } from '../../engine/receivers';
import type { DcGroundNodeId, Project } from '../../types/models';
import { returnKey } from './dcReturns';
import { editorGraph, nodeId, type DiagramProps, type Kind } from './editorGraph';

export type CopiedNode = { kind: Kind; key: string; id: string };

/** Use the displayed edges, including generated feeds and allocated ports, not just saved assignments. */
export function copiedWiring(original: DiagramProps, project: Project, copies: Map<string, CopiedNode>): Partial<Project> {
  const { edges } = editorGraph(original, { connectionsOnly: true });
  const internal = edges.flatMap(edge => {
    const source = copies.get(edge.source);
    const target = copies.get(edge.target);
    return source && target ? [{ edge, source, target }] : [];
  });
  if (!internal.length) return {};

  // Only the newly allocated records are writable. Preserve all existing objects for undo.
  const originals = new Map([...copies].map(([id, copy]) => [copy.id, id]));
  function records<T extends { id: string }>(kind: Kind, items: T[]) {
    return new Map(items.filter(item => originals.has(nodeId(kind, item.id))).map(item => [item.id, { ...item }]));
  }
  const runs = records('run', project.runs);
  const controllers = records('controller', project.controllers);
  const distros = records('distro', project.distros);
  const stages = records('stepDown', project.stepDowns ?? []);
  const boards = records('receiver', project.controllers.flatMap(c => c.receivers ?? []));
  const lighting = new Map((project.lightingModules ?? []).filter(m => originals.has(nodeId(m.kind, m.id)))
    .map(m => [m.id, { ...m, inputs: [...m.inputs] }]));
  const patch: Partial<Project> = {};
  const saved = original.project;

  // Receiver output addresses depend on the complete RJ45 chain, in physical order.
  const oldBoards = new Map(saved.controllers.flatMap(c => (c.receivers ?? []).map(board => [nodeId('receiver', board.id), board] as const)));
  const linked = new Map(internal.filter(({ edge }) => edge.data.kind === 'rj45').map(({ target, source }) => [target.key, source]));
  for (const { edge, source, target } of internal) {
    const controller = controllers.get(target.key);
    if (controller && target.kind === 'controller' && edge.data.kind === 'artnet') {
      controller.ethernetInput = { source: source.key, output: edge.data.output };
    }
  }
  for (const [id, board] of boards) {
    const upstream = linked.get(id);
    if (upstream?.kind === 'controller' || (upstream && boards.get(upstream.key)?.senderPort)) {
      board.senderPort = oldBoards.get(originals.get(nodeId('receiver', id))!)?.senderPort;
    }
  }
  const hosts = new Map<string, string>();
  const updatedControllers = project.controllers.map(controller => {
    const copy = controllers.get(controller.id) ?? controller;
    if (!copy.receivers?.some(board => boards.has(board.id))) return copy;
    const receivers = copy.receivers.map(board => {
      if (boards.has(board.id)) hosts.set(board.id, copy.id);
      return boards.get(board.id) ?? board;
    });
    return { ...copy, receivers };
  });
  const ports = new Map<string, number>();
  for (const controller of updatedControllers) {
    if (!controller.receivers?.some(board => boards.has(board.id))) continue;
    for (const output of controllerOutputs(controller, original.libraries)) {
      if (output.receiver) ports.set(`${output.receiver.id}:${output.output}`, output.port);
    }
  }

  const originalRuns = new Map(saved.runs.map(run => [nodeId('run', run.id), run]));
  for (const { edge, source, target } of internal) {
    const { kind, output, signalInput, injectionKey } = edge.data;
    const run = runs.get(target.key);
    const module = lighting.get(target.key);
    const controller = controllers.get(target.key);
    const receiver = boards.get(target.key);
    const groundPort = edge.data.controllerGroundPort;
    const jumper = edge.data.groundLink && { ...edge.data.groundLink, source: source.id, target: target.id };
    const terminal = groundPort ? `gnd:${groundPort}` : edge.data.pixelSignalGround ? 'pixel-signal-ground' : signalInput ?? injectionKey ?? null;
    const cableId = jumper ? groundLinkId(jumper) : JSON.stringify([source.id, target.id, kind, terminal]);
    const length = saved.cableLengthsMeters?.[edge.id];
    const gauge = saved.cableGauges?.[edge.id];
    if (length !== undefined) (patch.cableLengthsMeters ??= { ...project.cableLengthsMeters })[cableId] = length;
    if (gauge !== undefined) (patch.cableGauges ??= { ...project.cableGauges })[cableId] = gauge;
    if (kind === 'ac') {
      const key = target.kind === 'psu' ? `instance:${target.key}` : target.id;
      Object.assign(patch, setMainSource({ ...project, ...patch }, key, source.key));
    } else if (kind === 'artnet' || kind === 'dmx' || kind === 'pwm') {
      if (module && signalInput) module.inputs.push({ source: source.key, signal: kind, output, input: signalInput });
    } else if (kind === 'data' && run) {
      if (source.kind === 'run') run.dataFromRunId = source.key;
      else if (source.kind === 'controller') {
        run.controllerInstanceId = source.key;
        run.controllerPort = output;
      } else if (source.kind === 'receiver') {
        const port = ports.get(`${source.key}:${output}`);
        if (!port) continue;
        run.controllerInstanceId = hosts.get(source.key);
        run.controllerPort = port;
      }
      if (source.kind !== 'run') run.dataDirect = true;
      run.dataDisconnected = undefined;
    } else if (kind === 'negative') {
      if (jumper) {
        (patch.groundLinks ??= [...(project.groundLinks ?? [])]).push(jumper);
      } else if (edge.data.barReturn) {
        const pin = edge.data.barReturn.pin;
        const copy = distros.get(pin ? source.key : target.key);
        const bar = copy?.busBar && (copy.busBar = { ...copy.busBar });
        if (bar && !pin) Object.assign(bar, barSourceFields(source.id));
        if (bar && pin) {
          const key = groundPort && (target.kind === 'controller' || target.kind === 'receiver')
            ? pixelGroundKey(target.kind, target.key, groundPort) : returnKey(target.id, injectionKey);
          bar.returns = { ...bar.returns, [pin]: key };
        }
      } else if (groundPort) {
        const board = target.kind === 'receiver' ? receiver : controller;
        if (board) board.distroGrounds = { ...board.distroGrounds, [groundPort]: { distroId: source.key, output: output || undefined } };
      } else if (edge.data.groundControllerId) {
        const owner = controllers.get(source.key);
        if (owner) owner.signalGround = target.id;
      } else if (edge.data.pixelSignalGround && run) {
        run.pixelSignalGround = source.kind === 'receiver' ? { receiverId: source.key, port: output } : { controllerId: source.key, port: output };
      } else if (edge.data.dcGroundBond && !edge.data.dcGroundBond.automatic) {
        (patch.dcGroundBonds ??= [...(project.dcGroundBonds ?? [])]).push(dcGroundPair(source.id as DcGroundNodeId, target.id as DcGroundNodeId));
      }
    } else if (kind === 'power') {
      // Paired returns are derived. A return to an excluded source must stay open.
      const override = edge.data.returnKey && saved.dcReturns?.[edge.data.returnKey];
      if (override !== undefined) {
        (patch.dcReturns ??= { ...project.dcReturns })[returnKey(target.id, injectionKey)] = override ? copies.get(override)?.id ?? null : null;
      }
      if (run) {
        const old = originalRuns.get(edge.target);
        run.injectionLengthsMeters = old?.injectionLengthsMeters;
        run.omittedInjectionPixels = old?.omittedInjectionPixels;
        if (injectionKey !== undefined) {
          (run.injectionOutputs ??= {})[String(injectionKey)] = { source: source.id, output };
          continue;
        }
        run.powerDisconnected = undefined;
        run.powerInputAtInjection = edge.data.primaryInjection;
        if (source.kind === 'run') run.powerFromRunId = source.key;
        if (source.kind === 'controller') Object.assign(run, { powerControllerId: source.key, controllerPowerOutput: output });
        if (source.kind === 'receiver') Object.assign(run, { powerReceiverId: source.key, receiverPowerOutput: output });
        if (source.kind === 'stepDown') run.powerStepDownId = source.key;
        if (source.kind === 'psu') Object.assign(run, { psuInstanceId: source.key, psuOutput: output });
        if (source.kind === 'distro') Object.assign(run, { distroInstanceId: source.key, distroOutput: output });
      } else if (receiver || controller) {
        const load = receiver ?? controller!;
        if (source.kind === 'psu') Object.assign(load, { powerPsuInstanceId: source.key, psuOutput: output });
        if (source.kind === 'distro') Object.assign(load, { powerDistroInstanceId: source.key, distroOutput: output });
        if (receiver && source.kind === 'stepDown') receiver.powerStepDownId = source.key;
        if (controller && (load.powerPsuInstanceId || load.powerDistroInstanceId)) controller.powerDisconnected = undefined;
      } else if (source.kind === 'psu') {
        const load = module?.kind === 'decoder' ? module : stages.get(target.key) ?? distros.get(target.key);
        if (load) {
          load.psuInstanceId = source.key;
          load.psuOutput = output;
        }
      }
    }
  }
  if (runs.size) patch.runs = project.runs.map(r => runs.get(r.id) ?? r);
  if (controllers.size || boards.size) patch.controllers = updatedControllers;
  if (lighting.size) patch.lightingModules = project.lightingModules?.map(m => lighting.get(m.id) ?? m);
  if (stages.size) patch.stepDowns = project.stepDowns?.map(s => stages.get(s.id) ?? s);
  if (distros.size) patch.distros = project.distros.map(d => distros.get(d.id) ?? d);
  return patch;
}
