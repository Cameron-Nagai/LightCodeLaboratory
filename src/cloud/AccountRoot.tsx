import { useEffect, useState } from 'react';
import { CloudOff, Copy, History, RefreshCw, Save, UserRound } from 'lucide-react';
import { SignInButton, SignUpButton, useAuth, useClerk, useUser } from '@clerk/react';
import App from '../App';
import { createSeedLibraries } from '../data/seedLibraries';
import { memoryRepository } from '../data/repository';
import { AppStoreContext, createAppStore, guestStore, type AppStore } from '../store/useAppStore';
import { createWorkspaceSync, fetchWorkspace, WorkspaceSyncError, type WorkspaceSync, type WorkspaceSyncState } from './sync';
import { WorkspaceBackups } from './WorkspaceBackups';

const buttonClass = 'inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800';

function LoadingScreen({ children }: { children: React.ReactNode }) {
  return <main className="flex min-h-screen items-center justify-center bg-white p-6 text-sm text-slate-600 dark:bg-slate-950 dark:text-slate-300">{children}</main>;
}

function SignedOutControls() {
  return <>
    <span className="hidden max-w-52 text-[11px] text-slate-500 xl:inline dark:text-slate-400">Projects are currently stored only on this device.</span>
    <SignInButton mode="modal"><button type="button" className={buttonClass}>Sign in</button></SignInButton>
    <SignUpButton mode="modal"><button type="button" className={buttonClass}>Create account</button></SignUpButton>
  </>;
}

function CopyLocalProject({ store }: { store: AppStore }) {
  const [selected, setSelected] = useState('');
  const guestProjects = guestStore.getState().projects;
  if (guestProjects.length === 0) return null;

  const copy = () => {
    const json = guestStore.getState().exportProjectJson(selected);
    if (!json) return;
    let result = store.getState().importProjectJson(json);
    if (result.confirmation) {
      if (!window.confirm(result.confirmation)) return;
      result = store.getState().importProjectJson(json, true);
    }
    if (!result.success) window.alert(`Copy failed: ${result.error}`);
  };

  return <details className="relative">
    <summary className={`${buttonClass} cursor-pointer list-none`}><Copy size={14} />Copy local</summary>
    <div className="fixed inset-x-3 top-20 z-50 mx-auto max-w-sm rounded-lg border border-slate-200 bg-white p-3 shadow-xl sm:absolute sm:inset-x-auto sm:top-auto sm:right-0 sm:mx-0 sm:mt-1 sm:w-80 dark:border-slate-700 dark:bg-slate-900">
      <label className="grid gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
        Copy local project into this private account
        <select className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-950" value={selected} onChange={(event) => setSelected(event.target.value)}>
          <option value="">Choose a project…</option>
          {guestProjects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
        </select>
      </label>
      <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">Imports the selected project and its full library backup. The local guest copy remains unchanged.</p>
      <button type="button" className={`${buttonClass} mt-3`} disabled={!selected} onClick={copy}>Copy selected project</button>
    </div>
  </details>;
}

function statusText(state: WorkspaceSyncState): string {
  if (state.phase === 'saving') return 'Saving…';
  if (state.phase === 'dirty') return 'Unsaved changes';
  if (state.phase === 'error') return 'Save failed';
  if (state.phase === 'conflict') return 'Sync conflict';
  return 'Saved';
}

function ReadyWorkspace({ store, revision, userId, sessionId }: { store: AppStore; revision: number; userId: string; sessionId: string }) {
  const auth = useAuth();
  const clerk = useClerk();
  const { user } = useUser();
  const [sync, setSync] = useState<WorkspaceSync>();
  const [syncState, setSyncState] = useState<WorkspaceSyncState>({ phase: 'saved', dirty: false, conflict: false });
  const [backupsOpen, setBackupsOpen] = useState(false);

  useEffect(() => {
    const instance = createWorkspaceSync({
      store,
      userId,
      initialRevision: revision,
      getToken: () => auth.getToken(),
    });
    setSync(instance);
    setSyncState(instance.getState());
    const unsubscribe = instance.subscribe(() => setSyncState(instance.getState()));
    return () => {
      unsubscribe();
      instance.destroy();
    };
  }, [store, userId, sessionId, revision]);

  const saving = syncState.phase === 'saving';
  const signOut = () => {
    if (saving) return;
    if (syncState.dirty && !window.confirm('You have unsaved workspace changes. Sign out anyway?')) return;
    void auth.signOut();
  };
  const email = user?.primaryEmailAddress?.emailAddress;

  const controls = <>
    {syncState.error ? (
      <span role="alert" className="max-w-80 break-words text-[11px] text-red-600 dark:text-red-400">
        {syncState.error}
      </span>
    ) : (
      <span className="max-w-40 truncate text-[11px] text-slate-500 dark:text-slate-400" title={statusText(syncState)}>
        {statusText(syncState)}
      </span>
    )}
    <button type="button" className={buttonClass} disabled={!sync || saving || syncState.phase === 'saved' || syncState.conflict} onClick={() => sync?.saveNow()}>
      <Save size={14} />{syncState.phase === 'error' ? 'Retry save' : 'Save now'}
    </button>
    <button type="button" className={buttonClass} disabled={!sync} onClick={() => setBackupsOpen(true)}><History size={14} />Backups</button>
    <CopyLocalProject store={store} />
    <span className="hidden max-w-44 truncate text-xs text-slate-500 lg:inline dark:text-slate-400" title={email}>{email}</span>
    <button type="button" className={buttonClass} onClick={() => clerk.openUserProfile()}><UserRound size={14} />Account</button>
    <button type="button" className={buttonClass} disabled={saving} title={saving ? 'Wait for the current save to finish' : undefined} onClick={signOut}>Sign out</button>
  </>;

  return <AppStoreContext.Provider value={store}>
    <App accountControls={controls} />
    {backupsOpen && sync && <WorkspaceBackups
      store={store}
      sync={sync}
      syncState={syncState}
      userId={userId}
      sessionId={sessionId}
      getToken={() => auth.getToken()}
      close={() => setBackupsOpen(false)}
    />}
  </AppStoreContext.Provider>;
}

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; attempt: number; accessDenied: boolean }
  | { status: 'ready'; store: AppStore; revision: number };

function AccountWorkspace({ userId, sessionId }: { userId: string; sessionId: string }) {
  const auth = useAuth();
  const clerk = useClerk();
  const [attempt, setAttempt] = useState(0);
  const [load, setLoad] = useState<LoadState>({ status: 'loading' });

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    setLoad({ status: 'loading' });
    void fetchWorkspace(userId, () => auth.getToken(), fetch, controller.signal).then((result) => {
      const workspace = result.workspace;
      const repository = memoryRepository({
        projects: workspace?.projects ?? [],
        libraries: workspace?.libraries ?? createSeedLibraries(),
        prefs: {
          theme: workspace?.theme ?? 'dark',
          unitSystem: workspace?.unitSystem ?? 'imperial',
          activeProjectId: workspace?.activeProjectId,
        },
      });
      const store = createAppStore(repository);
      if (!cancelled) setLoad({ status: 'ready', store, revision: result.revision });
    }).catch((error) => {
      if (!cancelled) setLoad({ status: 'error', attempt, accessDenied: error instanceof WorkspaceSyncError && error.status === 403 });
    });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [userId, sessionId, attempt]);

  if (load.status === 'loading') return <LoadingScreen>Loading your private workspace…</LoadingScreen>;
  if (load.status === 'error') {
    return <LoadingScreen>
      <div className="max-w-md rounded-xl border border-slate-200 p-6 text-center dark:border-slate-800">
        <CloudOff className="mx-auto mb-3 text-slate-400" size={32} />
        <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Workspace could not be loaded</h1>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
          {load.accessDenied
            ? 'Your account needs attention before the workspace can be loaded. Confirm that your primary email is verified in account settings, then retry. Nothing here can overwrite the remote workspace.'
            : 'Your remote workspace was not read, so nothing here can overwrite it.'}
        </p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          {load.accessDenied && <button type="button" className={buttonClass} onClick={() => clerk.openUserProfile()}><UserRound size={14} />Open account settings</button>}
          <button type="button" className={buttonClass} onClick={() => setAttempt((value) => value + 1)}><RefreshCw size={14} />Retry</button>
          <button type="button" className={buttonClass} onClick={() => void auth.signOut()}>Sign out</button>
        </div>
      </div>
    </LoadingScreen>;
  }
  return <ReadyWorkspace key={`${userId}:${sessionId}`} store={load.store} revision={load.revision} userId={userId} sessionId={sessionId} />;
}

export function AccountRoot() {
  const auth = useAuth();
  if (!auth.isLoaded) return <LoadingScreen>Loading account…</LoadingScreen>;
  if (!auth.isSignedIn) return <App accountControls={<SignedOutControls />} />;
  if (!auth.userId || !auth.sessionId) return <LoadingScreen>Loading account…</LoadingScreen>;
  return <AccountWorkspace key={`${auth.userId}:${auth.sessionId}`} userId={auth.userId} sessionId={auth.sessionId} />;
}
