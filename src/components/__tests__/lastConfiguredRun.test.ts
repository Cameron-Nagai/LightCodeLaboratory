import { describe, expect, it } from 'vitest';
import { memoryRepository } from '../../data/repository';
import { calculateProjectPlan } from '../../engine';
import { runConfiguration } from '../../engine/runConfiguration';
import { createAppStore } from '../../store/useAppStore';
import { projectSchema } from '../../types/schemas';
import { addDiagramHardware } from '../diagram/addHardware';
import type { DiagramProps, DropSources } from '../diagram/editorGraph';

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
      'ledProductId', 'ledTypeOverride', 'voltageOverride', 'pixelsPerMeterOverride', 'ledsPerPixelOverride',
      'inputMode', 'lengthMeters', 'pixelCount', 'brightnessCapPercent', 'wattageMode', 'wattagePresetId',
      'customWattsPerPixel', 'customWattsPerLed', 'feedPosition', 'feedWireLengthMeters', 'dataWireLengthMeters', 'feedWireGaugeAwg',
      'manualInjectionPositionsMeters', 'injectionModeOverride', 'customInjectionIntervalPixels',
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
});
