export function OnOffButtons({ enabled, onChange }: { enabled: boolean | undefined; onChange: (value: boolean) => void }) {
  return [true, false].map(value => (
    <button key={String(value)} type="button" aria-pressed={enabled === value}
      className={`rounded border px-2.5 py-1 text-xs font-medium ${enabled === value
        ? 'border-sky-500 bg-sky-50 text-sky-700 dark:border-sky-600 dark:bg-sky-950/50 dark:text-sky-300'
        : 'border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'}`}
      onClick={() => onChange(value)}
    >{value ? 'On' : 'Off'}</button>
  ));
}
