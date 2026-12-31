import type { ProjectPlan } from '../engine';
import { controllerPortCount, SPLIT_DATA_WARNING } from '../engine/dataPlan';
import { controllerOutputs } from '../engine/receivers';
import { falconF16v4Layout } from '../engine/falconF16v4';
import type { Libraries, Project } from '../types/models';
import { draftNotice, exportNotice } from './notice';
import type { Template } from './templates';

interface WledSegment {
  id: number;
  n: string;
  start: number;
  stop: number;
  bri: number;
}

/** Builds a conservative WLED-style planning stub grouped by controller output port. */
export function generateWledJsonConfig(project: Project, plan: ProjectPlan, libraries: Libraries): string {
  const portMap = new Map<string, typeof plan.dataPlan.patchTable>();
  for (const patch of plan.dataPlan.patchTable) {
    if (!patch.controllerId || patch.port === undefined) continue;
    const key = `${patch.controllerId}:${patch.port}`;
    portMap.set(key, [...(portMap.get(key) ?? []), patch]);
  }

  const ins: unknown[] = [];
  const segments: WledSegment[] = [];
  const runById = new Map(project.runs.map(run => [run.id, run]));
  const splitPorts = new Set(plan.dataPlan.portUsage.filter(p => p.branched).map(p => `${p.controllerId}:${p.port}`));

  for (const controller of project.controllers) {
    const product = libraries.controllers.find((candidate) => candidate.id === controller.controllerLibraryId);
    const portCount = (product ? controllerPortCount(product, controller) : 0) || Math.max(0, ...plan.dataPlan.patchTable.filter((patch) => patch.controllerId === controller.id).map((patch) => patch.port ?? 0));
    // F16v4 chain outputs are sparsely numbered logical ports; iterate the actual output
    // list so active receiver ports beyond the dense local range are not dropped.
    const f16 = product ? falconF16v4Layout(product, controller) : undefined;
    const ports = f16
      ? controllerOutputs(controller, libraries).map(({ port }) => port)
      : Array.from({ length: portCount }, (_, index) => index + 1);
    for (const port of ports) {
      const key = `${controller.id}:${port}`;
      const patches = portMap.get(key) ?? [];
      const split = splitPorts.has(key);
      const firstRun = patches.length > 0 ? runById.get(patches[0].runId) : undefined;
      const led = firstRun ? libraries.leds.find((candidate) => candidate.id === firstRun.ledProductId) : undefined;
      const portPixels = patches.reduce((max, patch) => Math.max(max, patch.pixelEnd), 0);
      ins.push({
        start: 0,
        len: portPixels,
        pin: null,
        gpio: null,
        order: led?.colorOrder ?? 'GRB',
        type: led?.chip ?? 'unknown',
        rev: false,
        skip: 0,
        _controller: controller.label,
        _port: port,
        _note: 'GPIO/pin is intentionally blank; verify controller output wiring before use.' + (split ? ` ${SPLIT_DATA_WARNING}` : ''),
      });
      // Mirrored pixels cannot have independent segments. Split at strip ends
      // and use the lowest brightness cap for each shared address range.
      const ends = patches.map(patch => patch.pixelEnd);
      const stops = split ? [...new Set(ends)].sort((a, b) => a - b) : ends;
      for (const [i, stop] of stops.entries()) {
        const active = split ? patches.filter(p => p.pixelStart <= stop && p.pixelEnd >= stop) : [patches[i]];
        const cap = Math.min(...active.map(p => runById.get(p.runId)?.brightnessCapPercent ?? 100));
        segments.push({
          id: segments.length,
          n: active.map(p => p.runName).join(' + '),
          start: stops[i - 1] ?? 0,
          stop,
          bri: Math.round((cap / 100) * 255),
        });
      }
    }
  }

  return JSON.stringify({
    _meta: {
      generator: 'LED Install Planner',
      project: project.name,
      planningStub: true,
      draft: draftNotice(plan),
      note: 'Planning stub only. Verify GPIO pins, color order, power injection, and controller-specific WLED settings before installation.',
      generatedAt: new Date().toISOString(),
    },
    hw: { led: { ins } },
    seg: segments,
  }, null, 2);
}

function pad(value: unknown, width: number): string {
  return String(value ?? '').padEnd(width).slice(0, width);
}

/** Generates a monospace, field-readable controller/run patch report. */
export function generatePlainTextPatchList(project: Project, plan: ProjectPlan, template?: Template): string {
  const lines: string[] = [];
  const brand = project.preparedBy?.trim();
  if (template === 'studio') lines.push('='.repeat(78), brand ? `${brand}  /  PATCH LIST` : 'PATCH LIST', '='.repeat(78));
  else if (template === 'folio') lines.push(...(brand ? [brand] : []), 'Controller patch list', '-'.repeat(42));
  else if (template === 'mono') lines.push(brand ? `PATCH LIST  |  ${brand}` : 'PATCH LIST', '-'.repeat(78));
  else lines.push('LED INSTALL PLANNER — PATCH LIST', '='.repeat(78));
  lines.push(`Project: ${project.name}`);
  lines.push(`Client:  ${project.client}`);
  lines.push(`Date:    ${new Date().toLocaleDateString()}`);
  lines.push('');

  for (const controller of project.controllers) {
    lines.push(`CONTROLLER: ${controller.label}`);
    lines.push(`  IP: ${controller.ipAddress || 'not set'}   Protocol: ${controller.protocol}   Start Universe: ${controller.startUniverse}`);
    const patches = plan.dataPlan.patchTable.filter((patch) => patch.controllerId === controller.id).sort((a, b) => (a.port ?? 0) - (b.port ?? 0));
    if (patches.length === 0) {
      lines.push('  No assigned strips.');
    } else {
      const ports = [...new Set(patches.map((patch) => patch.port ?? 0))].sort((a, b) => a - b);
      for (const port of ports) {
        const usage = plan.dataPlan.portUsage.find((candidate) => candidate.controllerId === controller.id && candidate.port === port);
        lines.push(`  PORT ${usage?.hardwareAddress ? `${usage.hardwareAddress.pixelPort} (${usage.hardwareAddress.senderJack})` : port}${usage ? ` — ${usage.pixelCount}/${usage.maxPixelsPerPort}px · ${usage.maxFps.toFixed(1)} FPS` : ''}`);
        if (!template) {
          lines.push(`    ${pad('Strip', 28)} ${pad('Universe/Ch', 18)} ${pad('Pixels', 12)} ${pad('Art-Net', 14)} Channels`);
          lines.push(`    ${'-'.repeat(72)}`);
        } else if (template === 'mono') lines.push('    Strip  |  Universe/Ch  |  Pixels  |  Art-Net  |  Channels');
        for (const patch of patches.filter((candidate) => candidate.port === port)) {
          const address = `U${patch.startUniverse} Ch${patch.startChannel} → U${patch.endUniverse} Ch${patch.endChannel}`;
          const pixels = `${patch.pixelStart}–${patch.pixelEnd}`;
          const artNet = `${patch.artNet.net}/${patch.artNet.subnet}/${patch.artNet.universe}`;
          if (template === 'studio') lines.push(`    ${patch.runName}  /  ${address}`, `    Pixels ${pixels}   Art-Net ${artNet}   ${patch.channels} channels`, '');
          else if (template === 'folio') lines.push('', `    ${patch.runName}`, `      Patch     ${address}`, `      Pixels    ${pixels}`, `      Art-Net   ${artNet}`, `      Channels  ${patch.channels}`, '');
          else if (template === 'mono') lines.push(`    ${[patch.runName, address, pixels, artNet, patch.channels].join('  |  ')}`);
          else lines.push(`    ${pad(patch.runName, 28)} ${pad(address, 18)} ${pad(pixels, 12)} ${pad(artNet, 14)} ${patch.channels}`);
        }
      }
    }
    lines.push('');
  }

  if (plan.dataPlan.unassignedRunIds.length > 0) {
    lines.push('UNASSIGNED STRIPS');
    for (const runId of plan.dataPlan.unassignedRunIds) {
      lines.push(`  ! ${project.runs.find((run) => run.id === runId)?.name ?? runId}`);
    }
    lines.push('');
  }
  for (const issue of plan.validationIssues) {
    if (issue.code === 'split-data-output') lines.push(`WARNING: ${issue.message}`);
  }
  lines.push(exportNotice(plan));
  return lines.join('\n');
}
