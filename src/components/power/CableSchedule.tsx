import { useMemo, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, Search } from 'lucide-react';
import { CableGauge, CableLength } from '../diagram/CableFields';
import { formatWireGauge } from '../../engine/units';
import type { DiagramProps } from '../diagram/editorGraph';
import { buildCableSchedule, cableTypes, type CableType } from './buildCableSchedule';
import './cableSchedule.css';

const field = 'min-w-0 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';
const muted = 'text-xs text-slate-500 dark:text-slate-400';
function voltageBadge(percent?: number, limit?: number) {
  if (percent === undefined || limit === undefined) return undefined;
  return `inline-block rounded px-1.5 py-0.5 text-xs font-semibold ${percent > limit + 1e-8
    ? 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200'
    : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200'}`;
}

const tones: Record<CableType, string> = {
  'Art-Net': 'text-sky-700 dark:text-sky-400',
  Ethernet: 'text-sky-700 dark:text-sky-400',
  DMX: 'text-pink-700 dark:text-pink-400',
  PWM: 'text-amber-700 dark:text-amber-400',
  Power: 'text-red-600 dark:text-red-400',
  Injection: 'text-violet-600 dark:text-violet-400',
  AC: 'text-slate-600 dark:text-slate-300',
  Data: 'text-teal-700 dark:text-teal-400',
  RJ45: 'text-sky-700 dark:text-sky-400',
  Ground: 'text-blue-700 dark:text-blue-400',
};

export function CableSchedule(props: DiagramProps) {
  const { project, plan, libraries, unitSystem } = props;
  const [open, setOpen] = useState(true);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('All');
  const rows = useMemo(() => buildCableSchedule({ project, plan, libraries, unitSystem }), [project, plan, libraries, unitSystem]);
  const warnings = rows.filter(row => row.warning).length;
  const search = query.trim().toLowerCase().replace(/step[- ]down/g, 'stepdown');
  const visible = rows.filter(row => {
    if (filter === 'Warnings' ? !row.warning : filter !== 'All' && filter !== row.type) return false;
    return !search || `${row.from} ${row.to} ${row.type} ${row.detail} ${row.hardware} ${row.gauge ? formatWireGauge(row.gauge) : ''}`.toLowerCase().includes(search);
  });
  const unit = unitSystem === 'imperial' ? 'ft' : 'm';
  const lengthLabel = `Length (${unit})`;
  return <section aria-label="Cable Schedule" className="cable-schedule overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
    <header className="flex flex-wrap items-center gap-2 px-4 py-3">
      <h2 className="mr-auto font-semibold">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex items-center gap-2">
          {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
          Cable Schedule
          <span className={`${muted} font-normal`}>{visible.length === rows.length ? rows.length : `${visible.length} of ${rows.length}`}</span>
        </button>
      </h2>
      {warnings > 0 && <button type="button" aria-pressed={filter === 'Warnings'} onClick={() => {
        setOpen(true); setQuery(''); setFilter(filter === 'Warnings' ? 'All' : 'Warnings');
      }} className="flex items-center gap-1 rounded bg-amber-100 px-2 py-1 text-xs font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-300">
        <AlertTriangle size={13} />{warnings} to check
      </button>}
      {open && rows.length > 0 && <div className="flex min-w-0 flex-wrap gap-2">
        <label className="relative min-w-0 flex-1">
          <Search size={14} className="absolute left-2 top-2 text-slate-400" />
          <input aria-label="Search cables" className={`${field} w-full pl-7`} placeholder="Search connections" type="search" value={query} onChange={e => setQuery(e.target.value)} />
        </label>
        <select aria-label="Filter cables" className={field} value={filter} onChange={e => setFilter(e.target.value)}>
          <option value="All">All cables</option>
          {cableTypes.map(type => <option key={type}>{type}</option>)}
          <option value="Warnings">To check</option>
        </select>
      </div>}
    </header>
    {open && (rows.length === 0 ? <p className={`${muted} px-4 pb-4`}>Connect modules in the Wiring Diagram to see their cables here.</p> : <>
      <p className={`${muted} px-4 pb-3`}>Enter one-way lengths. Power rows include the return. Edits also update the Wiring Diagram.</p>
      <div className="max-h-[28rem] overflow-auto border-y border-slate-200 dark:border-slate-800">
        <table className="w-full text-left text-sm tabular-nums">
          <thead className="sticky top-0 bg-slate-50 text-xs uppercase tracking-wide text-slate-500 dark:bg-slate-950 dark:text-slate-400">
            <tr>{['Connection', 'Load', lengthLabel, 'Gauge', 'Wire drop', 'At end'].map(label => <th key={label} className="px-3 py-2">{label}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
            {visible.map(row => {
              const { edge, from, to, type, run, voltage, amps, drop, percent, warning } = row;
              const name = `${from} to ${to}, ${type} ${row.detail}`;
              const end = row.endVoltage;
              const badge = voltageBadge(percent, row.limit);
              const endBadge = voltageBadge(row.endPercent, row.endLimit);
              return <tr key={edge.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/60">
                <td className="px-3 py-2">
                  <div className="break-words font-medium [overflow-wrap:anywhere]">{from} <span className="text-slate-400">&rarr;</span> {to}</div>
                  <div className={muted}><span className={`font-semibold ${tones[type]}`}>{type}</span> &middot; {row.detail}</div>
                  {warning && <div className="mt-0.5 text-xs font-medium text-amber-700 dark:text-amber-300">{warning}</div>}
                </td>
                <td data-label="Load" className="whitespace-nowrap px-3 py-2">
                  {voltage ? `${voltage} V` : '—'}
                  {amps !== undefined && <div className={muted}>{Math.abs(amps).toFixed(2)} A{type === 'PWM' && amps > 0 ? ' on-pulse' : amps < 0 ? ' reverse' : ''}</div>}
                  {edge.data.estimate && amps !== undefined && <div className={muted}>{edge.data.estimate.fuse.recommendedAmps} A fuse</div>}
                </td>
                <td data-label={lengthLabel} className="px-3 py-2">
                  <CableLength key={unit} edge={edge} run={run} project={project} unitSystem={unitSystem}
                    ariaLabel={`${name} length (${unit})`} className={`${field} w-28`} />
                </td>
                <td data-label="Gauge" className="px-3 py-2">
                  {type === 'DMX' ? <span className={muted}>DMX cable</span> : type === 'RJ45' || type === 'Art-Net' || type === 'Ethernet' ? <span className={muted}>Cat cable</span> :
                    <CableGauge edge={edge} run={run} project={project} ariaLabel={`${name} gauge`} className={`${field} w-32`} />}
                </td>
                <td data-label="Wire drop" className="px-3 py-2">
                  {drop !== undefined && percent !== undefined ? <span className={badge}>
                    {drop.toFixed(3)} V
                    <span className={`block ${badge ? '' : muted}`}>{percent.toFixed(2)}%{row.limit !== undefined && ` / ${Number(row.limit.toFixed(2))}%`}</span>
                  </span> : <span className={muted}>{row.note ?? (!voltage || warning ? '—' : row.length === undefined ? 'Set length' : !row.gauge ? 'Set gauge' : '—')}</span>}
                </td>
                <td data-label="At end" className="whitespace-nowrap px-3 py-2">{end === undefined ? '—' : end >= 0
                  ? <span className={endBadge}>{end.toFixed(2)} V</span>
                  : <span className="text-xs text-amber-700 dark:text-amber-300">Out of range</span>}</td>
              </tr>;
            })}
          </tbody>
        </table>
        {!visible.length && <p className={`${muted} p-4`}>No matching cables. <button type="button" className="text-sky-600 underline dark:text-sky-400" onClick={() => { setFilter('All'); setQuery(''); }}>Clear filters</button></p>}
      </div>
      <p className={`${muted} px-4 py-3`}>Wire drop is local to each cable. LED terminal voltages include losses along the strip chain, starting at its nominal supply. Reverse current flows toward the preceding strip. Other cables exclude upstream losses. AC estimates are resistive only. Board logic draw is not included.</p>
    </>)}
  </section>;
}
