import { LibraryModelSelect } from '../LibraryModelSelect';
import { autoPsuScope, selectedPsuSeries } from '../../engine/autoPsu';
import { useWorkspaceStore } from '../../store/useAppStore';
import type { Libraries, PowerSupplyProduct, Project, MeanWellSeries } from '../../types/models';

const inputClass = 'mt-1 block w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';

/** Scope radio + project-wide preferred PSU selection. Switching scope never erases per-run or global choices. */
export function AutoPsuPreferences({ project, libraries }: { project: Project; libraries: Libraries }) {
  const store = useWorkspaceStore();
  const scope = autoPsuScope(project);
  const update = (patch: Partial<Project['assumptions']>) => store.getState().updateProject(project.id, {
    assumptions: { ...project.assumptions, ...patch },
  });
  const globalProduct = project.assumptions.preferredPsuId
    ? libraries.powerSupplies.find((psu) => psu.id === project.assumptions.preferredPsuId)
    : undefined;
  const missingGlobal = Boolean(project.assumptions.preferredPsuId && !globalProduct);
  const step = project.assumptions.autoStepDown;
  const preferredVoltage = globalProduct?.voltage;
  const scopeButton = (value: 'global' | 'perRun' | 'series', label: string) => (
    <button
      type="button"
      aria-pressed={scope === value}
      className={`rounded border px-2.5 py-1 text-xs font-medium ${scope === value
        ? 'border-sky-500 bg-sky-50 text-sky-700 dark:border-sky-600 dark:bg-sky-950/50 dark:text-sky-300'
        : 'border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'}`}
      onClick={() => update({ autoPsuScope: value })}
    >{label}</button>
  );
  const enabled = project.assumptions.autoPsuEnabled !== false;
  const enableButton = (value: boolean, label: string) => (
    <button
      type="button"
      aria-pressed={enabled === value}
      className={`rounded border px-2.5 py-1 text-xs font-medium ${enabled === value
        ? 'border-sky-500 bg-sky-50 text-sky-700 dark:border-sky-600 dark:bg-sky-950/50 dark:text-sky-300'
        : 'border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'}`}
      onClick={() => update({ autoPsuEnabled: value })}
    >{label}</button>
  );
  return (
    <div data-testid="auto-psu-preferences">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">Automatic PSUs</span>
        {enableButton(true, 'On')}
        {enableButton(false, 'Off')}
      </div>
      {!enabled && (
        <p className="mt-2 rounded bg-amber-50 px-2 py-1.5 text-xs font-medium text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">Automatic PSUs are off. Assign a power supply or distribution board manually. Your automatic settings are saved.</p>
      )}
      {enabled && <>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Automatic PSU model</span>
        {scopeButton('global', 'Project-wide')}
        {scopeButton('perRun', 'Per LED strip')}
        {scopeButton('series', 'By series')}
      </div>
      {scope === 'series' && (
        <div className="mt-2">
          <label className="block text-xs font-medium text-slate-500 dark:text-slate-400">PSU series
            <select aria-label="PSU series" className={inputClass} value={selectedPsuSeries(project.assumptions)} onChange={(event) => update({ autoPsuSeries: event.target.value as MeanWellSeries | 'any' })}>
              <option value="any">Any series</option>
              {['LRS', 'HLG', 'ELG', 'RSP', 'SE', 'Custom'].map((series) => <option key={series} value={series}>{series}</option>)}
            </select>
          </label>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">Voltage follows the LEDs. Wattage and quantity are sized for the load at your {Math.round(project.assumptions.psuMaxLoadFactor * 100)}% limit. Exact model overrides are kept but inactive.</p>
        </div>
      )}
      {scope === 'global' && (
        <div className="mt-2">
          <label className="block text-xs font-medium text-slate-500 dark:text-slate-400">Preferred PSU
            <LibraryModelSelect kind="psu" aria-label="Preferred PSU" className={inputClass} value={project.assumptions.preferredPsuId ?? ''} onPick={picked => update({ autoPsuScope: 'global', preferredPsuId: picked || undefined })}>
              <option value="">Automatic (best fit)</option>
              {missingGlobal && <option value={project.assumptions.preferredPsuId}>Missing product — choose replacement</option>}
              {libraries.powerSupplies.map((psu) => <option key={psu.id} value={psu.id}>{psu.modelNumber} · {psu.voltage}V · {psu.wattage}W</option>)}
            </LibraryModelSelect>
          </label>
          {missingGlobal && <p className="mt-1 rounded bg-red-50 px-2 py-1 text-[11px] font-medium text-red-600 dark:bg-red-950/40 dark:text-red-300">The preferred PSU is missing from the library — automatic sizing is used until you pick a replacement.</p>}
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">Changes apply to existing and new automatic supplies at the same voltage. Other voltages use automatic best-fit sizing. Manual supplies stay unchanged.</p>
          {step?.enabled && preferredVoltage && preferredVoltage !== step.inputVoltage && (
            <div className="mt-2 rounded bg-amber-50 p-2 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
              Automatic step downs need {step.inputVoltage} V, so the {preferredVoltage} V model does not apply to them.
              {(preferredVoltage === 24 || preferredVoltage === 48) && preferredVoltage > step.outputVoltage &&
                <button type="button" className="mt-1 block font-semibold underline" onClick={() => update({
                  autoPsuScope: 'global', autoStepDown: { ...step, inputVoltage: preferredVoltage },
                })}>Switch all automatic step-down inputs to {preferredVoltage} V and apply preferred PSU</button>}
            </div>
          )}
        </div>
      )}
      </>}
    </div>
  );
}

interface PreferredPsuSelectProps {
  id?: string;
  value?: string;
  voltage?: number;
  libraries: Libraries;
  disabled?: boolean;
  onChange: (psuProductId: string | undefined) => void;
  ariaLabel?: string;
}

/** Per-run preferred PSU dropdown filtered to the run voltage; surfaces missing/incompatible current values without destroying them. */
export function PreferredPsuSelect({ id, value, voltage, libraries, disabled, onChange, ariaLabel }: PreferredPsuSelectProps) {
  const compatible = libraries.powerSupplies.filter((psu) => voltage === undefined || psu.voltage === voltage);
  const current = value ? libraries.powerSupplies.find((psu) => psu.id === value) : undefined;
  const incompatible = current && voltage !== undefined && current.voltage !== voltage;
  return (
    <LibraryModelSelect kind="psu" id={id} aria-label={ariaLabel} className={inputClass} value={value ?? ''} disabled={disabled} onPick={picked => onChange(picked || undefined)}>
      <option value="">No override</option>
      {value && !current && <option value={value}>Missing product</option>}
      {incompatible && <option value={value}>{current.modelNumber} · {current.voltage}V (wrong voltage)</option>}
      {compatible.map((psu: PowerSupplyProduct) => <option key={psu.id} value={psu.id}>{psu.modelNumber} · {psu.voltage} V · {psu.wattage} W</option>)}
    </LibraryModelSelect>
  );
}

interface RunPreferredPsuControlProps {
  id?: string;
  project: Project;
  libraries: Libraries;
  voltage?: number;
  value?: string;
  chained?: boolean;
  direct?: boolean;
  distroFed?: boolean;
  receiverFed?: boolean;
  disconnected?: boolean;
  onChange: (psuProductId: string | undefined) => void;
}

/** Scope-aware per-run preferred PSU field: editable only in per-run scope for automatically powered runs;
 * global scope shows the inherited project model without destroying stored per-run choices. */
export function RunPreferredPsuControl({ id, project, libraries, voltage, value, chained, direct, distroFed, receiverFed, disconnected, onChange }: RunPreferredPsuControlProps) {
  const excludedReason = chained ? 'chained strips inherit their root feed'
    : direct ? 'direct-fed strips use their explicit power supply'
    : receiverFed ? 'receiver-fed strips are powered by their receiver board'
    : distroFed ? 'distro-fed strips are powered by their distribution board'
    : disconnected ? 'disconnected strips are not powered'
    : undefined;
  if (excludedReason) {
    return (
      <div>
        <PreferredPsuSelect id={id} value={value} voltage={voltage} libraries={libraries} disabled onChange={onChange}/>
        <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">Override unavailable — {excludedReason}.</p>
      </div>
    );
  }
  if (project.assumptions.autoPsuEnabled === false) {
    return (
      <p id={id} className="mt-1 rounded bg-slate-50 px-2 py-1.5 text-xs text-slate-500 dark:bg-slate-950 dark:text-slate-400">
        Automatic PSUs are off — assign a power supply or distribution board manually{value ? ' (your saved override is kept)' : ''}.
      </p>
    );
  }
  if (autoPsuScope(project) === 'series') {
    const series = selectedPsuSeries(project.assumptions);
    return (
      <p id={id} className="mt-1 rounded bg-slate-50 px-2 py-1.5 text-xs text-slate-500 dark:bg-slate-950 dark:text-slate-400">
        By-series scope: automatic <strong>{series === 'any' ? 'best-fit' : series}</strong> sizing{voltage !== undefined ? ` at ${voltage} V` : ''} — wattage and quantity follow the load{value ? ' (your saved override is kept)' : ''}.
      </p>
    );
  }
  if (autoPsuScope(project) === 'global') {
    const globalProduct = project.assumptions.preferredPsuId
      ? libraries.powerSupplies.find((psu) => psu.id === project.assumptions.preferredPsuId)
      : undefined;
    // Only claim inheritance when the project-wide model actually matches this run's voltage.
    const inherited = globalProduct && voltage !== undefined && globalProduct.voltage === voltage ? globalProduct.modelNumber : 'automatic best fit';
    return (
      <p id={id} className="mt-1 rounded bg-slate-50 px-2 py-1.5 text-xs text-slate-500 dark:bg-slate-950 dark:text-slate-400">
        Project-wide scope: inherits <strong>{inherited}</strong>.
        Switch to per-strip mode in Project Setup → Power Supplies to use per-strip overrides{value ? ' (your saved override is kept)' : ''}.
      </p>
    );
  }
  return <PreferredPsuSelect id={id} value={value} voltage={voltage} libraries={libraries} onChange={onChange}/>;
}
