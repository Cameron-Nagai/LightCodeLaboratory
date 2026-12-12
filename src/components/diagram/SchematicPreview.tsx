import { useRef, useState } from 'react';
import { Download, Maximize2, Printer, ZoomIn, ZoomOut } from 'lucide-react';
import type { ProjectPlan } from '../../engine';
import type { Libraries, Project, UnitSystem } from '../../types/models';
import { useAppStore } from '../../store/useAppStore';
import { WiringDiagramSvg } from './WiringDiagramSvg';
import { DiagramDownloads } from './DiagramDownloads';

interface WiringDiagramViewProps {
  project: Project;
  plan: ProjectPlan;
  libraries: Libraries;
  unitSystem: UnitSystem;
}

export function SchematicPreview({ project, plan, libraries, unitSystem }: WiringDiagramViewProps) {
  const setSelectedRunId = useAppStore((state) => state.setSelectedRunId);
  const [scale, setScale] = useState(0.75);
  const [offset, setOffset] = useState({ x: 20, y: 20 });
  const [dragging, setDragging] = useState<{ x: number; y: number; startX: number; startY: number }>();
  const [printPreview, setPrintPreview] = useState(false);
  const viewportRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const zoomAt = (clientX: number, clientY: number, factor: number) => {
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return;
    const mouseX = clientX - rect.left;
    const mouseY = clientY - rect.top;
    setScale((current) => {
      const next = Math.min(3, Math.max(0.2, current * factor));
      const worldX = (mouseX - offset.x) / current;
      const worldY = (mouseY - offset.y) / current;
      setOffset({ x: mouseX - worldX * next, y: mouseY - worldY * next });
      return next;
    });
  };

  const fit = () => {
    const viewport = viewportRef.current;
    const svg = svgRef.current;
    if (!viewport || !svg) {
      setScale(1);
      setOffset({ x: 0, y: 0 });
      return;
    }
    const width = Number(svg.getAttribute('width')) || svg.viewBox.baseVal.width;
    const height = Number(svg.getAttribute('height')) || svg.viewBox.baseVal.height;
    const next = Math.min((viewport.clientWidth - 40) / width, (viewport.clientHeight - 40) / height, 1);
    setScale(Math.max(0.15, next));
    setOffset({ x: 20, y: 20 });
  };

  const download = () => {
    if (!svgRef.current) return;
    const source = new XMLSerializer().serializeToString(svgRef.current);
    const blob = new Blob([source], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${project.name.replace(/[^a-z0-9]+/gi, '-') || 'wiring'}-diagram.svg`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const buttonClass = 'inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800';

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-slate-100 dark:bg-slate-950">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-3 py-2 dark:border-slate-800 dark:bg-slate-900">
        <button type="button" className={buttonClass} onClick={() => zoomAt((viewportRef.current?.getBoundingClientRect().left ?? 0) + 200, (viewportRef.current?.getBoundingClientRect().top ?? 0) + 200, 1.2)}><ZoomIn size={14} />Zoom In</button>
        <button type="button" className={buttonClass} onClick={() => zoomAt((viewportRef.current?.getBoundingClientRect().left ?? 0) + 200, (viewportRef.current?.getBoundingClientRect().top ?? 0) + 200, 1 / 1.2)}><ZoomOut size={14} />Zoom Out</button>
        <button type="button" className={buttonClass} onClick={fit}><Maximize2 size={14} />Fit to View</button>
        <span className="rounded bg-slate-100 px-2 py-1 text-xs tabular-nums dark:bg-slate-800">{Math.round(scale * 100)}%</span>
        <button type="button" className={`${buttonClass} ${printPreview ? 'bg-amber-100 dark:bg-amber-950' : ''}`} onClick={() => setPrintPreview((value) => !value)}><Printer size={14} />Print-Preview (Light)</button>
        <button type="button" className={`${buttonClass} ml-auto`} onClick={download}><Download size={14} />Download SVG</button>
        <DiagramDownloads projectName={project.name} getSource={() => svgRef.current} />
      </div>
      <div
        ref={viewportRef}
        className="min-h-0 flex-1 cursor-grab overflow-hidden active:cursor-grabbing"
        onWheel={(event) => {
          event.preventDefault();
          zoomAt(event.clientX, event.clientY, event.deltaY < 0 ? 1.12 : 1 / 1.12);
        }}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          setDragging({ x: event.clientX, y: event.clientY, startX: offset.x, startY: offset.y });
        }}
        onPointerMove={(event) => {
          if (!dragging) return;
          setOffset({ x: dragging.startX + event.clientX - dragging.x, y: dragging.startY + event.clientY - dragging.y });
        }}
        onPointerUp={() => setDragging(undefined)}
        onPointerCancel={() => setDragging(undefined)}
      >
        <div style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})`, transformOrigin: '0 0', width: 'max-content' }}>
          <WiringDiagramSvg project={project} plan={plan} libraries={libraries} unitSystem={unitSystem} svgRef={svgRef} forPrint={printPreview} onRunClick={setSelectedRunId} />
        </div>
      </div>
    </div>
  );
}
