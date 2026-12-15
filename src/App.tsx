import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { calculateProjectPlan } from './engine';
import { DisclaimerBanner } from './components/common/DisclaimerBanner';
import { EmptyState } from './components/common/EmptyState';
import { CenterWorkspace } from './components/layout/CenterWorkspace';
import { HeaderBar } from './components/layout/HeaderBar';
import { ValidationPanel } from './components/layout/ValidationPanel';
import { LibraryEditorModal } from './components/LibraryEditorModal';
import { useAppStore, useWorkspaceStore } from './store/useAppStore';
import { bindHistoryShortcuts } from './store/historyShortcuts';

export default function App({ accountControls }: { accountControls?: ReactNode }) {
  const store = useWorkspaceStore();
  const [libraryOpen, setLibraryOpen] = useState(false);
  const projects = useAppStore((state) => state.projects);
  const activeProjectId = useAppStore((state) => state.activeProjectId);
  const libraries = useAppStore((state) => state.libraries);
  const theme = useAppStore((state) => state.theme);
  const unitSystem = useAppStore((state) => state.unitSystem);

  useEffect(() => bindHistoryShortcuts(store), [store]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);

  const activeProject = useMemo(() => projects.find((project) => project.id === activeProjectId), [projects, activeProjectId]);
  const plan = useMemo(() => activeProject ? calculateProjectPlan(activeProject, libraries) : undefined, [activeProject, libraries]);

  return (
    <div className={`flex min-h-screen flex-col bg-white text-slate-900 dark:bg-slate-950 dark:text-slate-100${activeProject && plan ? ' lg:h-screen lg:overflow-hidden' : ''}`}>
      <HeaderBar onOpenLibrary={() => setLibraryOpen(true)} accountControls={accountControls} />
      <DisclaimerBanner />
      {!activeProject || !plan ? (
        <EmptyState />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          <CenterWorkspace project={activeProject} plan={plan} libraries={libraries} unitSystem={unitSystem} />
          <ValidationPanel issues={plan.validationIssues} />
        </div>
      )}
      <LibraryEditorModal open={libraryOpen} onClose={() => setLibraryOpen(false)} />
    </div>
  );
}
