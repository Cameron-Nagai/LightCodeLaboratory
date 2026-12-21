import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { FileText, ImageDown, LoaderCircle, X } from 'lucide-react';
import { EXPORT_QUALITY_OPTIONS, type DiagramFormat, type ExportQuality } from '../../export/diagramExport';

interface Props {
  projectName: string;
  getSource: () => HTMLElement | SVGSVGElement | null | undefined;
}

export function DiagramDownloads({ projectName, getSource }: Props) {
  const [busy, setBusy] = useState<DiagramFormat>();
  const [pendingFormat, setPendingFormat] = useState<DiagramFormat>();
  const [quality, setQuality] = useState<ExportQuality>('high');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!pendingFormat) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPendingFormat(undefined);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingFormat]);

  async function download(format: DiagramFormat, selectedQuality: ExportQuality) {
    setPendingFormat(undefined);
    setBusy(format);
    setError('');
    try {
      const { downloadDiagram } = await import('../../export/diagramExport');
      const source = getSource();
      if (!source) throw new Error('Diagram unavailable.');
      await downloadDiagram(source, projectName, format, selectedQuality);
    } catch (cause) {
      console.error(cause);
      setError(`Could not export ${format}. Please retry once the diagram has loaded.`);
    } finally {
      setBusy(undefined);
    }
  }

  const isVectorSchematicPdf = pendingFormat === 'PDF' && getSource() instanceof SVGSVGElement;

  return <div className="wiring-toolbar flex flex-wrap items-center gap-1">
    {(['PDF', 'PNG'] as const).map(format => {
      const Icon = format === 'PDF' ? FileText : ImageDown;
      return <button key={format} type="button" disabled={!!busy} title={`Download full diagram as ${format}`}
        aria-label={`Download ${format}`} onClick={() => setPendingFormat(format)}>
        {busy === format ? <LoaderCircle className="animate-spin" size={15}/> : <Icon size={15}/>} {format}
      </button>;
    })}
    {error && <span role="alert" className="text-xs text-red-500">{error}</span>}
    {pendingFormat && typeof document !== 'undefined' && createPortal(
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
        onClick={() => setPendingFormat(undefined)}
      >
        <section
          role="dialog"
          aria-modal="true"
          aria-labelledby="export-quality-title"
          className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900"
          onClick={event => event.stopPropagation()}
        >
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-700">
            <h2 id="export-quality-title" className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Export {pendingFormat} Quality
            </h2>
            <button
              type="button"
              aria-label="Close"
              onClick={() => setPendingFormat(undefined)}
              className="rounded-md p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
            >
              <X size={16} />
            </button>
          </div>
          <div className="space-y-2 p-5">
            {isVectorSchematicPdf && (
              <p className="mb-3 rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-800 dark:bg-sky-950/60 dark:text-sky-200">
                Schematic PDFs are exported as vector graphics and stay sharp at any zoom.
              </p>
            )}
            <div role="radiogroup" aria-label="Export quality" className="space-y-2">
              {EXPORT_QUALITY_OPTIONS.map(option => {
                const selected = quality === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setQuality(option.id)}
                    className={`flex w-full items-start gap-3 rounded-lg border px-3.5 py-2.5 text-left transition-colors ${
                      selected
                        ? 'border-sky-500 bg-sky-50 text-sky-950 dark:border-sky-500 dark:bg-sky-950/50 dark:text-sky-100'
                        : 'border-slate-200 text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <span className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                      selected ? 'border-sky-600 dark:border-sky-400' : 'border-slate-400 dark:border-slate-500'
                    }`}>
                      {selected && <span className="h-2 w-2 rounded-full bg-sky-600 dark:bg-sky-400" />}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold">{option.label}</span>
                      <span className="block text-xs text-slate-500 dark:text-slate-400">{option.description}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-3 dark:border-slate-700">
            <button
              type="button"
              onClick={() => setPendingFormat(undefined)}
              className="rounded-md border border-slate-300 px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void download(pendingFormat, quality)}
              className="rounded-md bg-sky-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-sky-700 dark:bg-sky-500 dark:hover:bg-sky-400"
            >
              Export {pendingFormat}
            </button>
          </div>
        </section>
      </div>,
      document.body,
    )}
  </div>;
}
