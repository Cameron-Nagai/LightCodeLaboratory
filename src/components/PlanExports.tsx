import { useRef, useState } from 'react';
import { FileText, Image } from 'lucide-react';
import type { DiagramFormat, ExportQuality } from '../export/diagramExport';
import { useAppStore } from '../store/useAppStore';
import { ExportQualityDialog } from './ExportQualityDialog';

export function PlanExports({ title, projectName }: { title: string; projectName: string }) {
  const recordUsage = useAppStore(state => state.recordUsage);
  const toolbar = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState<DiagramFormat>();
  const [pendingFormat, setPendingFormat] = useState<DiagramFormat>();
  const [error, setError] = useState(false);

  async function download(format: DiagramFormat, quality: ExportQuality) {
    const view = toolbar.current?.parentElement;
    setPendingFormat(undefined);
    if (!view || busy) return;
    setBusy(format);
    setError(false);
    try {
      const { downloadPlan } = await import('../export/planExport');
      await downloadPlan(view, title, projectName, format, quality);
      recordUsage('plan_exported');
    } catch (cause) {
      console.error(cause);
      setError(true);
    } finally {
      setBusy(undefined);
    }
  }

  return <div ref={toolbar} data-plan-toolbar className="flex flex-wrap items-center gap-2">
    <h2 className="mr-auto font-semibold">{title}</h2>
    {error && <span role="alert" className="text-sm text-red-500">Export failed. Please try again.</span>}
    {(['PDF', 'PNG'] as const).map(format => {
      const Icon = format === 'PDF' ? FileText : Image;
      return <button key={format} type="button" aria-label={`Export ${title} as ${format}`} disabled={!!busy}
        onClick={() => setPendingFormat(format)}
        className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium hover:border-sky-500 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900">
        <Icon size={15} />{busy === format ? 'Exporting...' : format}
      </button>;
    })}
    {pendingFormat && (
      <ExportQualityDialog
        format={pendingFormat}
        onCancel={() => setPendingFormat(undefined)}
        onConfirm={quality => void download(pendingFormat, quality)}
      />
    )}
  </div>;
}
