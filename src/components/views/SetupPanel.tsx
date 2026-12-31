import { ArrowDown, ArrowDownToLine, CircuitBoard, Cpu, PlugZap, Settings2, Zap } from 'lucide-react';
import { Children, isValidElement, useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import './setupPanel.css';

export const sections = [
  { id: 'settings', label: 'Settings', name: 'Project Settings', icon: Settings2 },
  { id: 'mains', label: 'AC Mains', name: 'AC Mains', icon: PlugZap },
  { id: 'controllers', label: 'Controllers', name: 'Controllers', icon: Cpu },
  { id: 'psus', label: 'PSUs', name: 'Power Supplies', icon: Zap },
  { id: 'distros', label: 'Distros', name: 'Power Distribution Boards', icon: CircuitBoard },
  { id: 'converters', label: 'Step Downs', name: 'Step Downs', icon: ArrowDownToLine },
] as const;

type Counts = Record<Exclude<typeof sections[number]['id'], 'settings'>, number>;

function updateRail(panel: HTMLElement, rail: HTMLElement) {
  const range = panel.scrollHeight - panel.clientHeight;
  rail.hidden = range <= 1;
  if (rail.hidden) return;
  const size = Math.max(28, panel.clientHeight ** 2 / panel.scrollHeight);
  rail.style.setProperty('--size', `${size}px`);
  rail.style.setProperty('--position', `${(panel.clientHeight - size) * panel.scrollTop / range}px`);
}

// Wide layouts scroll each column separately. Stacked layouts use the workspace or page.
function viewport(panel: HTMLElement) {
  const workspace = panel.closest<HTMLElement>('.setup-workspace');
  const host = getComputedStyle(panel).overflowY === 'auto' ? panel
    : workspace && getComputedStyle(workspace).overflowY === 'auto' ? workspace : null;
  const top = host?.getBoundingClientRect().top ?? 0;
  const height = host?.clientHeight ?? window.innerHeight;
  return { host: host ?? window, top, bottom: top + height, height };
}

interface PanelProps {
  counts?: Counts;
  children: ReactNode;
  phoneSection?: string;
}

export function SetupPanel({ counts, children, phoneSection }: PanelProps) {
  if (!phoneSection) return <ScrollingPanel counts={counts}>{children}</ScrollingPanel>;
  if (counts && phoneSection === 'strips') return null;
  return <div className="setup-panel" role="region" aria-label={counts ? 'Project configuration' : 'Strip list'}>
    {counts ? Children.toArray(children).find(child =>
      isValidElement<{ id: string }>(child) && child.props.id === `setup-${phoneSection}`) : children}
  </div>;
}

function ScrollingPanel({ counts, children }: PanelProps) {
  const root = useRef<HTMLDivElement>(null);
  const nav = useRef<HTMLElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const rail = useRef<HTMLDivElement>(null);
  const grab = useRef(0);
  const endTarget = useRef<number>();
  const [active, setActive] = useState(0);
  const [more, setMore] = useState(false);
  const settings = !!counts;

  useEffect(() => {
    const panel = root.current!, body = content.current!;
    const targets = settings ? Array.from(body.children) : [];
    let frame = 0;
    let wasAtEnd = false;
    function measure() {
      frame = 0;
      if (!rail.current) return;
      const { top, bottom } = viewport(panel);
      updateRail(panel, rail.current);
      const rect = body.getBoundingClientRect();
      const start = top + (nav.current?.offsetHeight ?? 0);
      const atEnd = rect.bottom <= bottom + 1;
      setMore(!atEnd && rect.top < bottom - 48);
      if (!settings) return;
      let index = 0;
      for (let i = 1; i < targets.length; i++) {
        if (targets[i].getBoundingClientRect().top > start + 2) break;
        index = i;
      }
      // Several short sections can share the same final scroll position on tall displays.
      if (wasAtEnd && !atEnd) endTarget.current = undefined;
      wasAtEnd = atEnd;
      setActive(atEnd && rect.top < start - 1 ? endTarget.current ?? targets.length - 1 : index);
    }
    function schedule(event?: Event) {
      if (event?.target instanceof Element && !event.target.contains(panel)) return;
      if (!frame) frame = requestAnimationFrame(measure);
    }
    const observer = new ResizeObserver(() => schedule());
    for (const element of [panel, body, ...targets]) observer.observe(element);
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, true);
    measure();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule, true);
    };
  }, [settings]);

  function moveThumb(event: PointerEvent<HTMLDivElement>) {
    const track = event.currentTarget;
    if (!track.hasPointerCapture(event.pointerId)) return;
    const panel = root.current!;
    const travel = track.clientHeight - track.firstElementChild!.clientHeight;
    if (travel <= 0) return;
    const offset = event.clientY - track.getBoundingClientRect().top - grab.current;
    panel.scrollTop = offset / travel * (panel.scrollHeight - panel.clientHeight);
  }

  function jump(index: number) {
    const { host, top, bottom, height } = viewport(root.current!);
    const target = content.current!.children[index];
    const offset = nav.current?.offsetHeight ?? 0;
    const distance = settings && target ? target.getBoundingClientRect().top - top - offset
      : Math.max(60, height - offset - 56);
    if (settings && target) {
      const remaining = content.current!.getBoundingClientRect().bottom - bottom;
      endTarget.current = distance >= remaining - 1 ? index : undefined;
      if (remaining <= 1) setActive(index);
    }
    host.scrollBy({ top: distance, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }

  const next = sections[active + 1];
  return <div className={`relative flex min-w-0 xl:min-h-0 ${settings ? 'xl:col-span-5 xl:self-stretch' : ''}`}>
    <div ref={root} role="region" tabIndex={0} aria-label={settings ? 'Project configuration' : 'Strip list'}
      className="setup-panel min-w-0 flex-1 xl:overflow-y-auto">
    {counts && <nav ref={nav} aria-label="Project setup sections" className="setup-shortcuts">
      <div>
        {sections.map(({ id, label, name, icon: Icon }, index) => (
          <button key={id} type="button" title={name} aria-controls={`setup-${id}`}
            aria-current={active === index ? 'location' : undefined} onClick={() => jump(index)}>
            <Icon size={14} aria-hidden="true" />
            {label}
            {id !== 'settings' && <span>{counts[id]}</span>}
          </button>
        ))}
      </div>
    </nav>}
    <div ref={content} className={settings ? 'space-y-5' : 'p-4'}>{children}</div>
    {more && <div className="setup-more">
      <div>
        <button type="button" onClick={() => jump(active + 1)}>
          <ArrowDown size={14} aria-hidden="true" />
          {settings ? next ? `Next: ${next.name}` : 'More settings' : 'More strips'}
        </button>
      </div>
    </div>}
    </div>
    <div ref={rail} hidden aria-hidden="true" className="setup-rail"
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) return;
        event.preventDefault();
        const track = event.currentTarget;
        const thumb = track.firstElementChild!.getBoundingClientRect();
        grab.current = event.target === track ? thumb.height / 2 : event.clientY - thumb.top;
        track.setPointerCapture(event.pointerId);
        moveThumb(event);
      }}
      onPointerMove={moveThumb}
      onWheel={event => { root.current!.scrollTop += event.deltaY; }}>
      <div />
    </div>
  </div>;
}
