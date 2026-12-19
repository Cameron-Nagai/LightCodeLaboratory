import type { PowerPlan } from '../../engine';
import { defaultAutoDistro } from '../../engine/autoDistro';
import { DEFAULT_AUTO_STEP_DOWN, DEFAULT_STEP_DOWN_DROP_PERCENT } from '../../engine/stepDown';
import { useWorkspaceStore } from '../../store/useAppStore';
import type { Libraries, Project } from '../../types/models';
import { AutoAssignDistroButton } from './AutoAssignDistroButton';
import { DistroModelSelect } from './DistroModelSelect';

const inputClass = 'mt-1 block w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';

function OnOffButtons({ enabled, onChange }: { enabled: boolean | undefined; onChange: (value: boolean) => void }) {
  return [true, false].map(value => (
    <button key={String(value)} type="button" aria-pressed={enabled === value}
      className={`rounded border px-2.5 py-1 text-xs font-medium ${enabled === value
        ? 'border-sky-500 bg-sky-50 text-sky-700 dark:border-sky-600 dark:bg-sky-950/50 dark:text-sky-300'
        : 'border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'}`}
      onClick={() => onChange(value)}
    >{value ? 'On' : 'Off'}</button>
  ));
}

/** Automatic distro On/Off plus the project-wide preferred board model, mirroring Automatic PSUs. */
export function AutoDistroSettings({ project, powerPlan, libraries }: { project: Project; powerPlan: PowerPlan; libraries: Libraries }) {
  const store = useWorkspaceStore();
  const update = (patch: Partial<Project['assumptions']>) => {
    const current = store.getState().projects.find((candidate) => candidate.id === project.id);
    if (!current) return;
    store.getState().updateProject(project.id, {
      assumptions: { ...current.assumptions, ...patch },
    });
  };
  const setting = project.assumptions.autoDistroEnabled;
  const { distroInputMaxVoltageDropPercent: inputLimit, voltageDropLimitPercent, voltageDropLimit5V } = project.assumptions;
  const legacy = defaultAutoDistro(project);
  const autoPsuOff = project.assumptions.autoPsuEnabled === false;
  const preferred = project.assumptions.preferredDistroId
    ? libraries.distros.find((product) => product.id === project.assumptions.preferredDistroId)
    : undefined;
  const missingPreferred = Boolean(project.assumptions.preferredDistroId && !preferred);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Automatic distros">
        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">Automatic Distros</span>
        <OnOffButtons enabled={setting ?? (legacy ? undefined : false)} onChange={autoDistroEnabled => update({ autoDistroEnabled })} />
      </div>
      {legacy && <p className="rounded bg-amber-50 px-2 py-1.5 text-xs font-medium text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">Legacy default: new runs may use {legacy.label}. Choose On to plan distros by model, or Off to stop using the legacy default. Existing wiring is kept.</p>}
      {setting === true && <>
        <p className="text-xs text-slate-500 dark:text-slate-400">Fits automatically powered runs and injection feeds onto distros in Project Setup order within each compatible power group. Extra boards share the same PSU until its load limit is reached. Existing manual feeds stay as wired.</p>
        {autoPsuOff && <p className="rounded bg-amber-50 px-2 py-1.5 text-xs font-medium text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">Automatic distros need Automatic PSUs. Your distro settings are saved.</p>}
        <label className="block max-w-md text-xs font-medium text-slate-500 dark:text-slate-400">Preferred distro
          <DistroModelSelect
            label="Preferred distro"
            className={inputClass}
            products={libraries.distros}
            value={project.assumptions.preferredDistroId ?? ''}
            automaticLabel="Automatic (by voltage)"
            missingLabel="Missing product — choose replacement"
            formatProduct={(product) => `${product.name} - ${product.outputCount} outputs, ${product.supportedVoltages.join('/')} V`}
            onChange={(productId) => update({ preferredDistroId: productId || undefined })}
          />
        </label>
        {missingPreferred && <p className="rounded bg-amber-50 px-2 py-1.5 text-xs font-medium text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">The preferred distro is missing. A compatible library board is used if available.</p>}
        <p className="text-[11px] text-slate-500 dark:text-slate-400">Other voltages use a compatible board if available.</p>
        {powerPlan.autoDistroFallbacks.length > 0 && <p className="rounded bg-amber-50 px-2 py-1.5 text-xs font-medium text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">Some runs stay directly on the PSU because no compatible board fits. See validation for details.</p>}
      </>}
      <div className="flex max-w-2xl flex-wrap items-end gap-2 text-xs">
        <label className="min-w-0 flex-[1_1_14rem] font-medium text-slate-600 dark:text-slate-300">PSU to distro max voltage drop (%)
          <input key={`${project.id}:distro-drop:${inputLimit}`} className={inputClass} type="number" min="0.01" max="99.99" step="any"
            placeholder="Use project limits" defaultValue={inputLimit ?? ''}
            onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
            onBlur={({ currentTarget }) => {
              if (!currentTarget.validity.valid) {
                currentTarget.value = String(inputLimit ?? '');
                return;
              }
              const next = currentTarget.value === '' ? undefined : currentTarget.valueAsNumber;
              if (next !== inputLimit) update({ distroInputMaxVoltageDropPercent: next });
            }} />
        </label>
        <p className="flex-[1_1_16rem] text-slate-500 dark:text-slate-400">Applies to all PSU-to-distro cables, including manual boards. Leave blank to use the project limits ({voltageDropLimitPercent}% or {voltageDropLimit5V} V for 5 V systems).</p>
      </div>
      {project.distros.length > 0 && <AutoAssignDistroButton project={project} powerPlan={powerPlan} libraries={libraries} />}
    </div>
  );
}

export function AutoStepDownSection({ project, powerPlan }: { project: Project; powerPlan: PowerPlan }) {
  const store = useWorkspaceStore();
  const step = project.assumptions.autoStepDown ?? DEFAULT_AUTO_STEP_DOWN;
  const dropLimit = step.maxVoltageDropPercent ?? DEFAULT_STEP_DOWN_DROP_PERCENT;
  const inputLimit = step.inputMaxVoltageDropPercent ?? DEFAULT_STEP_DOWN_DROP_PERCENT;
  const autoPsuOff = project.assumptions.autoPsuEnabled === false;
  const stages = powerPlan.stepDownPlans.filter(stage => stage.automatic);
  const setStep = (patch: Partial<typeof step>) => {
    const current = store.getState().projects.find(candidate => candidate.id === project.id);
    if (!current) return;
    const assumptions = current.assumptions;
    store.getState().updateProject(project.id, {
      assumptions: { ...assumptions, autoStepDown: { ...(assumptions.autoStepDown ?? DEFAULT_AUTO_STEP_DOWN), ...patch } },
    });
  };
  return (
    <section aria-label="Automatic Step Downs" className="min-w-0 space-y-3 rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-semibold">Automatic Step Downs</h2>
        <OnOffButtons enabled={step.enabled} onChange={enabled => setStep({ enabled })} />
      </div>
      <div className="space-y-2 text-xs">
          {!step.enabled && <p className="text-slate-500 dark:text-slate-400">Plan step-down converters and matching PSUs for DC controllers and receiver boards.</p>}
          {(step.enabled || !!project.stepDowns?.length) && <div className="grid max-w-2xl grid-cols-2 items-end gap-2">
            <label>PSU to step-down max voltage drop (%)
              <input key={`${project.id}:input-drop:${inputLimit}`} className={inputClass} type="number" min="0.01" max="99.99" step="any"
                defaultValue={inputLimit} onBlur={({ currentTarget }) => {
                  if (currentTarget.validity.valid && currentTarget.valueAsNumber > 0) setStep({ inputMaxVoltageDropPercent: currentTarget.valueAsNumber });
                  else currentTarget.value = String(inputLimit);
                }} />
            </label>
            <p className="text-slate-500 dark:text-slate-400">Auto AWG uses the PSU voltage and converter input current, including conversion losses. Enter the one-way length on the cable.</p>
          </div>}
          {step.enabled && <>
            {autoPsuOff && <p className="rounded bg-amber-50 p-2 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">Turn on Automatic PSUs to plan step downs. Your settings are saved.</p>}
            <p className="text-slate-500 dark:text-slate-400">Each converter gets a matching PSU. Manual feeds and senders keep their own power. Only pixels powered through a controller or receiver count toward its load. Allow extra capacity for board logic.</p>
            <div className="grid max-w-2xl grid-cols-2 gap-2">
              <label>PSU / input voltage
                <select className={inputClass} value={step.inputVoltage} onChange={event => {
                  const inputVoltage = Number(event.target.value) as 12 | 24 | 48;
                  setStep({ inputVoltage, outputVoltage: inputVoltage === 12 ? 5 : step.outputVoltage < inputVoltage ? step.outputVoltage : 12 });
                }}>
                  <option value={12}>12 V</option><option value={24}>24 V</option><option value={48}>48 V</option>
                </select>
              </label>
              <label>Step-down output
                <select className={inputClass} value={step.outputVoltage} onChange={event => setStep({ outputVoltage: Number(event.target.value) as 5 | 12 | 24 })}>
                  <option value={5}>5 V</option>{step.inputVoltage > 12 && <option value={12}>12 V</option>}
                  {step.inputVoltage === 48 && <option value={24}>24 V</option>}
                </select>
              </label>
              {(['ratedOutputWatts', 'efficiencyPercent'] as const).map(field => (
                <label key={field}>{field === 'ratedOutputWatts' ? 'Continuous output (W)' : 'Efficiency (%)'}
                  <input key={`${project.id}:${step[field]}`} className={inputClass} type="number" min="0.01" step="any" max={field === 'efficiencyPercent' ? 100 : undefined}
                    defaultValue={step[field]} onBlur={({ currentTarget }) => {
                      if (currentTarget.validity.valid && currentTarget.valueAsNumber > 0) setStep({ [field]: currentTarget.valueAsNumber });
                      else currentTarget.value = String(step[field]);
                    }} />
                </label>
              ))}
              <label>Step-down max voltage drop (%)
                <input key={`${project.id}:drop:${dropLimit}`} className={inputClass} type="number" min="0.01" max="99.99" step="any"
                  defaultValue={dropLimit} onBlur={({ currentTarget }) => {
                    if (currentTarget.validity.valid && currentTarget.valueAsNumber > 0) setStep({ maxVoltageDropPercent: currentTarget.valueAsNumber });
                    else currentTarget.value = String(dropLimit);
                  }} />
              </label>
              <p className="self-end text-slate-500 dark:text-slate-400">Auto AWG allows up to {(step.outputVoltage * dropLimit / 100).toFixed(3)} V drop from converter to receiver, including the return. Enter the one-way length on the cable.</p>
            </div>
            <label className="flex flex-wrap items-center gap-2">Share a step down across controllers and receivers?
              <select className={`${inputClass} !mt-0 !w-auto`} value={step.shareControllers ? 'yes' : 'no'} onChange={event => setStep({ shareControllers: event.target.value === 'yes' })}>
                <option value="no">No</option><option value="yes">Yes, within load limits</option>
              </select>
            </label>
            {!autoPsuOff && <div className="space-y-1" aria-live="polite">
              {stages.map(stage => {
                const psu = powerPlan.psuInstancePlans.find(p => p.psu.id === stage.stepDown.psuInstanceId);
                const labels = stage.deviceLabels;
                return <p key={stage.stepDown.id} className={`rounded bg-slate-50 p-2 dark:bg-slate-800 ${!psu || psu.overloaded || stage.overloaded ? 'text-amber-700 dark:text-amber-300' : ''}`}>
                  {psu?.product?.modelNumber ?? `No matching ${step.inputVoltage} V PSU`} &rarr; {step.inputVoltage} V to {step.outputVoltage} V ({stage.outputWatts.toFixed(1)} W) &rarr; {labels.join(', ')}
                  {stage.runIds.length > 0 && <span className="block">Fuse separately at the converter output: {stage.runIds.map(id => project.runs.find(run => run.id === id)?.name).join(', ')}. These feeds bypass the receiver power connectors.</span>}
                  {(psu?.overloaded || stage.overloaded) && ' · Over capacity'}
                </p>;
              })}
              {!stages.length && <p>No compatible controllers or receivers on automatic power.</p>}
              {!!powerPlan.skippedStepDownControllerIds?.length && <p className="text-amber-700 dark:text-amber-300">Some controllers need a different voltage and kept normal power allocation. See validation.</p>}
            </div>}
          </>}
      </div>
    </section>
  );
}
