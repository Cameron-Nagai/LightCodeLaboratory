import { receiverPowerSpec } from '../../engine/receiverPower';
import type { Project, Run } from '../../types/models';

const inputClass = 'w-full rounded border border-slate-300 bg-white px-1.5 py-1 text-xs text-slate-900 outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';

export interface ReceiverPowerPickerProps {
  id: string;
  project: Project;
  run: Pick<Run, 'powerReceiverId' | 'receiverPowerOutput' | 'powerFromRunId'>;
  onChange: (updates: Partial<Run>) => void;
}

interface ReceiverOption {
  receiverId: string;
  output: number;
  label: string;
  powered: boolean;
}

/** Lists every physical receiver power output (P1…Pn) in the project as assignable feeds. */
export function receiverPowerOptions(project: Project): ReceiverOption[] {
  const options: ReceiverOption[] = [];
  for (const controller of project.controllers) {
    for (const receiver of controller.receivers ?? []) {
      const spec = receiverPowerSpec(receiver.receiverProductId);
      if (!spec) continue;
      const powered = Boolean(receiver.powerPsuInstanceId || receiver.powerDistroInstanceId);
      for (let output = 1; output <= spec.outputs; output += 1) {
        options.push({
          receiverId: receiver.id,
          output,
          label: `${controller.label} · ${receiver.label} — P${output}${powered ? '' : ' (unpowered)'}`,
          powered,
        });
      }
    }
  }
  return options;
}

/** Shared receiver power-output picker for run editors: feeds this run from a board's physical connector. */
export function ReceiverPowerPicker({ id, project, run, onChange }: ReceiverPowerPickerProps) {
  const options = receiverPowerOptions(project);
  if (options.length === 0 && !run.powerReceiverId) return null;
  const value = run.powerReceiverId ? `${run.powerReceiverId}:${run.receiverPowerOutput ?? 1}` : '';
  const known = options.some((option) => `${option.receiverId}:${option.output}` === value);
  return (
    <select
      id={id}
      aria-label="Receiver power output"
      className={inputClass}
      value={value}
      disabled={Boolean(run.powerFromRunId)}
      onChange={(event) => {
        const selected = event.target.value;
        if (!selected) {
          onChange({ powerReceiverId: undefined, receiverPowerOutput: undefined });
          return;
        }
        // Receiver ids may contain ':' — resolve against known option values first.
        const matched = options.find((option) => `${option.receiverId}:${option.output}` === selected);
        if (matched) {
          // Selecting a receiver feed is exclusive with every other power source.
          onChange({
            powerReceiverId: matched.receiverId,
            receiverPowerOutput: matched.output,
            psuInstanceId: undefined,
            psuOutput: undefined,
            distroInstanceId: undefined,
            distroOutput: undefined,
            powerDisconnected: undefined,
            powerFromRunId: undefined,
            powerControllerId: undefined,
            controllerPowerOutput: undefined,
          });
          return;
        }
        const separator = selected.lastIndexOf(':');
        onChange({ powerReceiverId: selected.slice(0, separator), receiverPowerOutput: Number(selected.slice(separator + 1)) });
      }}
    >
      <option value="">None</option>
      {value && !known && <option value={value}>Missing receiver output</option>}
      {options.map((option) => (
        <option key={`${option.receiverId}:${option.output}`} value={`${option.receiverId}:${option.output}`}>{option.label}</option>
      ))}
    </select>
  );
}
