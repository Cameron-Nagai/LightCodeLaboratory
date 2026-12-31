import { canLink, linkPatch, type LinkKey } from '../../engine/runChains';
import { SPLIT_DATA_WARNING } from '../../engine/dataPlan';
import { resolveEffectiveLedProduct } from '../../engine/load';
import type { Libraries, Project, Run } from '../../types/models';

interface RunChainFieldsProps {
  project: Project;
  run: Run;
  libraries: Libraries;
  onChange: (updates: Partial<Run>) => void;
  idPrefix: string;
  inputClass: string;
  labelClass: string;
}

export function RunChainFields({ project, run, libraries, onChange, idPrefix, inputClass, labelClass }: RunChainFieldsProps) {
  const voltageFor = (candidate: Run) => {
    const product = libraries.leds.find((led) => led.id === candidate.ledProductId);
    return product ? resolveEffectiveLedProduct(candidate, product).voltage : undefined;
  };
  const targetVoltage = voltageFor(run);
  const eligible = (key: LinkKey) => project.runs.filter((candidate) => {
    if (candidate.id === run.id) return false;
    if (!canLink(project.runs, candidate.id, run.id, key) && candidate.id !== run[key]) return false;
    return key === 'dataFromRunId' || targetVoltage === undefined || voltageFor(candidate) === targetVoltage;
  });
  const downstream = (key: LinkKey) => project.runs.filter((candidate) => candidate.id !== run.id && candidate[key] === run.id).map(candidate => candidate.name);
  const upstream = (key: LinkKey) => project.runs.find((candidate) => candidate.id === run[key]);
  const combinedOptions = project.runs.filter((candidate) => {
    if (candidate.id === run.id) return false;
    const candidateVoltage = voltageFor(candidate);
    return targetVoltage !== undefined && candidateVoltage === targetVoltage
      && canLink(project.runs, candidate.id, run.id, 'powerFromRunId')
      && canLink(project.runs, candidate.id, run.id, 'dataFromRunId');
  });

  const select = (key: LinkKey, label: string, defaultLabel: string) => {
    const options = eligible(key);
    const current = upstream(key);
    if (current && !options.some((candidate) => candidate.id === current.id)) options.unshift(current);
    return (
      <label htmlFor={`${idPrefix}-${key}`} className={labelClass}>
        <span className="mb-0.5 block truncate" title={label}>{label}</span>
        <select id={`${idPrefix}-${key}`} className={inputClass} value={run[key] ?? ''} onChange={(event) => {
          onChange(event.target.value ? linkPatch(key, event.target.value) : key === 'powerFromRunId' ? { powerFromRunId: undefined } : { dataFromRunId: undefined });
        }}>
          <option value="">{defaultLabel}</option>
          {options.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}
        </select>
      </label>
    );
  };

  const powerOut = downstream('powerFromRunId');
  const dataOut = downstream('dataFromRunId');
  const powerIn = upstream('powerFromRunId');
  const dataIn = upstream('dataFromRunId');
  const sharedSource = powerIn && dataIn && powerIn.id === dataIn.id && combinedOptions.some((candidate) => candidate.id === powerIn.id) ? powerIn.id : '';

  return (
    <>
      <label htmlFor={`${idPrefix}-both`} className={`${labelClass} sm:col-span-2`}>
        <span className="mb-0.5 block truncate" title="Power & data in from strip">Power &amp; data in from strip</span>
        <select id={`${idPrefix}-both`} className={inputClass} value={sharedSource} disabled={combinedOptions.length === 0} onChange={(event) => {
          const source = event.target.value;
          if (!combinedOptions.some((candidate) => candidate.id === source)) return;
          onChange({ ...linkPatch('powerFromRunId', source), ...linkPatch('dataFromRunId', source) });
        }}>
          <option value="" disabled>Select an upstream strip</option>
          {combinedOptions.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}
        </select>
        <span className="mt-1 block text-[10px] font-normal normal-case tracking-normal text-slate-500 dark:text-slate-400">
          Selecting a strip replaces both input sources; the individual fields can change or clear either one separately.
          {combinedOptions.length === 0 && ' Choose a strip with matching voltage that does not create a loop.'}
        </span>
      </label>
      {select('powerFromRunId', 'Power in from strip', 'Use supply settings')}
      {select('dataFromRunId', 'Data in from strip', 'Use controller settings')}
      <div className="rounded bg-white p-2 text-[11px] leading-5 dark:bg-slate-900 sm:col-span-2">
        <div><span className="font-semibold text-[#e69228]">Power out:</span> {powerOut.join(', ') || 'Not chained'}</div>
        <div><span className="font-semibold text-[#0da99d]">Data out:</span> {dataOut.join(', ') || 'Not chained'}</div>
        {dataOut.length > 1 && <div className="text-amber-700 dark:text-amber-300">{SPLIT_DATA_WARNING}</div>}
        {powerIn && <div className="text-slate-500">Power supply, distro, group, and disconnect settings are inherited from {powerIn.name}.</div>}
        {dataIn && <div className="text-slate-500">Controller and port settings come through {dataIn.name}.</div>}
      </div>
    </>
  );
}
