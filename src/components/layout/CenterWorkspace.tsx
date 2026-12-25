import { BarChart3, ChevronDown, CircuitBoard, ClipboardList, Database, FlaskConical, Plus, SlidersHorizontal, Workflow, Zap } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { isExampleProject } from '../../data/exampleProject';
import type { ProjectPlan } from '../../engine';
import type { Libraries, Project, UnitSystem } from '../../types/models';
import { useAppStore, type AppTab } from '../../store/useAppStore';
import { ControllerPlanView } from '../views/ControllerPlanView';
import { DataPlanView } from '../views/DataPlanView';
import { PowerPlanView } from '../views/PowerPlanView';
import { ProjectSetupView } from '../views/ProjectSetupView';
import { BomView } from '../views/BomView';
import { WiringDiagramView } from '../views/WiringDiagramView';
import { usePhoneLayout } from './usePhoneLayout';

interface CenterWorkspaceProps {
  project: Project;
  plan: ProjectPlan;
  libraries: Libraries;
  unitSystem: UnitSystem;
}

const tabs: Array<{ id: AppTab; label: string; icon: typeof Database }> = [
  { id: 'setup', label: 'Project Setup', icon: SlidersHorizontal },
  { id: 'diagram', label: 'Wiring Diagram', icon: BarChart3 },
  { id: 'data', label: 'Data Plan', icon: Database },
  { id: 'power', label: 'Power Plan', icon: Zap },
  { id: 'controllers', label: 'Controllers', icon: CircuitBoard },
  { id: 'bom', label: 'BOM & Quote', icon: ClipboardList },
];

const shortNames: Record<AppTab, string> = {
  setup: 'Setup', diagram: 'Wiring', data: 'Data', power: 'Power', controllers: 'Control', bom: 'BOM',
};

function PhoneTabs({ activeTab }: { activeTab: AppTab }) {
  const setActiveTab = useAppStore(state => state.setActiveTab);
  return <nav className="phone-tabs" aria-label="Workspace views">
    {tabs.map(({ id, label, icon }) => {
      const Icon = id === 'diagram' ? Workflow : icon;
      return <button key={id} type="button" aria-label={label} aria-current={id === activeTab ? 'page' : undefined}
        onClick={() => setActiveTab(id)}>
        <Icon size={20} aria-hidden="true" />{shortNames[id]}
      </button>;
    })}
  </nav>;
}

function WorkspaceTabs({ activeTab }: { activeTab: AppTab }) {
  const setActiveTab = useAppStore((state) => state.setActiveTab);
  const measure = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const current = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const [open, setOpen] = useState(false);
  const [widths, setWidths] = useState<number[]>([]);
  const [available, setAvailable] = useState(0);
  const base = 'flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 py-2.5 text-sm font-medium';

  useLayoutEffect(() => {
    const row = measure.current!;
    const measureTabs = () => {
      setAvailable(row.getBoundingClientRect().width);
      setWidths(Array.from(row.children, child => child.getBoundingClientRect().width));
    };
    const observer = new ResizeObserver(measureTabs);
    observer.observe(row);
    for (const child of row.children) observer.observe(child);
    measureTabs();
    return () => observer.disconnect();
  }, []);

  // Measure the compact tabs even when hidden. The active view always gets first priority.
  const total = widths.slice(0, tabs.length).reduce((sum, width) => sum + width, 0);
  const compact = total + tabs.length * 16 > available;
  const visible = new Set([activeTab]);
  const activeIndex = tabs.findIndex(tab => tab.id === activeTab);
  let remaining = available - widths[tabs.length] - widths[activeIndex];
  for (const [index, tab] of tabs.entries()) {
    if (tab.id === activeTab) continue;
    if (total > available && widths[index] > remaining) break;
    visible.add(tab.id);
    remaining -= widths[index];
  }
  const hidden = tabs.filter(tab => !visible.has(tab.id));

  useLayoutEffect(() => {
    if (!open) return;
    if (!hidden.length) {
      setOpen(false);
      return;
    }
    const dismiss = (event: PointerEvent) => {
      if (!more.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open, hidden.length]);

  return (
    <nav aria-label="Workspace views" className="relative flex shrink-0 items-center border-b border-slate-200 bg-slate-50 px-2 dark:border-slate-800 dark:bg-slate-950/70">
      <div ref={measure} aria-hidden="true" className="invisible absolute inset-x-2 top-0 flex h-px overflow-hidden">
        {tabs.map(({ id, icon: Icon, label }) => <span key={id} className={`${base} px-2`}><Icon size={16} />{label}</span>)}
        <span className={`${base} px-3`}>More<ChevronDown size={16} /></span>
      </div>
      {tabs.filter(tab => visible.has(tab.id)).map(({ id, icon: Icon, label }) => {
        const active = id === activeTab;
        return <button key={id} ref={active ? current : undefined} type="button" onClick={() => setActiveTab(id)}
          className={`${base} ${compact ? 'px-2' : 'grow justify-center px-4'} ${active ? 'border-sky-500 bg-sky-100/70 text-sky-800 dark:bg-sky-400/10 dark:text-sky-300' : 'border-transparent text-slate-600 hover:bg-slate-200/60 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'}`}
          aria-current={active ? 'page' : undefined}>
          <Icon size={16} />{label}
        </button>;
      })}
      {hidden.length > 0 && <div ref={more} className="relative ml-auto"
        onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
        onKeyDown={event => {
          if (event.key === 'Escape' && open) {
            setOpen(false);
            trigger.current?.focus();
          }
        }}>
        <button ref={trigger} type="button" aria-expanded={open} aria-controls={menuId} onClick={() => setOpen(!open)}
          className={`${base} border-transparent px-3 text-slate-600 hover:text-sky-600 aria-expanded:text-sky-600 dark:text-slate-300 dark:hover:text-sky-400 dark:aria-expanded:text-sky-400`}>
          More<ChevronDown size={16} className={open ? 'rotate-180' : ''} />
        </button>
        <div hidden={!open} id={menuId} className="absolute right-0 top-full z-50 mt-1 w-52 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg dark:border-slate-700 dark:bg-slate-900">
          {hidden.map(({ id, label, icon: Icon }) => <button key={id} type="button"
            className="flex w-full items-center gap-3 rounded-lg px-3 py-3 text-sm font-medium hover:bg-sky-50 hover:text-sky-700 dark:hover:bg-slate-800 dark:hover:text-sky-400"
            onClick={() => {
              setOpen(false);
              setActiveTab(id);
              requestAnimationFrame(() => current.current?.focus({ preventScroll: true }));
            }}>
            <Icon size={16} />{label}
          </button>)}
        </div>
      </div>}
    </nav>
  );
}

function ExamplePrompt() {
  const hasOwnProject = useAppStore(state => state.projects.some(project => !isExampleProject(project)));
  const createProject = useAppStore(state => state.createProject);
  const setActiveTab = useAppStore(state => state.setActiveTab);
  const recordUsage = useAppStore(state => state.recordUsage);

  return <aside className="flex shrink-0 flex-wrap items-center justify-center gap-x-4 gap-y-2 border-b border-sky-200 bg-sky-50 px-4 py-2 text-sm text-sky-950 dark:border-sky-900 dark:bg-sky-950 dark:text-sky-100">
    <p className="flex items-center gap-2">
      <FlaskConical className="shrink-0 text-sky-700 dark:text-sky-300" size={18} aria-hidden="true" />
      <span><strong>You're exploring an example installation.</strong> Ready to design your own?</span>
    </p>
    <button type="button" className="inline-flex items-center gap-1.5 rounded-md bg-sky-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-800 dark:bg-sky-300 dark:text-sky-950 dark:hover:bg-sky-200"
      onClick={() => {
        createProject();
        setActiveTab('setup');
        recordUsage('project_created_from_example');
      }}>
      <Plus size={15} aria-hidden="true" />{hasOwnProject ? 'Create New Project' : 'Create My First Project'}
    </button>
  </aside>;
}

export function CenterWorkspace({ project, plan, libraries, unitSystem }: CenterWorkspaceProps) {
  const phone = usePhoneLayout();
  const view = useRef<HTMLDivElement>(null);
  const activeTab = useAppStore((state) => state.activeTab);
  const recordUsage = useAppStore(state => state.recordUsage);

  useEffect(() => {
    if (activeTab !== 'setup') recordUsage(`${activeTab}_viewed`);
  }, [activeTab, recordUsage]);

  useEffect(() => {
    if (phone) view.current?.scrollTo(0, 0);
  }, [activeTab, project.id, phone]);

  const content = activeTab === 'setup'
    ? <ProjectSetupView project={project} plan={plan} libraries={libraries} unitSystem={unitSystem} />
    : activeTab === 'data'
      ? <DataPlanView project={project} plan={plan} libraries={libraries} unitSystem={unitSystem} />
      : activeTab === 'power'
        ? <PowerPlanView project={project} plan={plan} libraries={libraries} unitSystem={unitSystem} />
        : activeTab === 'controllers'
          ? <ControllerPlanView project={project} plan={plan} libraries={libraries} />
          : activeTab === 'bom'
            ? <BomView project={project} plan={plan} />
            : <WiringDiagramView project={project} plan={plan} libraries={libraries} unitSystem={unitSystem} />;

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col bg-slate-50 dark:bg-slate-950">
      {!phone && <WorkspaceTabs activeTab={activeTab} />}
      {!phone && isExampleProject(project) && <ExamplePrompt />}
      <div ref={view} data-view={activeTab} className={`min-h-0 flex-1 ${activeTab === 'setup' ? 'setup-workspace lg:overflow-y-auto' : 'overflow-y-auto'}`}>
        {phone && activeTab === 'setup' && isExampleProject(project) && <ExamplePrompt />}
        {content}
      </div>
      {phone && <PhoneTabs activeTab={activeTab} />}
    </section>
  );
}
