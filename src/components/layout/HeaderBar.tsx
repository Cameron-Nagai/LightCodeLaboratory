import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, Copy, Ellipsis, FileDown, FileJson, Library, Menu, Moon, Plus, Redo2, Sun, Trash2, Undo2, X } from 'lucide-react';
import { hint, ToolbarHint } from '../common/ToolbarHint';
import { HeaderMenu } from './HeaderMenu';
import { usePhoneLayout } from './usePhoneLayout';
import { DiagramExportItems, type DiagramActions } from '../diagram/DiagramDownloads';
import './header.css';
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

export function HeaderBar({ onOpenLibrary, accountControls, diagramActions, validation }: {
  onOpenLibrary: () => void;
  accountControls?: ReactNode;
  diagramActions?: DiagramActions;
  validation?: ReactNode;
}) {
  const phone = usePhoneLayout();
  const [menuOpen, setMenuOpen] = useState(false);
  const projects = useAppStore((state) => state.projects);
  const activeProjectId = useAppStore((state) => state.activeProjectId);
  const libraries = useAppStore((state) => state.libraries);
  const theme = useAppStore((state) => state.theme);
  const unitSystem = useAppStore((state) => state.unitSystem);
  const setActiveProject = useAppStore((state) => state.setActiveProject);
  const createProject = useAppStore((state) => state.createProject);
  const duplicateProject = useAppStore((state) => state.duplicateProject);
  const deleteProject = useAppStore((state) => state.deleteProject);
  const exportProjectJson = useAppStore((state) => state.exportProjectJson);
  const importProjectJson = useAppStore((state) => state.importProjectJson);
  const recordUsage = useAppStore(state => state.recordUsage);
  const setTheme = useAppStore((state) => state.setTheme);
  const setUnitSystem = useAppStore((state) => state.setUnitSystem);
  const setWireStandard = useAppStore(state => state.setWireStandard);
  const canUndo = useAppStore((state) => state.canUndo);
  const canRedo = useAppStore((state) => state.canRedo);
  const undo = useAppStore((state) => state.undo);
  const redo = useAppStore((state) => state.redo);
  const fileInput = useRef<HTMLInputElement>(null);
  const projectSpace = useRef<HTMLDivElement>(null);
  const projectTools = useRef<HTMLDivElement>(null);
  const [inline, setInline] = useState(false);
  useLayoutEffect(() => {
    const space = projectSpace.current!, tools = projectTools.current!;
    const measure = () => {
      // Cap the group at the selector and actions' combined width on wide screens.
      space.style.setProperty('--actions-width', `${tools.offsetWidth}px`);
      // Reserve a readable project name and the gap before the actions.
      setInline(!phone && space.clientWidth >= tools.offsetWidth + 132);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(space);
    observer.observe(tools);
    measure();
    return () => observer.disconnect();
  }, [phone]);
  const [exporting, setExporting] = useState<string>();
  const [exportError, setExportError] = useState<string>();

  const activeProject = projects.find((project) => project.id === activeProjectId);
  const metricWire = activeProject?.assumptions.wireStandard === 'metric';

  const backupJson = () => {
    if (!activeProject) return;
    const json = exportProjectJson(activeProject.id);
    if (!json) return;
    downloadTextFile(exportFileName(activeProject.name, 'json'), json, 'application/json');
    recordUsage('backup_exported');
  };

  const runExport = async (kind: 'client-pdf' | 'installer-pdf' | 'bom-pdf' | 'bom-csv' | 'patch-csv' | 'wled-json' | 'patch-txt' | 'backup-json') => {
    if (!activeProject || exporting) return;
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
      if (kind === 'client-pdf') recordUsage('proposal_exported');
      else if (kind === 'installer-pdf') recordUsage('installer_pdf_exported');
      else if (kind === 'bom-pdf' || kind === 'bom-csv') recordUsage('bom_exported');
      else recordUsage('patch_exported');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown export error';
      setExportError(message);
      console.error('Export failed', error);
    } finally {
      setExporting(undefined);
    }
  };

  const buttonClass = 'header-tool';
  const projectActions = (compact: boolean) => <>
    <button type="button" {...hint('New project', 'Start a blank plan without changing the current project.')} onClick={() => createProject()}><Plus size={15} />New Project</button>
    <button type="button" aria-label="Duplicate project" {...hint('Duplicate project', 'Create an independent copy with the same hardware, wiring and layout.')} disabled={!activeProject} onClick={() => activeProject && duplicateProject(activeProject.id)}>
      <Copy size={15} />{compact ? 'Duplicate' : 'Duplicate project'}
    </button>
    <button type="button" {...hint('Import backup', 'Open a project backup saved from this workspace.')} onClick={() => fileInput.current?.click()}><FileJson size={15} />Import Backup</button>
    {!compact && <hr />}
    <button type="button" aria-label="Delete project" {...hint('Delete project', 'Remove the active project after confirmation.')} className="text-red-600 dark:text-red-400" disabled={!activeProject} onClick={() => {
      if (activeProject && window.confirm(`Delete project "${activeProject.name}"?`)) deleteProject(activeProject.id);
    }}><Trash2 size={15} />{!compact && 'Delete project'}</button>
  </>;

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

  const editTools = <>
    <div role="group" aria-label="Edit history" className="flex shrink-0 items-center sm:border-l sm:border-slate-200 sm:pl-1 dark:sm:border-slate-700">
      <button type="button" className={buttonClass} disabled={!canUndo} onClick={undo} aria-label="Undo" aria-keyshortcuts="Control+Z Meta+Z" {...hint('Undo', 'Reverse the last edit · Ctrl/Cmd+Z')}><Undo2 size={14} />{phone && 'Undo'}</button>
      <button type="button" className={buttonClass} disabled={!canRedo} onClick={redo} aria-label="Redo" aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z" {...hint('Redo', 'Restore the last undone edit · Ctrl/Cmd+Shift+Z')}><Redo2 size={14} />{phone && 'Redo'}</button>
    </div>
    <div className="header-divider hidden sm:block" />
    <button type="button" className={buttonClass} {...hint('Hardware library', 'Browse products or add custom hardware for your projects.')} aria-label="Library" onClick={() => { setMenuOpen(false); onOpenLibrary(); }}><Library size={16} /><span className={phone ? '' : 'hidden sm:inline'}>Library</span></button>
  </>;

  return (
    <header className="workspace-header" onKeyDown={event => { if (event.key === 'Escape' && !event.defaultPrevented) setMenuOpen(false); }}>
      <ToolbarHint />
      {phone ? <button type="button" aria-label="Workspace tools" aria-controls="workspace-tools" aria-expanded={menuOpen}
        className="header-tool" onClick={() => setMenuOpen(!menuOpen)}>{menuOpen ? <X size={21} /> : <Menu size={21} />}</button>
        : <div className="flex items-center gap-2.5 xl:mr-3" title={`LightCode Labs · LED Engineering Workspace V${version.trim()}`}>
        <div className="grid size-8 place-items-center rounded-lg bg-sky-600 text-sm font-bold text-white">LC</div>
        <div className="hidden sm:block lg:hidden min-[1120px]:block">
          <h1 className="text-sm font-semibold leading-tight">LightCode Labs</h1>
          <p className="hidden items-center gap-2 text-[9px] tracking-wider text-slate-500 min-[1510px]:flex dark:text-slate-400">
            LED ENGINEERING WORKSPACE
            <span className="font-mono font-semibold text-sky-700 dark:text-sky-400">V{version.trim()}</span>
          </p>
        </div>
      </div>}

      <div className="header-project">
      <div ref={projectSpace} className="relative flex min-w-0 flex-auto items-center gap-1 lg:w-[calc(18rem+0.25rem+var(--actions-width,0px))]">
      <label className="sr-only" htmlFor="project-selector">Active project</label>
      <div className="relative flex min-w-0 flex-1 items-center rounded-lg border border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-950/60">
        <select id="project-selector" title={activeProject?.name} className="h-8 min-w-0 flex-1 appearance-none truncate rounded-l-lg bg-transparent pl-2.5 pr-6 text-xs font-semibold dark:[color-scheme:dark]" value={activeProjectId ?? ''} onChange={(event) => setActiveProject(event.target.value || undefined)}>
          {projects.length === 0 && <option value="">No projects</option>}
          {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
        </select>
        <ChevronDown aria-hidden="true" size={14} className={`pointer-events-none absolute text-slate-400 ${inline ? 'right-2' : 'right-10'}`} />
        {!inline && <>
          <span className="header-divider !mx-0" />
          <HeaderMenu label="Project actions" trigger={<Ellipsis size={16} />}>{projectActions(false)}</HeaderMenu>
        </>}
      </div>
      <div ref={projectTools} className={`project-tools ${inline ? '' : 'invisible absolute right-0'}`}>
        {projectActions(true)}
      </div>
      </div>
      {phone ? validation : editTools}
      <HeaderMenu label="Export" className="header-export" disabled={!activeProject || Boolean(exporting || diagramActions?.busy)} wide
        trigger={phone ? <FileDown size={20} /> : <><FileDown size={15} />{exporting || diagramActions?.busy ? 'Exporting…' : 'Export'}<ChevronDown size={13} /></>}>
        {diagramActions && <>
          <DiagramExportItems actions={diagramActions} />
          <hr />
          <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">Project</div>
        </>}
        {exportItems.map(item => (
          <button key={item.kind} type="button" onClick={() => void runExport(item.kind)}>{item.label}</button>
        ))}
      </HeaderMenu>
      </div>
      {exportError && <span role="alert" className="order-last basis-full text-xs text-red-600 dark:text-red-400">Export failed: {exportError}</span>}
      <input ref={fileInput} type="file" accept="application/json,.json" className="hidden" onChange={(event) => {
        void importFile(event.target.files?.[0], importProjectJson);
        event.currentTarget.value = '';
      }} />

      {phone && menuOpen && <button type="button" aria-label="Close workspace tools" className="fixed inset-0 z-30 bg-slate-950/50" onClick={() => setMenuOpen(false)} />}
      <div id="workspace-tools" className="header-utilities" data-open={menuOpen}>
        {phone && <>
          <div className="flex w-full items-center justify-between text-sm font-semibold">
            LightCode Labs <span className="text-xs font-normal text-slate-500">V{version.trim()}</span>
            <button type="button" className="header-tool" aria-label="Done" onClick={() => setMenuOpen(false)}><X size={20} /></button>
          </div>
          {editTools}
        </>}
        <div role="group" aria-label="Length" className="header-setting">
          <span>Length</span>
          <div>
            {(['imperial', 'metric'] as const).map(unit => {
              const label = unit === 'imperial' ? 'Feet' : 'Meters';
              return <button key={unit} type="button" aria-label={label} aria-pressed={unitSystem === unit}
                {...hint(label, 'Changes displayed lengths across the workspace without resizing cables or changing wire gauges.')}
                onClick={() => { if (unitSystem !== unit) setUnitSystem(unit); }}>
                <span className="hidden sm:inline">{label}</span><span className="sm:hidden">{unit === 'imperial' ? 'ft' : 'm'}</span>
              </button>;
            })}
          </div>
        </div>
        {activeProject && <div role="group" aria-label="Wire gauge" className="header-setting">
          <span>Wire gauge</span>
          <div>
            <button type="button" aria-pressed={!metricWire} {...hint('American Wire Gauge', 'Size automatic wires in AWG for this project. Manual wire sizes stay fixed.')}
              onClick={() => { if (metricWire) setWireStandard(activeProject.id, 'awg'); }}>AWG</button>
            <button type="button" aria-pressed={metricWire} {...hint('Metric wire sizes', 'Recalculate automatic sizes in mm² using flexible copper at 20 °C. Manual sizes stay fixed.')}
              onClick={() => { if (!metricWire) setWireStandard(activeProject.id, 'metric'); }}>mm²</button>
          </div>
        </div>}
        <span className="header-divider hidden sm:block" />
        <FeedbackButton className={buttonClass} />
        <button type="button" className={buttonClass} onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-label="Toggle dark and light theme" {...hint('Theme', `Switch to the ${theme === 'dark' ? 'light' : 'dark'} theme.`)}>
          {theme === 'dark' ? <Sun size={16} className="hidden sm:block" /> : <Moon size={16} className="hidden sm:block" />}
          Theme
        </button>
        {accountControls}
      </div>
    </header>
  );
}
