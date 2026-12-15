import type { Libraries, Project, Run } from '../../types/models';

const inputClass = 'w-full rounded border border-slate-300 bg-white px-1.5 py-1 text-xs text-slate-900 outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';

export interface ControllerPowerPickerProps {
  id: string;
  project: Project;
  libraries: Libraries;
  run: Pick<Run, 'powerControllerId' | 'controllerPowerOutput' | 'powerFromRunId'>;
  onChange: (updates: Partial<Run>) => void;
}

interface ControllerPowerOption {
  controllerId: string;
  output: number;
  label: string;
}

/** Lists physical fused controller power outputs. Expanded DATA mode deliberately adds none. */
export function controllerPowerOptions(project: Project, libraries: Libraries): ControllerPowerOption[] {
  const options: ControllerPowerOption[] = [];
  for (const controller of project.controllers) {
    const product = libraries.controllers.find((candidate) => candidate.id === controller.controllerLibraryId);
    const count = product?.pixelPower?.outputs ?? 0;
    for (let output = 1; output <= count; output += 1) {
      options.push({ controllerId: controller.id, output, label: `${controller.label} — PWR ${output}` });
    }
  }
  return options;
}

/** Shared explicit controller power-output picker; no automatic data-to-power wiring is implied. */
export function ControllerPowerPicker({ id, project, libraries, run, onChange }: ControllerPowerPickerProps) {
  const options = controllerPowerOptions(project, libraries);
  if (options.length === 0 && !run.powerControllerId) return null;
  const value = run.powerControllerId ? `${run.powerControllerId}:${run.controllerPowerOutput ?? 1}` : '';
  const known = options.some((option) => `${option.controllerId}:${option.output}` === value);
  return (
    <select
      id={id}
      aria-label="Controller power output"
      className={inputClass}
      value={value}
      disabled={Boolean(run.powerFromRunId)}
      onChange={(event) => {
        const selected = event.target.value;
        if (!selected) {
          onChange({ powerControllerId: undefined, controllerPowerOutput: undefined });
          return;
        }
        const matched = options.find((option) => `${option.controllerId}:${option.output}` === selected);
        if (matched) {
          onChange({
            powerControllerId: matched.controllerId,
            controllerPowerOutput: matched.output,
            powerReceiverId: undefined,
            receiverPowerOutput: undefined,
            psuInstanceId: undefined,
            psuOutput: undefined,
            distroInstanceId: undefined,
            distroOutput: undefined,
            powerDisconnected: undefined,
            powerFromRunId: undefined,
          });
          return;
        }
        const separator = selected.lastIndexOf(':');
        onChange({ powerControllerId: selected.slice(0, separator), controllerPowerOutput: Number(selected.slice(separator + 1)) });
      }}
    >
      <option value="">None</option>
      {value && !known && <option value={value}>Missing controller power output</option>}
      {options.map((option) => (
        <option key={`${option.controllerId}:${option.output}`} value={`${option.controllerId}:${option.output}`}>{option.label}</option>
      ))}
    </select>
  );
}
