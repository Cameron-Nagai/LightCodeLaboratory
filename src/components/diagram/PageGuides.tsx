import { useId, useState } from 'react';
import { useReactFlow, useStore, type Rect, type XYPosition } from '@xyflow/react';
import { ChevronDown, File, Maximize, Printer } from 'lucide-react';
import { HeaderMenu } from '../layout/HeaderMenu';

const papers = {
  letter: { name: 'Letter', short: 8.5, long: 11 },
  archD: { name: 'ARCH D', short: 24, long: 36 },
};
type Paper = keyof typeof papers | 'none';
type Orientation = 'portrait' | 'landscape';
type Settings = { paper: Paper; orientation: Orientation };
type Guide = Settings & { origin: XYPosition };

function readGuide(storageKey: string): Guide {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    if (['none', 'letter', 'archD'].includes(saved?.paper) && ['portrait', 'landscape'].includes(saved.orientation)
      && Number.isFinite(saved.origin?.x) && Number.isFinite(saved.origin?.y)) return saved;
  } catch { /* Browser storage is optional. */ }
  return { paper: 'none', orientation: 'landscape', origin: { x: -40, y: -40 } };
}

export function usePageGuides(projectId: string) {
  const flow = useReactFlow();
  const storageKey = `led-install-planner:page-guides:${projectId}`;
  const [guide, setGuide] = useState(() => readGuide(storageKey));
  function change(settings: Settings) {
    // Anchor once, not on every drag: modules can then move across page breaks.
    const nodes = flow.getNodes();
    const bounds = nodes.length ? flow.getNodesBounds(nodes) : { x: 0, y: 0, width: 0, height: 0 };
    const { width, height } = pageSize(settings);
    const next = { ...settings, origin: {
      x: bounds.x - Math.max(40, (width - bounds.width) / 2),
      y: bounds.y - Math.max(40, (height - bounds.height) / 2),
    } };
    setGuide(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Session only. */ }
  }
  return { guide, change };
}

// One editor unit is one CSS pixel at 100%.
const unitsPerInch = 96;

function pageSize({ paper, orientation }: Settings) {
  if (paper === 'none') return { width: 0, height: 0 };
  const { short, long } = papers[paper];
  const width = (orientation === 'landscape' ? long : short) * unitsPerInch;
  const height = (orientation === 'landscape' ? short : long) * unitsPerInch;
  return { width, height };
}

export function pageAt(guide: Guide, { x, y }: XYPosition) {
  if (guide.paper === 'none') return;
  const { origin } = guide;
  const { width, height } = pageSize(guide);
  return {
    x: origin.x + Math.floor((x - origin.x) / width) * width,
    y: origin.y + Math.floor((y - origin.y) / height) * height,
    width, height,
  };
}

export function occupiedPages(guide: Guide, modules: Rect[]): Rect[] {
  if (guide.paper === 'none') return [];
  const pages = new Map<string, Rect>();
  for (const module of modules) {
    if (module.width <= 0 || module.height <= 0) continue;
    const first = pageAt(guide, module)!;
    // Strict upper bounds exclude a card that merely touches the next sheet.
    const rows = Math.ceil((module.y - first.y + module.height) / first.height);
    const columns = Math.ceil((module.x - first.x + module.width) / first.width);
    for (let row = 0; row < rows; row++) {
      const y = first.y + row * first.height;
      for (let column = 0; column < columns; column++) {
        const x = first.x + column * first.width;
        pages.set(`${x}:${y}`, { ...first, x, y });
      }
    }
  }
  return [...pages.values()].sort((a, b) => a.y - b.y || a.x - b.x);
}

export function PageGuideSettings({ guide, change, fit, print, disabled }: ReturnType<typeof usePageGuides> & {
  fit: () => void; print?: () => void; disabled: boolean;
}) {
  const name = useId();
  return <HeaderMenu label="Page guides" className="" disabled={disabled}
    trigger={<><File size={15} />Page guides<ChevronDown size={13} /></>}>
    <fieldset className="p-2 text-xs">
      <legend className="px-2 font-semibold">Page guides</legend>
      {(['none', 'letter', 'archD'] as const).map(key =>
        <label key={key} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 hover:bg-sky-50 dark:hover:bg-slate-800">
          <input type="radio" name={name} className="accent-sky-600" checked={guide.paper === key}
            onChange={() => change({ ...guide, paper: key })} />
          {key === 'none' ? 'None' : <>{papers[key].name} ({papers[key].short} &times; {papers[key].long} in)</>}
        </label>)}
      {guide.paper !== 'none' && <div role="radiogroup" aria-label="Page orientation" className="diagram-switch mt-2">
        {(['portrait', 'landscape'] as const).map(orientation =>
          <label key={orientation} className="flex-1 cursor-pointer">
            <input type="radio" className="peer sr-only" name={`${name}-orientation`} value={orientation}
              checked={guide.orientation === orientation} onChange={() => change({ ...guide, orientation })} />
            <span className={`block rounded-lg py-2 text-center font-semibold peer-focus-visible:ring-2 peer-focus-visible:ring-sky-400 ${
              guide.orientation === orientation ? 'mode' : 'text-slate-600 hover:text-sky-700 dark:text-slate-300 dark:hover:text-sky-300'
            }`}>{orientation === 'portrait' ? 'Portrait' : 'Landscape'}</span>
          </label>)}
      </div>}
    </fieldset>
    {guide.paper !== 'none' && <button type="button" onClick={fit} title="Fit the page at the center of the canvas"><Maximize size={15} />Fit page</button>}
    {guide.paper !== 'none' && <button type="button" onClick={print} disabled={!print}><Printer size={15} />Print pages</button>}
    <p className="px-3 py-2 text-xs text-slate-500 dark:text-slate-400">{guide.paper === 'none'
      ? 'Select a paper size to print by page.'
      : 'Print and editor PDF include only pages with modules. Empty and wire-only pages are skipped.'}</p>
  </HeaderMenu>;
}

export function PageGuides({ guide }: { guide: Guide }) {
  const id = useId();
  const [x, y, zoom] = useStore(state => state.transform);
  if (guide.paper === 'none') return null;
  const page = pageSize(guide);
  const width = page.width * zoom, height = page.height * zoom;
  // Draw behind the viewport, not inside it: guides never enter snapshots or intercept input.
  return <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full text-sky-700 dark:text-sky-300">
    <defs>
      <pattern id={id} patternUnits="userSpaceOnUse" width={width} height={height}
        x={(x + guide.origin.x * zoom) % width} y={(y + guide.origin.y * zoom) % height}>
        <path d={`M0 ${height} V0 H${width}`} fill="none" stroke="currentColor" strokeOpacity=".65" strokeWidth={3} strokeDasharray="8 4" />
        {width > 145 && <text x={10} y={18} fill="currentColor" fontSize={11} fontWeight={600}>
          {papers[guide.paper].name} &middot; {page.width / unitsPerInch} &times; {page.height / unitsPerInch} in
        </text>}
      </pattern>
    </defs>
    <rect width="100%" height="100%" fill={`url(#${id})`} />
  </svg>;
}
