import { useState } from 'react';
import { FileText, ImageDown, LoaderCircle } from 'lucide-react';
import type { DiagramFormat, ExportQuality } from '../../export/diagramExport';
import { ExportQualityDialog } from '../ExportQualityDialog';

interface Props {
  projectName: string;
  getSource: () => HTMLElement | SVGSVGElement | null | undefined;
}

export function DiagramDownloads({ projectName, getSource }: Props) {
  const [busy, setBusy] = useState<DiagramFormat>();
  const [pendingFormat, setPendingFormat] = useState<DiagramFormat>();
  const [error, setError] = useState('');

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
    {pendingFormat && (
      <ExportQualityDialog
        format={pendingFormat}
        note={isVectorSchematicPdf ? 'Schematic PDFs are exported as vector graphics and stay sharp at any zoom.' : undefined}
        onCancel={() => setPendingFormat(undefined)}
        onConfirm={selectedQuality => void download(pendingFormat, selectedQuality)}
      />
    )}
  </div>;
}
