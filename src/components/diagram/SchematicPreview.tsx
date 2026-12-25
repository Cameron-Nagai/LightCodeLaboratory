import { useEffect, useRef, useState, type RefObject } from 'react';
import { Maximize2, Printer, ZoomIn, ZoomOut } from 'lucide-react';
import type { ProjectPlan } from '../../engine';
import type { Libraries, Project, UnitSystem } from '../../types/models';
import { useAppStore } from '../../store/useAppStore';
import { WiringDiagramSvg } from './WiringDiagramSvg';
import { usePhoneLayout } from '../layout/usePhoneLayout';

interface WiringDiagramViewProps {
  project: Project;
  plan: ProjectPlan;
  libraries: Libraries;
  unitSystem: UnitSystem;
  svgRef: RefObject<SVGSVGElement>;
}

export function SchematicPreview({ project, plan, libraries, unitSystem, svgRef }: WiringDiagramViewProps) {
  const recordUsage = useAppStore(state => state.recordUsage);
  useEffect(() => recordUsage('schematic_viewed'), [recordUsage]);
  const setSelectedRunId = useAppStore((state) => state.setSelectedRunId);
  const [scale, setScale] = useState(0.75);
  const [offset, setOffset] = useState({ x: 20, y: 20 });
  const phone = usePhoneLayout();
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const [printPreview, setPrintPreview] = useState(false);
  const viewportRef = useRef<HTMLDivElement>(null);

  const zoomAt = (clientX: number, clientY: number, factor: number, dx = 0, dy = 0) => {
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return;
    const mouseX = clientX - rect.left;
    const mouseY = clientY - rect.top;
    const next = Math.min(3, Math.max(phone ? 0.01 : 0.2, scale * factor));
    setOffset({ x: mouseX + dx - (mouseX - offset.x) * next / scale, y: mouseY + dy - (mouseY - offset.y) * next / scale });
    setScale(next);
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
    const fitted = Math.max(phone ? 0.01 : 0.15, next);
    setScale(fitted);
    setOffset(phone ? { x: (viewport.clientWidth - width * fitted) / 2, y: (viewport.clientHeight - height * fitted) / 2 } : { x: 20, y: 20 });
  };

  useEffect(() => {
    if (!phone || !viewportRef.current) return;
    const resize = new ResizeObserver(fit);
    resize.observe(viewportRef.current);
    return () => resize.disconnect();
  }, [phone, svgRef]);

  function zoomCenter(factor: number) {
    const rect = viewportRef.current!.getBoundingClientRect();
    zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, factor);
  }

  const buttonClass = 'inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800';

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-slate-100 dark:bg-slate-950">
      <div className="schematic-actions flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-3 py-2 dark:border-slate-800 dark:bg-slate-900">
        <button type="button" className={buttonClass} aria-label="Zoom In" onClick={() => zoomCenter(1.2)}><ZoomIn size={phone ? 18 : 14} />{!phone && 'Zoom In'}</button>
        <button type="button" className={buttonClass} aria-label="Zoom Out" onClick={() => zoomCenter(1 / 1.2)}><ZoomOut size={phone ? 18 : 14} />{!phone && 'Zoom Out'}</button>
        <button type="button" className={buttonClass} aria-label="Fit to View" onClick={fit}><Maximize2 size={14} />{phone ? 'Fit' : 'Fit to View'}</button>
        <span className="rounded bg-slate-100 px-2 py-1 text-xs tabular-nums dark:bg-slate-800">{Math.round(scale * 100)}%</span>
        <button type="button" aria-pressed={printPreview} className={`${buttonClass} ${printPreview ? 'bg-amber-100 dark:bg-amber-950' : ''}`} onClick={() => setPrintPreview((value) => !value)}><Printer size={14} />{phone ? 'Print view' : 'Print-Preview (Light)'}</button>
      </div>
      <div
        ref={viewportRef}
        className="min-h-0 flex-1 touch-none cursor-grab overflow-hidden active:cursor-grabbing"
        onWheel={(event) => {
          event.preventDefault();
          zoomAt(event.clientX, event.clientY, event.deltaY < 0 ? 1.12 : 1 / 1.12);
        }}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
        }}
        onPointerMove={(event) => {
          const last = pointers.current.get(event.pointerId);
          if (!last) return;
          const { clientX: x, clientY: y } = event;
          const other = [...pointers.current.values()].find(point => point !== last);
          pointers.current.set(event.pointerId, { x, y });
          if (!other) {
            setOffset(start => ({ x: start.x + x - last.x, y: start.y + y - last.y }));
            return;
          }
          // Scale around the two fingers' midpoint while following their movement.
          const factor = Math.hypot(x - other.x, y - other.y) / Math.max(1, Math.hypot(last.x - other.x, last.y - other.y));
          zoomAt((last.x + other.x) / 2, (last.y + other.y) / 2, factor, (x - last.x) / 2, (y - last.y) / 2);
        }}
        onLostPointerCapture={event => pointers.current.delete(event.pointerId)}
      >
        <div style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})`, transformOrigin: '0 0', width: 'max-content' }}>
          <WiringDiagramSvg project={project} plan={plan} libraries={libraries} unitSystem={unitSystem} svgRef={svgRef} forPrint={printPreview} onRunClick={setSelectedRunId} />
        </div>
      </div>
    </div>
  );
}
