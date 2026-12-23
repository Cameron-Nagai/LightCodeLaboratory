import { describe, expect, it } from 'vitest';
import { createExampleProject } from '../../data/exampleProject';
import { createSeedLibraries } from '../../data/seedLibraries';
import { calculateProjectPlan } from '../../engine';
import { newLightingModule } from '../../engine/lighting';
import { createAppStore } from '../../store/useAppStore';
import type { Project } from '../../types/models';
import { bulkModulePatch, sharedKind } from '../diagram/bulkModules';
import { editorGraph, type DiagramProps } from '../diagram/editorGraph';

const libraries = createSeedLibraries();
function diagram(project: Project) {
  const props: DiagramProps = { project, plan: calculateProjectPlan(project, libraries), libraries, unitSystem: 'metric' };
  return { props, nodes: editorGraph(props).nodes };
}

describe('diagram bulk editing', () => {
  it('only offers shared settings for two or more modules of the same kind', () => {
    const { nodes, props } = diagram(createExampleProject());
    const strips = nodes.filter(n => n.data.kind === 'run');
    expect(sharedKind(strips)).toBe('run');
    expect(sharedKind(strips.slice(0, 1))).toBeUndefined();
    expect(sharedKind(nodes)).toBeUndefined();
    expect(() => bulkModulePatch(props, nodes, new FormData())).toThrow(/same type/);
  });

  it('preserves separate labels, unselected feeds and output counts, and undoes the whole selection at once', () => {
    const store = createAppStore();
    const id = store.getState().loadExampleProject();
    const current = () => store.getState().projects.find(p => p.id === id)!;
    const first = current().psus[0];
    store.getState().updateProject(id, { psus: [
      first, { ...first, id: 'b', label: 'B', outputCount: 7 }, { ...first, id: 'c', label: 'C' },
    ] });
    const before = current();
    const { props, nodes } = diagram(before);
    const supplies = nodes.filter(n => n.data.kind === 'psu' && [first.id, 'b'].includes(n.data.key));
    const fields = new FormData();
    fields.set('notes', 'Stage left');
    fields.set('mains', 'off');
    store.getState().updateProject(id, bulkModulePatch(props, supplies, fields));
    expect(current().psus).toEqual(before.psus.map(p => p.id === 'c' ? p : { ...p, notes: 'Stage left' }));
    expect(current().disconnectedMains).toEqual(expect.arrayContaining([`instance:${first.id}`, 'instance:b']));
    expect(current().disconnectedMains).not.toContain('instance:c');
    expect(store.getState().undo()).toBe(true);
    expect(current()).toEqual(before);
  });

  it('keeps the first circuit in sync with the project defaults without changing other breakers', () => {
    const project = createExampleProject();
    project.acMains = ['a', 'b', 'c'].map(id => ({ id, name: id, voltage: 120, breakerRatingAmps: 15 }));
    const { props, nodes } = diagram(project);
    const fields = new FormData();
    fields.set('breaker', '20');
    const patch = bulkModulePatch(props, nodes.filter(n => n.data.kind === 'mains').slice(0, 2), fields);
    expect(patch.breakerRatingAmps).toBe(20);
    expect(patch.acMains?.map(main => main.breakerRatingAmps)).toEqual([20, 20, 15]);
  });

  it('blocks removing an occupied decoder port, even when the receiving LED is not selected', () => {
    const project = createExampleProject();
    const decoder = newLightingModule('decoder', []);
    const led = newLightingModule('pwmLed', []);
    led.inputs = [{ source: decoder.id, signal: 'pwm', output: 4, input: 1 }];
    project.lightingModules = [decoder, newLightingModule('decoder', [decoder]), led];
    const { props, nodes } = diagram(project);
    const selected = nodes.filter(n => n.data.kind === 'decoder');
    const fields = new FormData();
    fields.set('pwmOut', '3');
    expect(() => bulkModulePatch(props, selected, fields)).toThrow(/disconnect/);
    fields.set('pwmOut', '6');
    const patch = bulkModulePatch(props, selected, fields);
    expect(patch.lightingModules?.map(m => m.kind === 'decoder' ? m.pwmOut : m.inputs)).toEqual([6, 6, led.inputs]);
  });

  it('checks each converter before changing voltages and leaves individual ratings alone', () => {
    const project = createExampleProject();
    project.stepDowns = [
      { id: 'a', label: 'A', inputVoltage: 48, outputVoltage: 12, ratedOutputWatts: 100, efficiencyPercent: 92 },
      { id: 'b', label: 'B', inputVoltage: 24, outputVoltage: 5, ratedOutputWatts: 60, efficiencyPercent: 90 },
    ];
    const { props, nodes } = diagram(project);
    const selected = nodes.filter(n => n.data.kind === 'stepDown');
    const fields = new FormData();
    fields.set('outputVoltage', '24');
    fields.set('efficiency', '95');
    expect(() => bulkModulePatch(props, selected, fields)).toThrow(/B needs/);
    fields.set('inputVoltage', '48');
    expect(bulkModulePatch(props, selected, fields).stepDowns).toEqual(
      project.stepDowns.map(unit => ({ ...unit, inputVoltage: 48, outputVoltage: 24, efficiencyPercent: 95 })),
    );
  });

  it('sets only selected PWM feed cables and recalculates drop independently of LED length', () => {
    const project = createExampleProject();
    const decoder = newLightingModule('decoder', []);
    const leds = Array.from({ length: 4 }, () => newLightingModule('pwmLed', []));
    leds.slice(0, 3).forEach((led, i) => {
      led.inputs = [{ source: decoder.id, signal: 'pwm', output: i + 1, input: 1 }];
    });
    project.lightingModules = [decoder, ...leds];
    const { props, nodes } = diagram(project);
    const selected = nodes.filter(n => n.data.kind === 'pwmLed' && n.data.key !== leds[2].id);
    const cables = editorGraph(props).edges.filter(e => e.data.kind === 'pwm');
    project.cableLengthsMeters = Object.fromEntries(cables.map(e => [e.id, 1]));
    const fields = new FormData();
    fields.set('feedLength', '10');
    const patch = bulkModulePatch({ ...props, unitSystem: 'imperial' }, selected, fields);
    expect(patch.lightingModules).toEqual(project.lightingModules);
    const updated = editorGraph(diagram({ ...project, ...patch }).props).edges.filter(e => e.data.kind === 'pwm');
    expect(updated).toHaveLength(3);
    for (const cable of updated) {
      expect(cable.data.lengthMeters).toBeCloseTo(cable.target === `pwmLed:${leds[2].id}` ? 1 : 3.048);
      expect(cable.data.inputWire?.drop).toBeGreaterThan(0);
    }
    fields.set('feedLength', '0');
    expect(bulkModulePatch(props, selected, fields).cableLengthsMeters?.[cables[0].id]).toBe(0);
    fields.set('feedLength', '');
    expect(bulkModulePatch(props, selected, fields).cableLengthsMeters).toBeUndefined();
  });

  it('accepts zero brightness and converts imperial lengths without changing per-module density', () => {
    const project = createExampleProject();
    project.lightingModules = [newLightingModule('pwmLed', []), newLightingModule('pwmLed', [])];
    const second = project.lightingModules[1];
    if (second.kind === 'pwmLed') second.ledsPerMeter = 30;
    const { props, nodes } = diagram(project);
    const fields = new FormData();
    fields.set('brightness', '0');
    fields.set('length', '10');
    const patch = bulkModulePatch({ ...props, unitSystem: 'imperial' }, nodes.filter(n => n.data.kind === 'pwmLed'), fields);
    expect(patch.lightingModules).toEqual(project.lightingModules.map(m => ({ ...m, brightness: 0, lengthMeters: expect.closeTo(3.048, 8) })));
  });
});
