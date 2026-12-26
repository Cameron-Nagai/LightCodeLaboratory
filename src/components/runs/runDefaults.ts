import { defaultAutoDistro } from '../../engine/autoDistro';
import { usesAutomaticDistros } from '../../engine/autoPowerAllocation';
import { newStripInjection } from '../../engine/runConfiguration';
import type { Libraries, Project, Run } from '../../types/models';

export function buildNewRunInput(project: Project, libraries: Libraries, lastUsedRunId?: string): Partial<Run> {
  if (project.runs.length === 0) {
    return {
      name: 'Strip 1',
      ledProductId: libraries.leds[0]?.id ?? '',
      inputMode: 'length',
      lengthMeters: 5,
      pixelCount: 0,
      brightnessCapPercent: 100,
      wattageMode: 'product_default',
      feedPosition: 'start',
      feedWireLengthMeters: 3,
      ...newStripInjection(project.assumptions),
    };
  }

  const template = project.runs.find((run) => run.id === lastUsedRunId) ?? project.runs[project.runs.length - 1];
  const automatic = usesAutomaticDistros(project.assumptions);
  const legacy = defaultAutoDistro(project);
  const { id: _id, controllerInstanceId: _controllerInstanceId, controllerPort: _controllerPort, ...parameters } = template;
  return {
    ...parameters,
    projectId: project.id,
    name: `Strip ${project.runs.length + 1}`,
    controllerInstanceId: undefined,
    controllerPort: undefined,
    distroOutput: undefined,
    dataDisconnected: undefined,
    powerDisconnected: undefined,
    powerInputAtInjection: undefined,
    omittedInjectionPixels: undefined,
    manualInjectionPositionsMeters: undefined,
    injectionOutputs: undefined,
    ...newStripInjection(project.assumptions),
    ...(automatic || legacy ? {
      distroInstanceId: undefined,
      psuInstanceId: undefined,
      psuOutput: undefined,
      powerFromRunId: undefined,
      powerReceiverId: undefined,
      receiverPowerOutput: undefined,
      powerControllerId: undefined,
      controllerPowerOutput: undefined,
      psuGroupId: undefined,
    } : {}),
    ...(legacy ? { preferredPsuId: undefined } : {}),
  };
}
