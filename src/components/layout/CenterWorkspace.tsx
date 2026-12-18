import { BarChart3, CircuitBoard, ClipboardList, Database, SlidersHorizontal, Zap } from 'lucide-react';
import type { ProjectPlan } from '../../engine';
import type { Libraries, Project, UnitSystem } from '../../types/models';
import { useAppStore, type AppTab } from '../../store/useAppStore';
import { ControllerPlanView } from '../views/ControllerPlanView';
import { DataPlanView } from '../views/DataPlanView';
import { PowerPlanView } from '../views/PowerPlanView';
import { ProjectSetupView } from '../views/ProjectSetupView';
import { BomView } from '../views/BomView';
import { WiringDiagramView } from '../views/WiringDiagramView';

interface CenterWorkspaceProps {
  project: Project;
  plan: ProjectPlan;
  libraries: Libraries;
  unitSystem: UnitSystem;
}

const tabs: Array<{ id: AppTab; label: string; icon: typeof Database }> = [
  { id: 'setup', label: 'Project Setup', icon: SlidersHorizontal },
  { id: 'data', label: 'Data Plan', icon: Database },
  { id: 'power', label: 'Power Plan', icon: Zap },
  { id: 'controllers', label: 'Controllers', icon: CircuitBoard },
  { id: 'bom', label: 'BOM & Quote', icon: ClipboardList },
  { id: 'diagram', label: 'Wiring Diagram', icon: BarChart3 },
];

export function CenterWorkspace({ project, plan, libraries, unitSystem }: CenterWorkspaceProps) {
  const activeTab = useAppStore((state) => state.activeTab);
  const setActiveTab = useAppStore((state) => state.setActiveTab);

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
      <nav aria-label="Workspace views" className="flex overflow-x-auto border-b border-slate-200 bg-white px-2 dark:border-slate-800 dark:bg-slate-900">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button key={tab.id} type="button" onClick={() => setActiveTab(tab.id)} className={`flex items-center gap-2 whitespace-nowrap border-b-2 px-4 py-3 text-sm font-medium ${active ? 'border-sky-500 text-sky-600 dark:text-sky-400' : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'}`} aria-current={active ? 'page' : undefined}>
              <Icon size={16} />{tab.label}
            </button>
          );
        })}
      </nav>
      <div className="min-h-0 flex-1 overflow-y-auto">{content}</div>
    </section>
  );
}
