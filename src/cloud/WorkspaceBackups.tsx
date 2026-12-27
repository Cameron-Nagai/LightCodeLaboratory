import { useEffect, useRef, useState } from 'react';
import { Download, FileUp, History, RotateCcw, X } from 'lucide-react';
import { ExportPreview, type ExportRequest } from '../components/ExportPreview';
import { textFile } from '../export/csvExport';
import type { AppStore } from '../store/useAppStore';
import type { Project } from '../types/models';
import {
  byteLength,
  MAX_WORKSPACE_BACKUP_FILE_BYTES,
  MAX_WORKSPACE_BACKUP_WORKSPACE_BYTES,
  parseWorkspaceBackup,
  projectRecoveryBackup,
  serializeWorkspaceBackup,
  workspaceByteLength,
} from './backup';
import type { Workspace, WorkspaceHistoryVersion } from './schema';
import { fetchWorkspaceHistoryList, fetchWorkspaceHistoryRevision, workspaceSnapshot, type WorkspaceSync, type WorkspaceSyncState } from './sync';

const buttonClass = 'inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800';
const inputClass = 'w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-950';

interface Preview {
  workspace: Workspace;
  label: string;
  fingerprint: string;
}

interface Props {
  store: AppStore;
  sync: WorkspaceSync;
  syncState: WorkspaceSyncState;
  userId: string;
  sessionId: string;
  getToken: () => Promise<string | null>;
  close: () => void;
}

function fingerprint(store: AppStore): string {
  return JSON.stringify(workspaceSnapshot(store.getState()));
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function workspaceRestoreBlocked(syncState: WorkspaceSyncState, currentFingerprint: string, candidateFingerprint: string): string | undefined {
  if (syncState.conflict) return 'Resolve the sync conflict before restoring. Export the current workspace first if needed.';
  if (syncState.phase === 'saving') return 'Wait for the current save to finish before restoring.';
  if (syncState.dirty) return 'Wait until current edits are saved before restoring.';
  if (currentFingerprint !== candidateFingerprint) return 'The workspace changed after this preview was loaded. Reload the snapshot before restoring.';
  return undefined;
}

export function WorkspaceBackups({ store, sync, syncState, userId, sessionId, getToken, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [versions, setVersions] = useState<WorkspaceHistoryVersion[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [message, setMessage] = useState<string>();
  const [error, setError] = useState<string>();
  const [preview, setPreview] = useState<Preview>();
  const [download, setDownload] = useState<ExportRequest>();
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  const getTokenRef = useRef(getToken);
  getTokenRef.current = getToken;

  useEffect(() => {
    const controller = new AbortController();
    setLoadingHistory(true);
    fetchWorkspaceHistoryList(userId, getTokenRef.current, fetch, controller.signal)
      .then((rows) => {
        if (!controller.signal.aborted) setVersions(rows);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('Cloud version history could not be loaded. Local backup export still works.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingHistory(false);
      });
    return () => controller.abort();
  }, [userId, sessionId]);

  const currentWorkspace = workspaceSnapshot(store.getState());
  const currentBytes = workspaceByteLength(currentWorkspace);

  const exportCurrent = () => {
    try {
      const createdAt = new Date().toISOString();
      const text = serializeWorkspaceBackup(workspaceSnapshot(store.getState()), createdAt);
      setDownload({
        title: 'Full workspace backup', format: 'JSON',
        description: 'Contains all projects and the shared hardware library, including private notes, prices and unsynced local changes.',
        generate: () => textFile(`lightcode-workspace-${createdAt.replace(/[:.]/g, '-')}.json`, text, 'application/json'),
        downloaded: () => setMessage(`Downloaded full workspace backup (${formatBytes(byteLength(text))}), including any unsynced local changes.`),
      });
      setMessage(undefined);
      setError(undefined);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Workspace backup could not be created');
      setMessage(undefined);
    }
  };

  const blockedReason = (candidate: Preview): string | undefined => workspaceRestoreBlocked(syncState, fingerprint(store), candidate.fingerprint);

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    const before = fingerprint(store);
    setBusy(true);
    setError(undefined);
    setMessage(undefined);
    setPreview(undefined);
    try {
      if (file.size > MAX_WORKSPACE_BACKUP_FILE_BYTES) throw new Error('Workspace backup file exceeds 1.6 MB');
      const text = await file.text();
      const workspace = parseWorkspaceBackup(text);
      if (fingerprint(store) !== before) {
        setError('The workspace changed while the backup file was being read. No data was restored; choose the file again to preview it.');
        return;
      }
      setPreview({ workspace, label: file.name, fingerprint: before });
      setSelectedProjectId('');
      setMessage(`Loaded backup preview with ${workspace.projects.length} project${workspace.projects.length === 1 ? '' : 's'}.`);
    } catch (caught) {
      setPreview(undefined);
      setError(caught instanceof Error ? caught.message : 'Backup could not be read');
    } finally {
      setBusy(false);
    }
  };

  const loadVersion = async (version: WorkspaceHistoryVersion) => {
    const before = fingerprint(store);
    setBusy(true);
    setError(undefined);
    setMessage(undefined);
    setPreview(undefined);
    try {
      const result = await fetchWorkspaceHistoryRevision(userId, version.revision, getToken);
      if (!result.workspace) throw new Error('Snapshot is empty');
      if (fingerprint(store) !== before) {
        setError('The workspace changed while the snapshot was loading. No data was restored; load the snapshot again before using it.');
        return;
      }
      setPreview({
        workspace: result.workspace,
        label: `Cloud revision ${version.revision}`,
        fingerprint: before,
      });
      setSelectedProjectId('');
      setMessage(`Loaded cloud revision ${version.revision} with ${result.workspace.projects.length} project${result.workspace.projects.length === 1 ? '' : 's'}.`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Snapshot could not be loaded');
    } finally {
      setBusy(false);
    }
  };

  const restoreWorkspace = () => {
    if (!preview) return;
    const blocked = blockedReason(preview);
    if (blocked) {
      setError(blocked);
      return;
    }
    const count = preview.workspace.projects.length;
    const confirmed = window.confirm(
      `Restore the entire workspace from ${preview.label}? This replaces the current ${store.getState().projects.length} project${store.getState().projects.length === 1 ? '' : 's'} with ${count} backup project${count === 1 ? '' : 's'} and replaces the shared library, theme, units, and active project selection. The previous cloud state is archived when this restore saves.`,
    );
    if (!confirmed) return;
    if (blockedReason(preview)) {
      setError('The workspace changed before the restore was confirmed. Reload the preview and try again.');
      return;
    }
    store.getState().restoreWorkspace(preview.workspace);
    sync.saveNow();
    setMessage('Workspace restored locally. Saving through the normal revision-checked sync has started.');
    setError(undefined);
    setPreview(undefined);
  };

  const recoverProject = () => {
    if (!preview) return;
    const project = preview.workspace.projects.find((candidate) => candidate.id === selectedProjectId);
    if (!project) {
      setError('Choose a project to recover.');
      return;
    }
    const blocked = blockedReason(preview);
    if (blocked) {
      setError(blocked);
      return;
    }
    let json: string;
    try {
      json = projectRecoveryBackup(project, preview.workspace.libraries, preview.workspace.unitSystem);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Project cannot be recovered from this snapshot');
      return;
    }
    const confirmed = window.confirm(
      `Recover project "${project.name}" from ${preview.label}? This imports 1 project and the snapshot's full shared library backup. Conflicting shared library entries may replace current shared entries after confirmation, and units may be set to the snapshot units (${preview.workspace.unitSystem}); theme and other preferences are not changed.`,
    );
    if (!confirmed) return;
    if (blockedReason(preview)) {
      setError('The workspace changed before recovery was confirmed. Reload the preview and try again.');
      return;
    }
    let result = store.getState().importProjectJson(json);
    if (result.confirmation) {
      if (!window.confirm(result.confirmation)) return;
      result = store.getState().importProjectJson(json, true);
    }
    if (!result.success) {
      setError(`Project recovery failed: ${result.error}`);
      return;
    }
    sync.saveNow();
    setMessage(`Recovered project "${project.name}". Saving through the normal sync has started.`);
    setError(undefined);
    setPreview(undefined);
  };

  return (
    <dialog
      ref={dialog}
      className="w-[min(52rem,calc(100vw-1.5rem))] max-h-[88vh] rounded-xl border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-950/60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
      onClose={event => { if (event.target === dialog.current) close(); }}
    >
      <div className="flex max-h-[88vh] flex-col">
        <div className="flex items-center gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <History size={18} className="text-sky-600 dark:text-sky-400" />
          <div className="mr-auto">
            <h2 className="font-semibold">Workspace backups and recovery</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">Downloads never include provider identity or authentication tokens.</p>
          </div>
          <button type="button" className={buttonClass} onClick={close} aria-label="Close backups"><X size={14} />Close</button>
        </div>

        <div className="grid flex-1 gap-4 overflow-y-auto p-4 md:grid-cols-2">
          <section className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
            <h3 className="font-medium">Current workspace</h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {currentWorkspace.projects.length} project{currentWorkspace.projects.length === 1 ? '' : 's'} · {formatBytes(currentBytes)} compact workspace
            </p>
            {currentBytes > MAX_WORKSPACE_BACKUP_WORKSPACE_BYTES && (
              <p className="mt-2 rounded bg-amber-50 px-2 py-1 text-xs text-amber-800 dark:bg-amber-950 dark:text-amber-200">
                This workspace is over the 1.5 MB cloud save limit. You can download it, but reducing it is required before cloud restore/save can succeed.
              </p>
            )}
            <button type="button" aria-haspopup="dialog" className={`${buttonClass} mt-3`} onClick={exportCurrent}><Download size={14} />Preview &amp; download full workspace JSON</button>
            {download && <ExportPreview request={download} close={() => setDownload(undefined)} />}

            <h3 className="mt-5 font-medium">Restore from a backup file</h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">The file is validated locally first. Nothing is imported automatically.</p>
            <input ref={fileInput} type="file" accept="application/json,.json" className="hidden" onChange={(event) => {
              void readFile(event.target.files?.[0]);
              event.currentTarget.value = '';
            }} />
            <button type="button" className={`${buttonClass} mt-3`} disabled={busy} onClick={() => fileInput.current?.click()}><FileUp size={14} />Choose backup file</button>
          </section>

          <section className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
            <h3 className="font-medium">Cloud version history</h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">The last 10 saved versions plus daily recovery points for the past week.</p>
            {loadingHistory ? <p className="mt-3 text-sm text-slate-500">Loading history…</p> : versions.length === 0 ? (
              <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">No archived versions yet. Versions appear after a saved workspace is replaced by a newer save.</p>
            ) : (
              <ol className="mt-3 grid max-h-64 gap-2 overflow-y-auto pr-1">
                {versions.map((version) => (
                  <li key={version.revision}>
                    <button type="button" className="w-full rounded-md border border-slate-200 px-2 py-2 text-left text-xs hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800" disabled={busy} onClick={() => void loadVersion(version)}>
                      <span className="font-medium">Revision {version.revision}</span>
                      <span className="block text-slate-500 dark:text-slate-400">Saved {version.saved_at} · archived {version.archived_at}</span>
                    </button>
                  </li>
                ))}
              </ol>
            )}
          </section>

          {(message || error || syncState.error) && (
            <div className="md:col-span-2">
              {syncState.error && <p role="alert" className="mb-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-200">Sync status: {syncState.error}</p>}
              {message && <p className="rounded-md bg-sky-50 px-3 py-2 text-sm text-sky-800 dark:bg-sky-950 dark:text-sky-200">{message}</p>}
              {error && <p role="alert" className="mt-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-200">{error}</p>}
            </div>
          )}

          {preview && (
            <section className="rounded-lg border border-sky-200 bg-sky-50/50 p-3 md:col-span-2 dark:border-sky-900 dark:bg-sky-950/30">
              <h3 className="font-medium">Preview: {preview.label}</h3>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                {preview.workspace.projects.length} project{preview.workspace.projects.length === 1 ? '' : 's'} · theme {preview.workspace.theme} · units {preview.workspace.unitSystem}
              </p>
              <ul className="mt-2 max-h-24 overflow-y-auto rounded-md border border-sky-100 bg-white/70 px-2 py-1 text-xs text-slate-600 dark:border-sky-900 dark:bg-slate-950/50 dark:text-slate-300">
                {preview.workspace.projects.map((project) => <li key={project.id}>{project.name}</li>)}
              </ul>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Full restore replaces shared libraries and preferences. The prior cloud state is archived when the restore saves; no remote overwrite happens until normal revision-checked sync succeeds.
              </p>
              <div className="mt-3 grid gap-3 md:grid-cols-[1fr_auto_auto] md:items-end">
                <label className="grid gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
                  Project recovery
                  <select className={inputClass} value={selectedProjectId} onChange={(event) => setSelectedProjectId(event.target.value)}>
                    <option value="">Choose a project…</option>
                    {preview.workspace.projects.map((project: Project) => <option key={project.id} value={project.id}>{project.name}</option>)}
                  </select>
                </label>
                <button type="button" className={buttonClass} disabled={!selectedProjectId || busy} onClick={recoverProject}><RotateCcw size={14} />Recover selected project</button>
                <button type="button" className={buttonClass} disabled={busy} onClick={restoreWorkspace}><RotateCcw size={14} />Restore entire workspace</button>
              </div>
            </section>
          )}
        </div>
      </div>
    </dialog>
  );
}
