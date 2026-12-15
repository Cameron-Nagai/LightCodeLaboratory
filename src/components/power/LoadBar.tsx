export function LoadBar({ percent, limitPercent, label }: { percent: number; limitPercent: number; label: string }) {
  const overLimit = percent > limitPercent;
  return (
    <div>
      <div className="h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"><div className={`h-full ${overLimit ? 'bg-red-500' : 'bg-emerald-500'}`} style={{ width: `${Math.min(100, percent)}%` }} /></div>
      <div className={`mt-1 text-xs tabular-nums ${overLimit ? 'font-semibold text-red-500' : 'text-slate-500'}`}>{label} {percent.toFixed(1)}%{overLimit ? ` — over ${limitPercent.toFixed(0)}% limit` : ''}</div>
    </div>
  );
}
