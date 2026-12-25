import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { ChevronDown, FileDown, FileText, ImageDown, PenTool } from 'lucide-react';
import type { DiagramFormat, ExportQuality } from '../../export/diagramExport';
import { downloadTextFile } from '../../export/csvExport';
import { ExportQualityDialog } from '../ExportQualityDialog';
import { HeaderMenu } from '../layout/HeaderMenu';
import { WiringDiagramSvg } from './WiringDiagramSvg';
import type { DiagramProps } from './editorGraph';

export interface DiagramActions {
  preview: boolean;
  busy: boolean;
  request: (format: DiagramFormat | 'SVG') => void;
}

export const DiagramExportContext = createContext<((actions?: DiagramActions) => void) | undefined>(undefined);

export function DiagramExportItems({ actions }: { actions: DiagramActions }) {
  const view = actions.preview ? 'Schematic' : 'Editor layout';
  return <div role="group" aria-label="Wiring diagram">
    <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">Wiring diagram</div>
    <button type="button" onClick={() => actions.request('PDF')}><FileText size={15} />{view} (.pdf)</button>
    <button type="button" onClick={() => actions.request('PNG')}><ImageDown size={15} />{view} (.png)</button>
    <button type="button" onClick={() => actions.request('SVG')}><PenTool size={15} />Schematic (.svg)</button>
  </div>;
}

interface Props {
  diagram: DiagramProps;
  canvas: RefObject<HTMLDivElement>;
  schematic: RefObject<SVGSVGElement>;
  preview: boolean;
  expanded: boolean;
  onExporting: (exporting: boolean) => void;
}

export function DiagramDownloads({ diagram, canvas, schematic, preview, expanded, onExporting }: Props) {
  const register = useContext(DiagramExportContext);
  const projectName = diagram.project.name;
  const svg = useRef<SVGSVGElement>(null);
  const [renderSvg, setRenderSvg] = useState(false);
  const [busy, setBusy] = useState<DiagramFormat>();
  const [pendingFormat, setPendingFormat] = useState<DiagramFormat>();
  const [error, setError] = useState('');

  const request = useCallback((format: DiagramFormat | 'SVG') => {
    setError('');
    if (format !== 'SVG') {
      setPendingFormat(format);
      return;
    }
    try {
      // Generate the vector drawing on demand without unmounting the editor.
      if (!preview) flushSync(() => setRenderSvg(true));
      const source = preview ? schematic.current : svg.current;
      if (!source) throw new Error('Schematic unavailable.');
      downloadTextFile(`${projectName.replace(/[^a-z0-9]+/gi, '-') || 'wiring'}-diagram.svg`,
        new XMLSerializer().serializeToString(source), 'image/svg+xml');
    } catch (cause) {
      console.error(cause);
      setError('Could not export SVG. Please retry once the diagram has loaded.');
    } finally {
      setRenderSvg(false);
    }
  }, [preview, projectName, schematic]);

  useLayoutEffect(() => {
    register?.({ preview, busy: !!busy, request });
    return () => register?.(undefined);
  }, [register, preview, busy, request]);

  async function download(format: DiagramFormat, selectedQuality: ExportQuality) {
    setPendingFormat(undefined);
    setBusy(format);
    setError('');
    try {
      const { downloadDiagram } = await import('../../export/diagramExport');
      // Commit full routing and its layout effects before measuring the live viewport.
      if (!preview) flushSync(() => onExporting(true));
      const source = preview ? schematic.current : canvas.current?.querySelector<HTMLElement>('.react-flow__viewport');
      if (!source) throw new Error('Diagram unavailable.');
      await downloadDiagram(source, projectName, format, selectedQuality);
    } catch (cause) {
      console.error(cause);
      setError(`Could not export ${format}. Please retry once the diagram has loaded.`);
    } finally {
      onExporting(false);
      setBusy(undefined);
    }
  }

  return <>
    {expanded && <div className="diagram-export">
      <HeaderMenu label="Export" className="header-export" disabled={!!busy}
        trigger={<><FileDown size={15} />{busy ? 'Exporting…' : 'Export'}<ChevronDown size={13} /></>}>
        <DiagramExportItems actions={{ preview, busy: !!busy, request }} />
      </HeaderMenu>
    </div>}
    {renderSvg && <div hidden><WiringDiagramSvg {...diagram} svgRef={svg} /></div>}
    {error && <span role="alert" className="text-xs text-red-500">{error}</span>}
    {pendingFormat && (
      <ExportQualityDialog
        format={pendingFormat}
        note={preview && pendingFormat === 'PDF' ? 'Schematic PDFs are exported as vector graphics and stay sharp at any zoom.' : undefined}
        onCancel={() => setPendingFormat(undefined)}
        onConfirm={selectedQuality => void download(pendingFormat, selectedQuality)}
      />
    )}
  </>;
}
