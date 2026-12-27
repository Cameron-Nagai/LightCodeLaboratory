import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import type { Rect } from '@xyflow/react';
import { ChevronDown, FileDown, FileText, ImageDown, PenTool, Share2 } from 'lucide-react';
import { diagramFile, diagramSnapshot, type DiagramFormat } from '../../export/diagramExport';
import { designDraft, exportNotice } from '../../export/notice';
import { ShareDialog, type SharePreview } from '../../sharing/ShareDialog';
import { useAppStore } from '../../store/useAppStore';
import { ExportPreview, type ExportRequest } from '../ExportPreview';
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
  const { project, plan } = diagram;
  const svg = useRef<SVGSVGElement>(null);
  const [renderSvg, setRenderSvg] = useState<'export' | 'share'>();
  const [share, setShare] = useState<SharePreview>();
  const [sharing, setSharing] = useState(false);
  const [pending, setPending] = useState<ExportRequest>();
  const busy = sharing || !!pending;

  const request = useCallback((format: DiagramFormat | 'SVG') => {
    const vectorView = preview || format === 'SVG';
    const paged = format === 'PDF' && !!getPages;
    // Keep full routing (or a hidden schematic) mounted for every preview refresh.
    if (!vectorView) onExporting(true);
    if (format === 'SVG' && !preview) setRenderSvg('export');
    setPending({
      title: vectorView ? 'Wiring schematic' : 'Wiring layout',
      format,
      description: paged ? 'Uses occupied page guides. Select Original to keep the exact drawing scale.'
        : vectorView ? 'Includes the project name and controller addresses. Use Share for a redacted image.'
          : 'Full-detail editor layout, including cables and module labels.',
      quality: !vectorView || format === 'PNG',
      draft: designDraft(plan),
      artwork: paged ? 'original' : 'framed',
      generate: (options, signal) => {
        const source = preview ? schematic.current : format === 'SVG' ? svg.current
          : canvas.current?.querySelector<HTMLElement>('.react-flow__viewport');
        if (!source) throw new Error('Diagram unavailable. Wait for the diagram to load and try again.');
        return diagramFile(source, project, plan, format, options, signal, paged ? getPages() : undefined);
      },
      downloaded: () => recordUsage('diagram_exported', project.id),
    });
  }, [preview, project, plan, schematic, canvas, getPages, onExporting, recordUsage]);

  useLayoutEffect(() => {
    register?.({ preview, busy, request });
    return () => register?.(undefined);
  }, [register, preview, busy, request]);

  async function prepareShare() {
    const view = preview ? 'schematic' : 'editor';
    setSharing(true);
    setShare({ view, projectId: project.id, draft: designDraft(plan) });
    recordUsage('share_opened');
    try {
      // Never capture the live schematic: it includes the project name and controller IPs.
      flushSync(() => preview ? setRenderSvg('share') : onExporting(true));
      const source = preview ? svg.current : canvas.current?.querySelector<HTMLElement>('.react-flow__viewport');
      if (!source) throw new Error('Diagram unavailable.');
      const file = await diagramSnapshot(source, exportNotice(plan));
      setShare(current => current && { ...current, file });
    } catch {
      setShare(current => current && { ...current, failed: true });
    } finally {
      setRenderSvg(undefined);
      onExporting(false);
      setSharing(false);
    }
  }

  return <>
    <button type="button" className="diagram-share" aria-label="Share wiring diagram" aria-haspopup="dialog" disabled={busy || !!share}
      {...hint('Share wiring diagram', 'Preview and share a PNG, PDF or read-only link.')}
      onClick={() => void prepareShare()}>
      <Share2 size={15} /><span>Share</span>
    </button>
    {share && <ShareDialog preview={share} close={() => setShare(undefined)} />}
    {expanded && <div className="diagram-export">
      <HeaderMenu label="Export" className="header-export" disabled={busy}
        trigger={<><FileDown size={15} /><span>{busy ? 'Exporting…' : 'Export'}</span><ChevronDown size={13} /></>}>
        <DiagramExportItems actions={{ preview, busy, request }} />
      </HeaderMenu>
    </div>}
    {renderSvg && <div hidden><WiringDiagramSvg {...diagram} svgRef={svg} forSharing={renderSvg === 'share'} /></div>}
    {pending && <ExportPreview request={pending} close={() => {
      setPending(undefined);
      setRenderSvg(undefined);
      onExporting(false);
    }} />}
  </>;
}
