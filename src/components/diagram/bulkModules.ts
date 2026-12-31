import { pruneLightingInputs, pwmStripPlan } from '../../engine/lighting';
import { lostEthernetInputs } from '../../engine/controllerEthernet';
import { editMains, projectMains, setMainSource } from '../../engine/mains';
import { pwmLeadId } from '../../engine/powerPlan';
import { feetToMeters } from '../../engine/units';
import type { AcMain, Project, ProjectController, ProjectStepDown, Voltage } from '../../types/models';
import { projectSchema } from '../../types/schemas';
import type { DiagramProps, HardwareNode } from './editorGraph';

export function sharedKind(nodes: HardwareNode[]) {
  const kind = nodes[0]?.data.kind;
  return nodes.length > 1 && nodes.every(node => node.data.kind === kind) ? kind : undefined;
}

// Build one project patch, never copy a representative module over its peers.
export function bulkModulePatch({ project, plan, unitSystem }: DiagramProps, nodes: HardwareNode[], fields: FormData): Partial<Project> {
  const kind = sharedKind(nodes);
  if (!kind || kind === 'run') throw new Error('Choose multiple modules of the same type.');
  const entries = new Map(Array.from(fields, ([key, entry]) => [key, String(entry).trim()] as const));
  const value = (field: string) => entries.get(field) ?? '';
  const number = (field: string) => Number(value(field));
  const meters = (field: string) => unitSystem === 'imperial' ? feetToMeters(number(field)) : number(field);
  const prefix = value('prefix');
  const patch: Partial<Project> = {};
  const labels = { ...project.diagramLabels };
  const overrides = { ...project.autoPsuOverrides };
  const ids = new Set<string>();
  const names = new Map<string, string>();
  const model = value('model');
  const mains = value('mains');
  for (const [i, { id, data }] of nodes.entries()) {
    const label = `${prefix} ${i + 1}`;
    if (data.generatedLabel !== undefined) {
      if (prefix) labels[id] = label;
      if (model && (kind === 'group' || kind === 'psu')) {
        if (model === 'auto') delete overrides[id];
        else overrides[id] = model;
      }
    } else {
      ids.add(data.key);
      if (prefix) names.set(data.key, label);
    }
    if (mains && data.mainsKey) {
      Object.assign(patch, setMainSource({ ...project, ...patch }, data.mainsKey, mains, plan.powerPlan.mains.feeds));
    }
  }
  if (nodes.some(node => node.data.generatedLabel !== undefined)) {
    if (prefix) patch.diagramLabels = labels;
    if (model) patch.autoPsuOverrides = Object.keys(overrides).length ? overrides : undefined;
  }
  const rename = (item: { id: string; label: string }) => names.get(item.id) ?? item.label;
  if (kind === 'mains') {
    const mains = projectMains(project).map(main => !ids.has(main.id) ? main : {
      ...main, name: names.get(main.id) ?? main.name,
      voltage: (number('voltage') || main.voltage) as AcMain['voltage'],
      breakerRatingAmps: (number('breaker') || main.breakerRatingAmps) as AcMain['breakerRatingAmps'],
    });
    Object.assign(patch, editMains(project, mains));
  }
  if (kind === 'psu' && ids.size) {
    patch.psus = project.psus.map(psu => !ids.has(psu.id) ? psu : {
      ...psu, label: rename(psu), psuProductId: model || psu.psuProductId,
      ...(value('outputs') && { outputCount: number('outputs') }),
      ...(value('notes') && { notes: value('notes') }),
    });
  }
  if (kind === 'distro' && ids.size) {
    patch.distros = project.distros.map(board => !ids.has(board.id) ? board : {
      ...board, label: rename(board), distroLibraryId: model || board.distroLibraryId,
      ...(value('controller') && { controllerInstanceId: value('controller') === 'none' ? undefined : value('controller') }),
      ...(value('notes') && { notes: value('notes') }),
    });
  }
  if (kind === 'stepDown' && ids.size) {
    patch.stepDowns = project.stepDowns?.map(unit => {
      if (!ids.has(unit.id)) return unit;
      const next = { ...unit, label: rename(unit) };
      if (value('watts')) next.ratedOutputWatts = number('watts');
      if (value('efficiency')) next.efficiencyPercent = number('efficiency');
      if (value('inputVoltage')) {
        next.inputVoltage = value('inputVoltage') === 'auto' ? undefined : number('inputVoltage') as ProjectStepDown['inputVoltage'];
        const source = plan.powerPlan.stepDownPlans.find(p => p.stepDown.id === unit.id)?.sourceVoltage;
        if (source && (next.inputVoltage ? source !== next.inputVoltage : source !== 24 && source !== 48)) {
          throw new Error(`${unit.label} has a ${source} V supply. Choose a matching input voltage or disconnect it first.`);
        }
      }
      if (value('outputVoltage')) next.outputVoltage = number('outputVoltage') as ProjectStepDown['outputVoltage'];
      if ((next.outputVoltage ?? 12) >= (next.inputVoltage ?? 24)) {
        throw new Error(`${unit.label} needs a lower output than input voltage. A 24 V output requires 48 V input.`);
      }
      return next;
    });
  }
  if (kind === 'controller') {
    patch.controllers = project.controllers.map(ctrl => !ids.has(ctrl.id) ? ctrl : {
      ...ctrl, label: rename(ctrl),
      ...(value('protocol') && { protocol: value('protocol') as ProjectController['protocol'] }),
      ...(value('index') && { artNetIndexingOverride: value('index') === 'default' ? undefined : value('index') as ProjectController['artNetIndexingOverride'] }),
    });
  }
  if (kind === 'receiver') {
    const source = value('source');
    patch.controllers = project.controllers.map(ctrl => !ctrl.receivers?.some(board => ids.has(board.id)) ? ctrl : {
      ...ctrl, receivers: ctrl.receivers.map(board => {
        if (!ids.has(board.id)) return board;
        const next = { ...board, label: rename(board) };
        if (source) {
          next.powerStepDownId = undefined;
          next.powerPsuInstanceId = source.startsWith('psu:') ? source.slice(4) : undefined;
          next.powerDistroInstanceId = source.startsWith('distro:') ? source.slice(7) : undefined;
          if (next.powerPsuInstanceId !== board.powerPsuInstanceId) next.psuOutput = undefined;
          if (next.powerDistroInstanceId !== board.powerDistroInstanceId) next.distroOutput = undefined;
        }
        return next;
      }),
    });
  }
  if (kind === 'showPc' || kind === 'networkSwitch' || kind === 'gateway' || kind === 'decoder' || kind === 'pwmLed') {
    if (value('length') && value('count')) throw new Error('Enter a length or an LED count, not both.');
    const pwm = pwmStripPlan(project.lightingModules);
    const modules = (project.lightingModules ?? []).map(module => {
      if (module.kind !== kind || !ids.has(module.id)) return module;
      const next = { ...module, label: rename(module) };
      if (next.kind === 'pwmLed') {
        const stage = pwm.get(next.id);
        if (stage?.source && stage.input && value('feedLength')) {
          const lengths = patch.cableLengthsMeters ??= { ...project.cableLengthsMeters };
          lengths[pwmLeadId(stage.source, next.id, stage.input.input)] = meters('feedLength');
        }
        if (value('brightness') && stage?.head.id === next.id) next.brightness = number('brightness');
        if (value('wattsPerLed')) next.wattsPerLed = number('wattsPerLed');
        if (value('density')) next.ledsPerMeter = number('density');
        if (value('length')) {
          next.sizing = 'length';
          next.lengthMeters = meters('length');
        }
        if (value('count')) {
          next.sizing = 'count';
          next.ledCount = number('count');
        }
      } else {
        if (next.kind !== 'showPc' && value('artnetIn')) next.artnetIn = number('artnetIn');
        if (value('artnetOut')) next.artnetOut = number('artnetOut');
        if ('dmxIn' in next) {
          if (value('dmxIn')) next.dmxIn = number('dmxIn');
          if (value('dmxOut')) next.dmxOut = number('dmxOut');
        }
        if (next.kind !== 'decoder' && value('acWatts')) next.acWatts = number('acWatts');
        if (next.kind === 'decoder') {
          if (value('pwmOut')) next.pwmOut = number('pwmOut');
          if (value('voltage')) {
            next.autoInputVoltage = value('voltage') === 'auto';
            if (!next.autoInputVoltage) next.voltage = number('voltage') as Voltage;
          }
          if (value('outputVoltage')) next.outputVoltage = number('outputVoltage');
        }
      }
      return next;
    });
    patch.lightingModules = modules;
    if (kind === 'pwmLed' && value('feedLength') && !patch.cableLengthsMeters) {
      throw new Error('Connect a PWM input before setting its feed run length.');
    }
  }
  if (!projectSchema.safeParse({ ...project, ...patch }).success) throw new Error('Check the selected values. No modules were changed.');
  const modules = patch.lightingModules;
  if (modules && (lostEthernetInputs(project.controllers, modules).length || pruneLightingInputs(modules).some((m, i) => m.inputs.length < modules[i].inputs.length))) {
    throw new Error('These port counts would disconnect a cable. Keep the connected ports or disconnect them first.');
  }
  return patch;
}
