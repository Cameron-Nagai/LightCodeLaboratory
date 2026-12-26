import { describe, expect, it } from 'vitest';
import { memoryRepository } from '../../data/repository';
import { calculateProjectPlan } from '../../engine';
import { runConfiguration } from '../../engine/runConfiguration';
import { createAppStore } from '../../store/useAppStore';
import { projectSchema } from '../../types/schemas';
import { addDiagramHardware } from '../diagram/addHardware';
import { editorGraph, type DiagramProps, type DropSources } from '../diagram/editorGraph';

function setup() {
  const store = createAppStore(memoryRepository());
  const projectId = store.getState().loadExampleProject();
  const current = () => store.getState().projects.find((candidate) => candidate.id === projectId)!;
  const props = (): DiagramProps => ({
    project: current(),
    libraries: store.getState().libraries,
    plan: calculateProjectPlan(current(), store.getState().libraries),
    unitSystem: 'imperial',
  });
  const dropRun = (sources?: DropSources) => {
    const addedId = addDiagramHardware(store.getState(), props(), 'run', sources);
    const run = current().runs.find((candidate) => candidate.id === addedId);
    expect(run, 'added run').toBeDefined();
    return run!;
  };
  return { store, projectId, current, props, dropRun };
}

describe('last configured run template', () => {
  it('keeps inherited taps auto-connected and only applies the selected override to new strips', () => {
    const { store, projectId, current, props, dropRun } = setup();
    const template = current().runs[0];
    store.getState().updateRun(projectId, template.id, {
      pixelsPerMeterOverride: 10, lengthMeters: 12, injectionModeOverride: 'manual', customInjectionIntervalPixels: 10,
    });
    store.getState().updateProject(projectId, {
      autoConnectDroppedRuns: true,
      assumptions: { ...current().assumptions, injectionMode: 'common_rule', commonInjectionPixels12V: 40 },
    });
    const inherited = dropRun();
    expect(inherited.injectionModeOverride).toBeUndefined();
    expect(inherited.customInjectionIntervalPixels).toBeUndefined();
    const taps = editorGraph(props()).nodes.find(n => n.id === `run:${inherited.id}`)?.data.injectionTaps;
    expect(taps?.map(tap => [tap.key, tap.connected])).toEqual([[40, true], [80, true]]);

    store.getState().updateProject(projectId, { assumptions: {
      ...current().assumptions, autoInjectionEnabled: true, newStripInjectionMode: 'custom_interval', customInjectionIntervalMeters: 3,
    } });
    const fixed = dropRun();
    expect(fixed.injectionModeOverride).toBe('custom_interval');
    expect(fixed.customInjectionIntervalMeters).toBe(3);
    expect(fixed.customInjectionIntervalPixels).toBeUndefined();
    const saved = projectSchema.parse(JSON.parse(store.getState().exportProjectJson(projectId)!));
    expect(saved.assumptions).toMatchObject({ autoInjectionEnabled: true, newStripInjectionMode: 'custom_interval' });

    store.getState().updateProject(projectId, { assumptions: {
      ...current().assumptions, injectionMode: 'manual', autoInjectionEnabled: false, customInjectionIntervalPixels: 60,
    } });
    const next = dropRun();
    const results = props().plan.powerPlan.runPowerPlans;
    expect(results.find(p => p.runId === fixed.id)?.injection).toMatchObject({ modeUsed: 'custom_interval', intervalMeters: 3 });
    for (const run of [inherited, next]) {
      expect(results.find(p => p.runId === run.id)?.injection).toMatchObject({ modeUsed: 'manual', injectionCount: 0 });
    }
  });

  it('keeps strip copper through bulk edits, save and repeated drops without applying it to nodes', () => {
    const { store, projectId, current, dropRun } = setup();
    const [nodes, , strip] = current().runs;
    store.getState().bulkUpdateRuns(projectId, [strip.id, nodes.id], { stripCopperOzOverride: 2 });
    const saved = projectSchema.parse(JSON.parse(JSON.stringify(current())));
    expect(saved.runs[0].stripCopperOzOverride).toBeUndefined();
    expect(saved.runs[2].stripCopperOzOverride).toBe(2);
    expect(saved.lastConfiguredRunId).toBe(strip.id);
    expect(dropRun().stripCopperOzOverride).toBe(2);
    store.getState().updateRun(projectId, strip.id, { ledProductId: nodes.ledProductId });
    expect(current().runs[2].stripCopperOzOverride).toBeUndefined();
  });

  it('marks a run whose configuration changed and inherits it on click and drag', () => {
    const { store, projectId, current, dropRun } = setup();
    const [first, second] = current().runs;
    expect(current().runs.length).toBeGreaterThanOrEqual(2);

    store.getState().updateRun(projectId, first.id, {
      brightnessCapPercent: 42,
      lengthMeters: 7.5,
      pixelCount: 150,
      manualInjectionPositionsMeters: [0.5, 2.5],
    });
    expect(current().lastConfiguredRunId).toBe(first.id);

    // Selection, rename, rewiring and no-ops never move the template marker.
    store.getState().setSelectedRunId(second.id);
    store.getState().updateRun(projectId, second.id, { name: 'Renamed' });
    store.getState().updateRun(projectId, second.id, { distroOutput: 3 });
    store.getState().updateRun(projectId, second.id, {});
    expect(current().lastConfiguredRunId).toBe(first.id);

    for (const added of [dropRun(), dropRun({ power: { kind: 'run', id: first.id }, data: { kind: 'run', id: first.id } })]) {
      expect(added.id).not.toBe(first.id);
      expect(added.name).not.toBe(first.name);
      expect(added.brightnessCapPercent).toBe(42);
      expect(added.lengthMeters).toBe(7.5);
      expect(added.pixelCount).toBe(150);
      expect(added.manualInjectionPositionsMeters).toEqual([0.5, 2.5]);
      expect(added.manualInjectionPositionsMeters).not.toBe(current().runs.find((run) => run.id === first.id)!.manualInjectionPositionsMeters);
      // Fresh wiring — configuration is inherited, assignments are not.
      expect(added.powerFromRunId).toBeUndefined();
      expect(added.dataFromRunId).toBeUndefined();
      expect(added.controllerInstanceId).toBeUndefined();
    }
  });

  it('switches to the latest configured run and undoes back to the previous one', () => {
    const { store, projectId, current, dropRun } = setup();
    const [first, second] = current().runs;
    store.getState().updateRun(projectId, first.id, { brightnessCapPercent: 42 });
    store.getState().updateRun(projectId, second.id, { brightnessCapPercent: 66 });
    expect(current().lastConfiguredRunId).toBe(second.id);
    expect(dropRun().brightnessCapPercent).toBe(66);

    expect(store.getState().undo()).toBe(true); // undo the drop
    expect(store.getState().undo()).toBe(true); // undo the second updateRun
    expect(current().lastConfiguredRunId).toBe(first.id);
    expect(dropRun().brightnessCapPercent).toBe(42);

    // A bulk edit marks the last targeted run whose configuration changed.
    const third = current().runs[2];
    store.getState().bulkUpdateRuns(projectId, [first.id, third.id], { pixelCount: 99 });
    expect(current().lastConfiguredRunId).toBe(third.id);
  });

  it('survives a schema round trip and falls back after deletion', () => {
    const { store, projectId, current, dropRun } = setup();
    const [first] = current().runs;
    store.getState().updateRun(projectId, first.id, { brightnessCapPercent: 33 });

    const roundTripped = projectSchema.parse(JSON.parse(JSON.stringify(current())));
    expect(roundTripped.lastConfiguredRunId).toBe(first.id);

    store.getState().deleteRun(projectId, first.id);
    expect(current().lastConfiguredRunId).toBeUndefined();
    // Falls back to the last valid array run — capture it before the drop adds one.
    const fallback = current().runs[current().runs.length - 1];
    const added = dropRun();
    const fallbackConfig = runConfiguration(fallback);
    for (const [key, value] of Object.entries(fallbackConfig)) {
      expect((added as unknown as Record<string, unknown>)[key], key).toEqual(value);
    }

    // A stale configured id that no longer resolves to a run also falls back.
    const stale = { ...current(), lastConfiguredRunId: 'missing-run' };
    const staleProps = (): DiagramProps => ({
      project: stale,
      libraries: store.getState().libraries,
      plan: calculateProjectPlan(stale, store.getState().libraries),
      unitSystem: 'imperial',
    });
    const count = current().runs.length;
    const addedId = addDiagramHardware(store.getState(), staleProps(), 'run');
    expect(current().runs.length).toBe(count + 1);
    expect(current().runs.find((run) => run.id === addedId)!.ledProductId).toBe(stale.runs[stale.runs.length - 1].ledProductId);
  });

  it('keeps auto-connect drop wiring rules against a mismatched power voltage', () => {
    const { store, projectId, current, dropRun } = setup();
    store.getState().updateProject(projectId, { autoConnectDroppedRuns: true });
    const [first] = current().runs;
    store.getState().updateRun(projectId, first.id, { voltageOverride: 5 });
    // The 12V LRS-350 in the project cannot feed a 5V run.
    const psu = current().psus.find((candidate) => candidate.psuProductId === 'psu-lrs-350-12');
    expect(psu).toBeDefined();
    const added = dropRun({ power: { kind: 'psu', id: psu!.id } });
    expect(added.voltageOverride).toBe(5);
    // The 12V PSU cannot feed a 5V run, so the drop stays power-disconnected.
    expect(added.psuInstanceId).toBeUndefined();
    expect(added.powerDisconnected).toBe(true);
  });

  it('runConfiguration clones the manual injection array and skips wiring fields', () => {
    const { current } = setup();
    const run = current().runs[0];
    const config = runConfiguration(run);
    const templateKeys = [
      'ledProductId', 'ledTypeOverride', 'voltageOverride', 'pixelsPerMeterOverride', 'ledsPerPixelOverride', 'stripCopperOzOverride',
      'inputMode', 'lengthMeters', 'pixelCount', 'brightnessCapPercent', 'wattageMode', 'wattagePresetId',
      'customWattsPerPixel', 'customWattsPerLed', 'customWattsPerMeter', 'customAmpsPerPixel', 'feedPosition', 'feedWireLengthMeters', 'dataWireLengthMeters', 'feedWireGaugeAwg',
      'injectionGaugesAwg', 'manualInjectionPositionsMeters', 'injectionModeOverride', 'customInjectionIntervalPixels',
      'customInjectionIntervalMeters',
    ];
    expect(Object.keys(config).filter((key) => (config as Record<string, unknown>)[key] !== undefined).every((key) => templateKeys.includes(key))).toBe(true);
    expect(config.name).toBeUndefined();
    expect(config.distroInstanceId).toBeUndefined();
    expect(config.controllerInstanceId).toBeUndefined();
    const withManual = { ...run, manualInjectionPositionsMeters: [1, 4] };
    const cloned = runConfiguration(withManual).manualInjectionPositionsMeters!;
    expect(cloned).toEqual([1, 4]);
    expect(cloned).not.toBe(withManual.manualInjectionPositionsMeters);
  });

  it('cleans up only removed tap settings, including the return, and restores them with undo', () => {
    const { store, projectId, current } = setup();
    const first = current().runs[0];
    const off = JSON.stringify([`run:${first.id}`, 'manual:1']);
    const main = JSON.stringify([`run:${first.id}`, null]);
    const source = `distro:${first.distroInstanceId}`;
    const configured = {
      ...first, feedWireGaugeAwg: 14, injectionModeOverride: 'manual' as const, manualInjectionPositionsMeters: [1, 2],
      injectionLengthsMeters: { 'manual:1': 7, 'manual:2': 3 }, injectionGaugesAwg: { 'manual:1': 16, 'manual:2': 12 },
      injectionOutputs: { 'manual:1': { source, output: 2 }, 'manual:2': { source, output: 3 } },
    };
    store.getState().updateProject(projectId, { runs: [configured], dcReturns: { [off]: null, [main]: source } });
    store.getState().updateRun(projectId, first.id, { manualInjectionPositionsMeters: [2] });
    const saved = projectSchema.parse(JSON.parse(JSON.stringify(current())));
    expect(saved.dcReturns).toEqual({ [main]: source });
    expect(saved.runs[0].injectionLengthsMeters).toEqual({ 'manual:2': 3 });
    expect(saved.runs[0].injectionGaugesAwg).toEqual({ 'manual:2': 12 });
    expect(saved.runs[0].injectionOutputs).toEqual({ 'manual:2': { source, output: 3 } });
    expect(store.getState().undo()).toBe(true);
    expect(current().dcReturns?.[off]).toBeNull();
    expect(current().runs[0].injectionLengthsMeters?.['manual:1']).toBe(7);
    store.getState().bulkUpdateRuns(projectId, [first.id], { manualInjectionPositionsMeters: undefined });
    expect(current().runs[0].injectionLengthsMeters).toBeUndefined();
    expect(current().runs[0].injectionOutputs).toBeUndefined();
    expect(current().runs[0].injectionGaugesAwg).toEqual({});
    store.getState().updateRun(projectId, first.id, { manualInjectionPositionsMeters: [1] });
    expect(current().runs[0].injectionGaugesAwg).toEqual({});
    expect(current().dcReturns?.[off]).toBeUndefined();
  });

  it('clears overrides on the numeric key of an overlapping manual tap only', () => {
    const { store, projectId, current, props } = setup();
    const first = current().runs[0];
    const run = { ...first, injectionModeOverride: 'custom_interval' as const, customInjectionIntervalMeters: 2, manualInjectionPositionsMeters: [2] };
    store.getState().updateProject(projectId, { runs: [run] });
    const [key, other] = props().plan.powerPlan.runPowerPlans[0].injection.pointKeys;
    expect(typeof key).toBe('number');
    expect(typeof other).toBe('number');
    const ret = JSON.stringify([`run:${run.id}`, key]);
    const source = `distro:${run.distroInstanceId}`;
    store.getState().updateProject(projectId, { dcReturns: { [ret]: null }, runs: [{
      ...run, injectionLengthsMeters: { [key]: 8, [other]: 2 }, injectionGaugesAwg: { [key]: 12, [other]: 18 },
      injectionOutputs: { [key]: { source, output: 3 } },
    }] });
    store.getState().updateRun(projectId, run.id, { manualInjectionPositionsMeters: undefined });
    expect(current().runs[0].injectionGaugesAwg).toEqual({ [other]: 18 });
    expect(current().runs[0].injectionLengthsMeters).toEqual({ [other]: 2 });
    expect(current().runs[0].injectionOutputs).toBeUndefined();
    expect(current().dcReturns?.[ret]).toBeUndefined();
  });

  it('keeps manual taps from legacy projects on an independent input edit', () => {
    const { store, projectId, current } = setup();
    const [first] = current().runs;
    const legacy = {
      ...first, feedWireGaugeAwg: 16, injectionGaugesAwg: undefined,
      injectionModeOverride: 'manual' as const, manualInjectionPositionsMeters: [1, 2],
    };
    store.getState().updateProject(projectId, { runs: [legacy, ...current().runs.slice(1)] });
    store.getState().updateRun(projectId, first.id, { feedWireGaugeAwg: 12 });
    expect(current().runs[0]).toMatchObject({ feedWireGaugeAwg: 12, injectionGaugesAwg: { 'manual:1': 16, 'manual:2': 16 } });
    store.getState().bulkUpdateRuns(projectId, [first.id], { feedWireGaugeAwg: undefined });
    expect(current().runs[0].injectionGaugesAwg).toEqual({ 'manual:1': 16, 'manual:2': 16 });
  });
});
