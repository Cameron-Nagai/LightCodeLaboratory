import { useState } from 'react';
import { FileText, ImageDown, LoaderCircle } from 'lucide-react';
import type { DiagramFormat } from '../../export/diagramExport';

interface Props {
  projectName: string;
  getSource: () => HTMLElement | SVGSVGElement | null | undefined;
}

export function DiagramDownloads({ projectName, getSource }: Props) {
  const [busy, setBusy] = useState<DiagramFormat>();
  const [error, setError] = useState('');
  async function download(format: DiagramFormat) {
    setBusy(format);
    setError('');
    try {
      const { downloadDiagram } = await import('../../export/diagramExport');
      const source = getSource();
      if (!source) throw new Error('Diagram unavailable.');
      await downloadDiagram(source, projectName, format);
    } catch (cause) {
      console.error(cause);
      setError(`Could not export ${format}. Please retry once the diagram has loaded.`);
    } finally {
      setBusy(undefined);
    }
  }
  return <div className="wiring-toolbar flex flex-wrap items-center gap-1">
    {(['PDF', 'PNG'] as const).map(format => {
      const Icon = format === 'PDF' ? FileText : ImageDown;
      return <button key={format} type="button" disabled={!!busy} title={`Download full diagram as ${format}`}
        aria-label={`Download ${format}`} onClick={() => void download(format)}>
        {busy === format ? <LoaderCircle className="animate-spin" size={15}/> : <Icon size={15}/>} {format}
      </button>;
    })}
    {error && <span role="alert" className="text-xs text-red-500">{error}</span>}
  </div>;
}
