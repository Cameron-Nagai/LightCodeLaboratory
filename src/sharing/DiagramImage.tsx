import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Maximize, Minus, Plus } from 'lucide-react';

export function useFileUrl(file?: Blob) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!file) return;
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  return url;
}

const control = 'flex h-8 min-w-8 items-center justify-center gap-1 rounded px-2 text-xs font-semibold hover:bg-slate-700 disabled:opacity-40';

export function DiagramImage({ url, onLoad, onError, label = 'Wiring diagram' }: { url: string; onLoad?: (image: HTMLImageElement) => void; onError?: () => void; label?: string }) {
  const viewport = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const [fit, setFit] = useState(1);
  const [zoom, setZoom] = useState<number>();
  const scale = zoom ?? fit;
  const drag = useRef<{ x: number; y: number }>();

  function measure() {
    const panel = viewport.current, img = image.current;
    if (!panel || !img?.naturalWidth) return;
    setFit(Math.min(1, Math.max(1, panel.clientWidth - 24) / img.naturalWidth,
      Math.max(1, panel.clientHeight - 24) / img.naturalHeight));
  }
  useLayoutEffect(() => {
    const observer = new ResizeObserver(measure);
    observer.observe(viewport.current!);
    return () => observer.disconnect();
  }, []);

  function changeZoom(next?: number) {
    const box = viewport.current!;
    const cx = (box.scrollLeft + box.clientWidth / 2) / box.scrollWidth;
    const cy = (box.scrollTop + box.clientHeight / 2) / box.scrollHeight;
    setZoom(next === undefined || next <= fit ? undefined : Math.min(next, 3));
    requestAnimationFrame(() => box.scrollTo(cx * box.scrollWidth - box.clientWidth / 2, cy * box.scrollHeight - box.clientHeight / 2));
  }

  return <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border border-slate-700 bg-[#0c1928] text-slate-100">
    <div ref={viewport} role="region" aria-label={`${label} preview`} tabIndex={0}
      className="min-h-0 flex-1 cursor-grab overflow-auto overscroll-contain active:cursor-grabbing"
      style={{ backgroundImage: 'radial-gradient(#304459 0.9px, transparent 1px)', backgroundSize: '16px 16px' }}
      onPointerDown={event => {
        if (event.pointerType !== 'mouse' || event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { x: event.clientX + event.currentTarget.scrollLeft, y: event.clientY + event.currentTarget.scrollTop };
      }}
      onPointerMove={event => {
        if (drag.current) event.currentTarget.scrollTo(drag.current.x - event.clientX, drag.current.y - event.clientY);
      }}
      onLostPointerCapture={() => { drag.current = undefined; }}>
      <div className="flex min-h-full w-max min-w-full items-center justify-center p-3">
        <img ref={image} src={url} alt={label === 'Wiring diagram' ? 'LED installation wiring diagram' : label} draggable={false} className="max-w-none select-none"
          style={{ width: image.current?.naturalWidth ? image.current.naturalWidth * scale : undefined }}
          onLoad={event => { measure(); onLoad?.(event.currentTarget); }} onError={onError} />
      </div>
    </div>
    <div className="flex items-center justify-center gap-1 border-t border-slate-700 bg-slate-900 p-1">
      <button type="button" className={control} onClick={() => changeZoom(scale / 1.5)} disabled={scale <= fit} aria-label="Zoom out"><Minus size={15} /></button>
      <span className="w-12 text-center font-mono text-xs tabular-nums">{Math.round(scale * 100)}%</span>
      <button type="button" className={control} onClick={() => changeZoom(scale * 1.5)} disabled={scale >= 3} aria-label="Zoom in"><Plus size={15} /></button>
      <button type="button" className={control} onClick={() => changeZoom(1)} aria-label="Actual size">1:1</button>
      <button type="button" className={control} onClick={() => changeZoom()}><Maximize size={13} /> Fit</button>
    </div>
  </div>;
}
