import { autoControllerEnabled, autoControllerPortMode } from '../../engine/autoController';
import type { AutoControllerPortMode, Project } from '../../types/models';

interface AutoControllerPortModeSelectProps {
  project: Project;
  onChange: (mode: AutoControllerPortMode) => void;
}

export function AutoControllerPortModeSelect({ project, onChange }: AutoControllerPortModeSelectProps) {
  return (
    <label className="block min-w-0 text-xs font-medium text-slate-500 dark:text-slate-400">
      Automatic output assignment
      <select
        className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
        value={autoControllerPortMode(project)}
        disabled={!autoControllerEnabled(project)}
        onChange={(event) => onChange(event.target.value as AutoControllerPortMode)}
      >
        <option value="daisyChain">Daisy chain strips when possible</option>
        <option value="onePerOutput">Assign each strip to its own output</option>
      </select>
    </label>
  );
}
