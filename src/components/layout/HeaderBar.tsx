import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, Copy, Download, FileDown, FileJson, Library, Moon, Plus, Redo2, Ruler, Sun, Trash2, Undo2 } from 'lucide-react';
import { calculateProjectPlan } from '../../engine';
import version from '../../version.txt?raw';
import { generateBomCsv, generatePatchTableCsv, downloadTextFile } from '../../export/csvExport';
import { generatePlainTextPatchList, generateWledJsonConfig } from '../../export/configExport';
import { useAppStore } from '../../store/useAppStore';
import { FeedbackButton } from '../common/FeedbackButton';
import { importFile } from '../common/importProjectFile';

function exportFileName(name: string, extension: string): string {
  return `${name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'led-project'}.${extension}`;
}

export function HeaderBar({ onOpenLibrary, accountControls }: { onOpenLibrary: () => void; accountControls?: ReactNode }) {
  const projects = useAppStore((state) => state.projects);
  const activeProjectId = useAppStore((state) => state.activeProjectId);
  const libraries = useAppStore((state) => state.libraries);
  const theme = useAppStore((state) => state.theme);
  const unitSystem = useAppStore((state) => state.unitSystem);
  const setActiveProject = useAppStore((state) => state.setActiveProject);
  const createProject = useAppStore((state) => state.createProject);
  const duplicateProject = useAppStore((state) => state.duplicateProject);
  const loadExampleProject = useAppStore((state) => state.loadExampleProject);
  const deleteProject = useAppStore((state) => state.deleteProject);
  const exportProjectJson = useAppStore((state) => state.exportProjectJson);
  const importProjectJson = useAppStore((state) => state.importProjectJson);
  const setTheme = useAppStore((state) => state.setTheme);
  const setUnitSystem = useAppStore((state) => state.setUnitSystem);
  const setWireStandard = useAppStore(state => state.setWireStandard);
  const canUndo = useAppStore((state) => state.canUndo);
  const canRedo = useAppStore((state) => state.canRedo);
  const undo = useAppStore((state) => state.undo);
  const redo = useAppStore((state) => state.redo);
  const fileInput = useRef<HTMLInputElement>(null);
  const exportMenuRef = useRef<HTMLDivElement>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [exporting, setExporting] = useState<string>();
  const [exportError, setExportError] = useState<string>();

  const activeProject = projects.find((project) => project.id === activeProjectId);
  const metricWire = activeProject?.assumptions.wireStandard === 'metric';

  useEffect(() => {
    if (!exportOpen) return;
    const pointerDown = (event: MouseEvent) => {
      if (!exportMenuRef.current?.contains(event.target as Node)) setExportOpen(false);
    };
    const keyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setExportOpen(false);
    };
    document.addEventListener('mousedown', pointerDown);
    document.addEventListener('keydown', keyDown);
    return () => {
      document.removeEventListener('mousedown', pointerDown);
      document.removeEventListener('keydown', keyDown);
    };
  }, [exportOpen]);

  const backupJson = () => {
    if (!activeProject) return;
    const json = exportProjectJson(activeProject.id);
    if (!json) return;
    downloadTextFile(exportFileName(activeProject.name, 'json'), json, 'application/json');
  };

  const runExport = async (kind: 'client-pdf' | 'installer-pdf' | 'bom-pdf' | 'bom-csv' | 'patch-csv' | 'wled-json' | 'patch-txt' | 'backup-json') => {
    if (!activeProject || exporting) return;
    setExportOpen(false);
    setExportError(undefined);
    setExporting(kind);
    try {
      if (kind === 'backup-json') {
        backupJson();
        return;
      }
      const plan = calculateProjectPlan(activeProject, libraries);
      const base = exportFileName(activeProject.name, '').slice(0, -1);
      if (kind === 'bom-pdf') (await import('../../export/pdfExport')).exportBomPdf(activeProject, plan);
      else if (kind === 'client-pdf') await (await import('../../export/pdfExport')).exportClientPdf(activeProject, plan, libraries, unitSystem);
      else if (kind === 'installer-pdf') await (await import('../../export/pdfExport')).exportInstallerPdf(activeProject, plan, libraries, unitSystem);
      else if (kind === 'bom-csv') downloadTextFile(`${base}-bom.csv`, generateBomCsv(activeProject, plan), 'text/csv');
      else if (kind === 'patch-csv') downloadTextFile(`${base}-patch-table.csv`, generatePatchTableCsv(activeProject, plan), 'text/csv');
      else if (kind === 'wled-json') downloadTextFile(`${base}-wled-stub.json`, generateWledJsonConfig(activeProject, plan, libraries), 'application/json');
      else downloadTextFile(`${base}-patch-list.txt`, generatePlainTextPatchList(activeProject, plan), 'text/plain');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown export error';
      setExportError(message);
      console.error('Export failed', error);
    } finally {
      setExporting(undefined);
    }
  };

  const buttonClass = 'inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800';
  const menuItemClass = 'block w-full rounded px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800';

  const exportItems: { kind: Parameters<typeof runExport>[0]; label: string }[] = [
    { kind: 'client-pdf', label: 'Client-Ready PDF (.pdf)' },
    { kind: 'installer-pdf', label: 'Installer Field PDF — No Pricing (.pdf)' },
    { kind: 'bom-pdf', label: 'BOM (.pdf)' },
    { kind: 'bom-csv', label: 'BOM (.csv)' },
    { kind: 'patch-csv', label: 'Patch Table (.csv)' },
    { kind: 'wled-json', label: 'WLED Config Stub (.json)' },
    { kind: 'patch-txt', label: 'Plain-Text Patch List (.txt)' },
    { kind: 'backup-json', label: 'Project Backup — Includes Full Library (.json)' },
  ];

  return (
    <header className="flex min-h-14 flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-3 py-2 text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100">
      <div className="mr-2 flex items-center gap-2">
        <div className="rounded bg-sky-600 px-2 py-1 text-sm font-bold text-white">LC</div>
        <div>
          <h1 className="text-sm font-semibold leading-tight">LightCode Labs</h1>
          <p className="flex items-center gap-2 text-[10px] tracking-wide text-slate-500 dark:text-slate-400">
            LED ENGINEERING WORKSPACE
            <span className="font-mono font-semibold text-sky-700 dark:text-sky-400">V{version.trim()}</span>
          </p>
        </div>
      </div>

      <label className="sr-only" htmlFor="project-selector">Active project</label>
      <div className="relative flex max-w-64 items-center">
        <select id="project-selector" className="max-w-full appearance-none truncate rounded-md border border-slate-300 bg-white py-1.5 pl-2 pr-8 text-sm dark:border-slate-700 dark:bg-slate-950" value={activeProjectId ?? ''} onChange={(event) => setActiveProject(event.target.value || undefined)}>
          {projects.length === 0 && <option value="">No projects</option>}
          {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
        </select>
        <ChevronDown aria-hidden="true" size={16} className="pointer-events-none absolute right-2" />
      </div>
      <button type="button" className={buttonClass} onClick={() => createProject()}><Plus size={14} />New</button>
      <button type="button" className={buttonClass} disabled={!activeProject} onClick={() => activeProject && duplicateProject(activeProject.id)}>
        <Copy size={14} />Duplicate Project
      </button>
      <button type="button" className={buttonClass} onClick={() => loadExampleProject()}>Load Example</button>
      <button type="button" className={buttonClass} disabled={!activeProject} onClick={() => {
        if (activeProject && window.confirm(`Delete project "${activeProject.name}"?`)) deleteProject(activeProject.id);
      }}><Trash2 size={14} />Delete</button>
      <div role="group" aria-label="Edit history" className="flex shrink-0 items-center gap-1">
        <button type="button" className={buttonClass} disabled={!canUndo} onClick={undo} aria-label="Undo" aria-keyshortcuts="Control+Z Meta+Z" title="Undo (Ctrl/Cmd+Z)"><Undo2 size={14} /></button>
        <button type="button" className={buttonClass} disabled={!canRedo} onClick={redo} aria-label="Redo" aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z" title="Redo (Ctrl/Cmd+Shift+Z)"><Redo2 size={14} /></button>
      </div>

      <div className="mx-1 h-6 w-px bg-slate-200 dark:bg-slate-700" />
      <button type="button" className={buttonClass} onClick={onOpenLibrary}><Library size={14} />Library</button>
      <button type="button" className={buttonClass} onClick={() => fileInput.current?.click()}><FileJson size={14} />Import JSON</button>
      <button type="button" className={buttonClass} disabled={!activeProject} title="Download a backup of this project including the full shared library" onClick={() => void runExport('backup-json')}><Download size={14} />Export JSON</button>
      <div className="relative" ref={exportMenuRef}>
        <button
          type="button"
          className={buttonClass}
          disabled={!activeProject || Boolean(exporting)}
          aria-haspopup="menu"
          aria-expanded={exportOpen}
          onClick={() => setExportOpen((open) => !open)}
        >
          <FileDown size={14} />{exporting ? 'Exporting…' : 'Export ▾'}
        </button>
        {exportOpen && (
          <div role="menu" aria-label="Export options" className="absolute left-0 z-40 mt-1 w-80 rounded-lg border border-slate-200 bg-white p-1 shadow-xl dark:border-slate-700 dark:bg-slate-900">
            {exportItems.map((item) => (
              <button key={item.kind} type="button" role="menuitem" className={menuItemClass} onClick={() => void runExport(item.kind)}>
                {item.label}
              </button>
            ))}
          </div>
        )}
      </div>
      {exportError && <span className="max-w-64 truncate text-xs text-red-600 dark:text-red-400" title={exportError}>Export failed: {exportError}</span>}
      <input ref={fileInput} type="file" accept="application/json,.json" className="hidden" onChange={(event) => {
        void importFile(event.target.files?.[0], importProjectJson);
        event.currentTarget.value = '';
      }} />

      <div className="ml-auto flex min-w-0 max-w-full flex-wrap items-center gap-2">
        {accountControls}
        <FeedbackButton className={buttonClass} />
        <button type="button" className={buttonClass} onClick={() => setUnitSystem(unitSystem === 'imperial' ? 'metric' : 'imperial')} aria-label="Toggle measurement units">
          <Ruler size={14} />{unitSystem === 'imperial' ? 'Feet' : 'Meters'}
        </button>
        {activeProject && <button type="button" className={buttonClass} aria-pressed={metricWire}
          aria-label="Use metric wire sizes" title="Switch automatic wire sizing for this project. Manual sizes stay fixed. Metric uses flexible copper at 20 °C; verify current limits for your installation."
          onClick={() => setWireStandard(activeProject.id, metricWire ? 'awg' : 'metric')}>
          Wire: {metricWire ? 'mm²' : 'AWG'}
        </button>}
        <button type="button" className={buttonClass} onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-label="Toggle dark and light theme">
          {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}{theme === 'dark' ? 'Light' : 'Dark'}
        </button>
      </div>
    </header>
  );
}
