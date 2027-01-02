import { GripVertical } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { PhoneSheet } from '../layout/PhoneSheet';
import { usePhoneLayout } from '../layout/usePhoneLayout';

const widthKey = 'led-install-planner:diagram-inspector-width';
const minWidth = 288;
const defaultWidth = 352;

function savedWidth() {
  try {
    const width = Number(localStorage.getItem(widthKey));
    if (Number.isFinite(width) && width >= minWidth) return width;
  } catch { /* Storage may be disabled. */ }
  return defaultWidth;
}

interface PanelProps {
  label: string;
  children: ReactNode;
}

export function InspectorPanel({ close, ...props }: PanelProps & { close: () => void }) {
  return usePhoneLayout()
    ? <PhoneSheet {...props} className="phone-inspector" close={close} />
    : <ResizablePanel {...props} />;
}

function ResizablePanel({ label, children }: PanelProps) {
  const panel = useRef<HTMLElement>(null);
  const drag = useRef<{ id: number; x: number; width: number }>();
  const [preferred, setPreferred] = useState(savedWidth);
  const [maximum, setMaximum] = useState(defaultWidth);
  const width = Math.min(preferred, maximum);

  useEffect(() => {
    const container = panel.current!.parentElement!;
    // Leave space for the canvas without overwriting a wider fullscreen preference.
    const measure = () => setMaximum(Math.max(minWidth, container.clientWidth - 320));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  function resize(value: number, save = true) {
    const next = Math.max(minWidth, Math.min(maximum, Math.round(value)));
    setPreferred(next);
    if (save) {
      try { localStorage.setItem(widthKey, String(next)); } catch { /* Keep the live width. */ }
    }
  }

  return <aside ref={panel} aria-label={label} style={{ width }}
    className="relative flex max-h-[48%] shrink-0 flex-col border-t border-slate-200 bg-white shadow-lg max-md:!w-full md:max-h-full md:border-l md:border-t-0 dark:border-slate-700 dark:bg-slate-900">
    <div role="separator" aria-orientation="vertical" aria-label="Resize properties panel"
      aria-valuemin={minWidth} aria-valuemax={maximum} aria-valuenow={width} aria-valuetext={`${width} pixels`}
      title="Drag to resize · Double-click to reset" tabIndex={0}
      className="absolute inset-y-0 -left-2 z-10 hidden w-4 touch-none select-none items-center justify-center text-slate-400 hover:bg-sky-500/15 hover:text-sky-500 focus-visible:outline-sky-500 active:bg-sky-500/20 md:flex md:cursor-col-resize"
      onPointerDown={event => {
        if (event.button !== 0 || drag.current) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { id: event.pointerId, x: event.clientX, width };
      }}
      onPointerMove={event => {
        const start = drag.current;
        if (start?.id === event.pointerId) resize(start.width + start.x - event.clientX, false);
      }}
      onPointerUp={event => {
        const start = drag.current;
        if (start?.id !== event.pointerId) return;
        drag.current = undefined;
        resize(start.width + start.x - event.clientX);
      }}
      onLostPointerCapture={() => { drag.current = undefined; }}
      onDoubleClick={() => resize(defaultWidth)}
      onKeyDown={event => {
        if (event.key === 'ArrowLeft') resize(width + 24);
        else if (event.key === 'ArrowRight') resize(width - 24);
        else if (event.key === 'Home') resize(minWidth);
        else if (event.key === 'End') resize(maximum);
        else return;
        event.preventDefault();
        event.stopPropagation();
      }}>
      <GripVertical size={16} className="pointer-events-none rounded bg-white dark:bg-slate-900" />
    </div>
    {children}
  </aside>;
}
