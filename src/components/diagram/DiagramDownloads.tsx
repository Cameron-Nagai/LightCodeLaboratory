import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import type { Rect } from '@xyflow/react';
import { ChevronDown, FileDown, FileText, ImageDown, PenTool, Share2 } from 'lucide-react';
import { diagramSnapshot, downloadDiagram, type DiagramFormat, type ExportQuality } from '../../export/diagramExport';
import { downloadTextFile } from '../../export/csvExport';
import { ShareDialog, type SharePreview } from '../../sharing/ShareDialog';
import { useAppStore } from '../../store/useAppStore';
import { ExportQualityDialog } from '../ExportQualityDialog';
import { hint } from '../common/ToolbarHint';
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
  getPages?: () => Rect[];
}

export function DiagramDownloads({ diagram, canvas, schematic, preview, expanded, onExporting, getPages }: Props) {
  const register = useContext(DiagramExportContext);
  const recordUsage = useAppStore(state => state.recordUsage);
  const projectName = diagram.project.name;
  const svg = useRef<SVGSVGElement>(null);
  const [renderSvg, setRenderSvg] = useState<'export' | 'share'>();
  const [share, setShare] = useState<SharePreview>();
  const [busy, setBusy] = useState<DiagramFormat | 'snapshot'>();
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
      if (!preview) flushSync(() => setRenderSvg('export'));
      const source = preview ? schematic.current : svg.current;
      if (!source) throw new Error('Schematic unavailable.');
      downloadTextFile(`${projectName.replace(/[^a-z0-9]+/gi, '-') || 'wiring'}-diagram.svg`,
        new XMLSerializer().serializeToString(source), 'image/svg+xml');
      recordUsage('diagram_exported');
    } catch (cause) {
      console.error(cause);
      setError('Could not export SVG. Please retry once the diagram has loaded.');
    } finally {
      setRenderSvg(undefined);
    }
  }, [preview, projectName, schematic, recordUsage]);

  useLayoutEffect(() => {
    register?.({ preview, busy: !!busy, request });
    return () => register?.(undefined);
  }, [register, preview, busy, request]);

  async function prepareShare() {
    const view = preview ? 'schematic' : 'editor';
    setBusy('snapshot');
    setShare({ view });
    recordUsage('share_opened');
    try {
      // Never capture the live schematic: it includes the project name and controller IPs.
      flushSync(() => preview ? setRenderSvg('share') : onExporting(true));
      const source = preview ? svg.current : canvas.current?.querySelector<HTMLElement>('.react-flow__viewport');
      if (!source) throw new Error('Diagram unavailable.');
      const file = await diagramSnapshot(source);
      setShare(current => current && { view, file });
    } catch {
      setShare(current => current && { view, failed: true });
    } finally {
      setRenderSvg(undefined);
      onExporting(false);
      setBusy(undefined);
    }
  }

  async function download(format: DiagramFormat, selectedQuality: ExportQuality) {
    setPendingFormat(undefined);
    setBusy(format);
    setError('');
    try {
      // Commit full routing and its layout effects before measuring the live viewport.
      if (!preview) flushSync(() => onExporting(true));
      const source = preview ? schematic.current : canvas.current?.querySelector<HTMLElement>('.react-flow__viewport');
      if (!source) throw new Error('Diagram unavailable.');
      const pages = format === 'PDF' ? getPages?.() : undefined;
      if (pages && !pages.length) {
        setError('Add a module before exporting pages.');
        return;
      }
      await downloadDiagram(source, projectName, format, selectedQuality, pages);
      recordUsage('diagram_exported');
    } catch (cause) {
      console.error(cause);
      setError(`Could not export ${format}. Please retry once the diagram has loaded.`);
    } finally {
      onExporting(false);
      setBusy(undefined);
    }
  }

  return <>
    <button type="button" className="diagram-share" aria-label="Share wiring diagram" aria-haspopup="dialog" disabled={!!busy || !!share}
      {...hint('Share wiring diagram', 'Preview the current view as a read-only image or share a link.')}
      onClick={() => void prepareShare()}>
      <Share2 size={15} /><span>Share</span>
    </button>
    {share && <ShareDialog preview={share} projectId={diagram.project.id} close={() => setShare(undefined)} />}
    {expanded && <div className="diagram-export">
      <HeaderMenu label="Export" className="header-export" disabled={!!busy}
        trigger={<><FileDown size={15} /><span>{busy ? 'Exporting…' : 'Export'}</span><ChevronDown size={13} /></>}>
        <DiagramExportItems actions={{ preview, busy: !!busy, request }} />
      </HeaderMenu>
    </div>}
    {renderSvg && <div hidden><WiringDiagramSvg {...diagram} svgRef={svg} forSharing={renderSvg === 'share'} /></div>}
    {error && <span role="alert" className="text-xs text-red-500">{error}</span>}
    {pendingFormat && (
      <ExportQualityDialog
        format={pendingFormat}
        note={pendingFormat !== 'PDF' ? undefined
          : preview ? 'Schematic PDFs are exported as vector graphics and stay sharp at any zoom.'
          : getPages ? 'Uses your page guides. Only sheets containing modules are included.' : undefined}
        onCancel={() => setPendingFormat(undefined)}
        onConfirm={selectedQuality => void download(pendingFormat, selectedQuality)}
      />
    )}
  </>;
}
