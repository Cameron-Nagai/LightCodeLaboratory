import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { calculateProjectPlan } from './engine';
import { DisclaimerBanner } from './components/common/DisclaimerBanner';
import { EmptyState } from './components/common/EmptyState';
import { CenterWorkspace } from './components/layout/CenterWorkspace';
import { HeaderBar } from './components/layout/HeaderBar';
import { PhoneValidation, ValidationPanel } from './components/layout/ValidationPanel';
import { usePhoneLayout } from './components/layout/usePhoneLayout';
import { LibraryEditorModal } from './components/LibraryEditorModal';
import { useAppStore, useWorkspaceStore } from './store/useAppStore';
import { bindHistoryShortcuts } from './store/historyShortcuts';
import { DiagramExportContext, type DiagramActions } from './components/diagram/DiagramDownloads';
import './components/layout/phone.css';

export default function App({ accountControls }: { accountControls?: ReactNode }) {
  const store = useWorkspaceStore();
  const phone = usePhoneLayout();
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [diagramActions, setDiagramActions] = useState<DiagramActions>();
  const projects = useAppStore((state) => state.projects);
  const activeProjectId = useAppStore((state) => state.activeProjectId);
  const libraries = useAppStore((state) => state.libraries);
  const theme = useAppStore((state) => state.theme);
  const unitSystem = useAppStore((state) => state.unitSystem);

  useEffect(() => bindHistoryShortcuts(store), [store]);
  useEffect(() => store.getState().recordUsage('workspace_opened'), [store]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);

  const activeProject = useMemo(() => projects.find((project) => project.id === activeProjectId), [projects, activeProjectId]);
  const plan = useMemo(() => activeProject ? calculateProjectPlan(activeProject, libraries) : undefined, [activeProject, libraries]);
  useEffect(() => {
    const state = store.getState();
    state.insights?.opened(state.projects.find(project => project.id === activeProjectId));
  }, [store, activeProjectId]);
  useEffect(() => {
    if (activeProject && plan && !plan.validationIssues.some(issue => issue.severity === 'error')) {
      store.getState().insights?.validated(activeProject);
    }
  }, [store, activeProject, plan]);

  return (
    <div className={`flex min-h-screen flex-col bg-white text-slate-900 dark:bg-slate-950 dark:text-slate-100${activeProject && plan ? ' lg:h-screen lg:overflow-hidden' : ''}${phone ? ' phone-workspace' : ''}`}>
      <HeaderBar onOpenLibrary={() => setLibraryOpen(true)} accountControls={accountControls} diagramActions={diagramActions} plan={plan}
        validation={phone && plan ? <PhoneValidation issues={plan.validationIssues} /> : null} />
      {!activeProject || !plan ? (
        <EmptyState />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          <DiagramExportContext.Provider value={setDiagramActions}>
            <CenterWorkspace project={activeProject} plan={plan} libraries={libraries} unitSystem={unitSystem} />
          </DiagramExportContext.Provider>
          {!phone && <ValidationPanel issues={plan.validationIssues} />}
        </div>
      )}
      {(!phone || !plan) && <DisclaimerBanner />}
      <LibraryEditorModal open={libraryOpen} onClose={() => setLibraryOpen(false)} />
    </div>
  );
}
