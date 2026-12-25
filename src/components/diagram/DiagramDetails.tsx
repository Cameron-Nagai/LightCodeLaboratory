import { useEffect, useRef, useState } from 'react';
import { ChevronDown, SlidersHorizontal } from 'lucide-react';
import { useWorkspaceStore } from '../../store/useAppStore';
import { hint } from '../common/ToolbarHint';
import { usePhoneLayout } from '../layout/usePhoneLayout';
import { diagramDetails, type DiagramDetail, type Project } from '../../types/models';

const groups: { name: string; fields: [DiagramDetail, string][] }[] = [
  { name: 'Cables', fields: [['length', 'Cable length'], ['gauge', 'Wire gauge']] },
  { name: 'Hardware', fields: [['model', 'Model'], ['ports', 'Port numbers'], ['protocol', 'Protocol'], ['capacity', 'Output usage']] },
  { name: 'LED strips', fields: [['pixelType', 'Pixel type'], ['pixels', 'Pixel count'], ['stripLength', 'Strip length']] },
  { name: 'Power', fields: [['voltage', 'Voltage'], ['watts', 'Wattage'], ['amps', 'Amperage'], ['fuse', 'Fuse / breaker'], ['load', 'Load %']] },
];

export function DiagramDetails({ project }: { project: Project }) {
  const phone = usePhoneLayout();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const hidden = project.hiddenDiagramDetails ?? [];
  const store = useWorkspaceStore();
  const save = (fields: DiagramDetail[]) => store.getState().updateProject(project.id, { hiddenDiagramDetails: fields });
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  return <div ref={root} className="diagram-details">
    <button type="button" {...hint('Diagram details', 'Choose which hardware, cable, pixel and power labels are visible.')} aria-expanded={open} onClick={() => setOpen(!open)}>
      <SlidersHorizontal size={15}/>Details<ChevronDown size={13}/>
    </button>
    {open && <section aria-label="Diagram details" className="absolute right-2 top-full z-30 max-h-[60dvh] w-80 max-w-[95%] overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 text-xs shadow-xl dark:border-slate-700 dark:bg-slate-900">
      <div className="flex items-center justify-between">
        <strong>Diagram labels</strong>
        <div><button onClick={() => save([])}>Show all</button><button onClick={() => save([...diagramDetails])}>Hide all</button></div>
        {phone && <button type="button" onClick={() => setOpen(false)}>Done</button>}
      </div>
      {groups.map(group => <fieldset key={group.name} className="mt-3 grid grid-cols-2 gap-2">
        <legend className="mb-2 font-semibold uppercase tracking-widest text-slate-500 dark:text-slate-400">{group.name}</legend>
        {group.fields.map(([key, label]) => <label key={key} className="flex cursor-pointer items-center gap-2 py-0.5">
          <input type="checkbox" className="size-4 accent-sky-600" checked={!hidden.includes(key)}
            onChange={e => save(e.target.checked ? hidden.filter(k => k !== key) : [...hidden, key])} />
          {label}
        </label>)}
      </fieldset>)}
      <p className="mt-4 border-t border-slate-200 pt-3 text-slate-500 dark:border-slate-700 dark:text-slate-400">Labels are saved with this project and apply to the editor and layout exports.</p>
    </section>}
  </div>;
}
