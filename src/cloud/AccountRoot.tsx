import { useEffect, useMemo, useRef, useState } from 'react';
import { Cloud, CloudOff, CloudUpload, Copy, History, LogOut, RefreshCw, Save, Share2, UserRound, X } from 'lucide-react';
import { SignInButton, SignUpButton, useAuth, useClerk, useUser } from '@clerk/react';
import App from '../App';
import { guestUsage, usage } from '../analytics/usage';
import { HeaderMenu } from '../components/layout/HeaderMenu';
import { LegalLinks } from '../components/common/LegalLinks';
import { TermsGate } from '../components/common/TermsGate';
import { createSeedLibraries } from '../data/seedLibraries';
import { memoryRepository } from '../data/repository';
import { SharingContext } from '../sharing/links';
import { SharedLinksDialog } from '../sharing/ShareDialog';
import { AppStoreContext, createAppStore, guestStore, openGuestProject, type AppStore } from '../store/useAppStore';
import { createWorkspaceSync, fetchWorkspace, WorkspaceSyncError, type WorkspaceSync, type WorkspaceSyncState } from './sync';
import { WorkspaceBackups } from './WorkspaceBackups';
import { WorkspaceLanding } from './WorkspaceLanding';

const buttonClass = 'inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800';

function LoadingScreen({ children }: { children: React.ReactNode }) {
  return <main className="flex min-h-screen items-center justify-center bg-white p-6 text-sm text-slate-600 dark:bg-slate-950 dark:text-slate-300">{children}</main>;
}

function GuestSavePrompt({ close }: { close: () => void }) {
  const clerk = useClerk();
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  return (
    <dialog
      ref={dialog}
      className="w-[min(30rem,calc(100vw-1.5rem))] rounded-xl border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-950/60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
      onClose={close}
    >
      <div className="flex items-center gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
        <Save size={18} className="text-sky-600 dark:text-sky-400" />
        <h2 className="mr-auto font-semibold">Save your work</h2>
        <button type="button" className={buttonClass} onClick={close} aria-label="Close"><X size={14} />Close</button>
      </div>
      <div className="grid gap-3 p-4 text-sm text-slate-600 dark:text-slate-300">
        <p>Your projects are already <strong>auto-saved in this browser</strong>, so you can close this tab and pick up where you left off on this device.</p>
        <ul className="list-disc space-y-1 pl-5 text-xs text-slate-500 dark:text-slate-400">
          <li>Local saves exist only in this browser, on this device.</li>
          <li>They are lost if browser or site data is cleared.</li>
          <li>There are no cloud backups or version history without an account.</li>
        </ul>
        <p>Create a free account to save your projects to the cloud: access them from any device, with automatic backups and version history. Your existing local projects can be copied into your account after you sign in.</p>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded-md bg-sky-600 px-4 py-2 text-sm font-bold text-white shadow-sm hover:bg-sky-500"
            onClick={() => { guestUsage('signup_selected'); close(); clerk.openSignUp(); }}
          >
            Create free account
          </button>
          <button type="button" className={buttonClass} onClick={() => { guestUsage('signin_selected'); close(); clerk.openSignIn(); }}>Sign in</button>
          <button type="button" className={`${buttonClass} ml-auto`} onClick={close}>Continue without an account</button>
        </div>
        <p className="text-xs text-slate-500 dark:text-slate-400">Review our <LegalLinks /> before creating an account.</p>
      </div>
    </dialog>
  );
}

function SignedOutControls() {
  const [savePromptOpen, setSavePromptOpen] = useState(false);
  return <>
    <button
      type="button"
      className="header-tool"
      aria-label="Save"
      title="Your work is auto-saved in this browser. Create a free account to save it to the cloud."
      onClick={() => setSavePromptOpen(true)}
    >
      <Save size={16} /><span className="hidden sm:inline">Save</span>
    </button>
    <HeaderMenu label="Guest account" className="header-account" trigger={<UserRound size={16} />}>
      <p className="px-3 py-2 leading-5">Guest workspace · Projects are stored only on this device.</p>
      <hr />
      <SignInButton mode="modal"><button type="button" onClick={() => guestUsage('signin_selected')}>Sign in</button></SignInButton>
      <SignUpButton mode="modal"><button type="button" onClick={() => guestUsage('signup_selected')}>Create account</button></SignUpButton>
    </HeaderMenu>
    {savePromptOpen && <GuestSavePrompt close={() => setSavePromptOpen(false)} />}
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

  return <details>
    <summary><Copy size={14} />Copy local project</summary>
    <div className="p-2">
      <label className="grid gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
        Copy local project into this private account
        <select className="min-w-0 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-950" value={selected} onChange={(event) => setSelected(event.target.value)}>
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

function SyncStatusPill({ state, save }: { state: WorkspaceSyncState; save?: () => void }) {
  const saved = state.phase === 'saved' && !state.dirty;
  const tone = state.phase === 'error' || state.phase === 'conflict'
    ? 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200'
    : state.phase === 'saving'
      ? 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200'
      : saved
        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200'
        : 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200';
  const text = state.phase === 'dirty' && save ? 'Save now' : statusText(state);
  const clickable = state.phase === 'dirty' && save;
  const style = `inline-flex h-8 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium ${tone} ${state.phase === 'error' || state.conflict ? '' : 'sm:w-24'}`;
  if (clickable) return <button type="button" className={style} onClick={save} aria-label="Save now" title="Unsaved changes · Save now">
    <CloudUpload size={15} /><span className="max-sm:sr-only">{text}</span>
  </button>;
  return (
    <span aria-live="polite" title={saved ? 'Changes auto-saved' : text} className={style}>
      {state.phase === 'saving' ? <RefreshCw size={15} className="animate-spin" />
        : state.phase === 'error' || state.phase === 'conflict' ? <CloudOff size={15} />
          : saved ? <Cloud size={15} />
            : <CloudUpload size={15} />}
      <span className={saved || state.phase === 'saving' ? 'max-sm:sr-only' : ''}>{text}</span>
    </span>
  );
}

function ReadyWorkspace({ store, revision, userId, sessionId }: { store: AppStore; revision: number; userId: string; sessionId: string }) {
  const auth = useAuth();
  const clerk = useClerk();
  const { user } = useUser();
  const [sync, setSync] = useState<WorkspaceSync>();
  const [syncState, setSyncState] = useState<WorkspaceSyncState>({ phase: 'saved', dirty: false, conflict: false });
  const [backupsOpen, setBackupsOpen] = useState(false);
  const [linksOpen, setLinksOpen] = useState(false);
  const sharing = useMemo(() => import.meta.env.BASE_URL === '/lew/' ? { userId, getToken: auth.getToken } : undefined,
    [userId, auth.getToken]);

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
    <span className="header-divider" />
    <SyncStatusPill state={syncState} save={sync && !syncState.conflict ? () => sync.saveNow() : undefined} />
    {syncState.error && (
      <span role="alert" className="max-w-80 break-words text-[11px] text-red-600 dark:text-red-400">
        {syncState.error}
      </span>
    )}
    {syncState.phase === 'error' && <button type="button" className="header-tool" disabled={!sync || syncState.conflict} onClick={() => sync?.saveNow()}>
      <Save size={14} />Retry save
    </button>}
    <HeaderMenu label="Account and backups" className="header-account" wide
      trigger={user?.firstName?.[0]?.toUpperCase() ?? email?.[0]?.toUpperCase() ?? <UserRound size={16} />}>
      <p className="break-all px-3 py-2 font-semibold">{email}</p>
      <hr />
      <button type="button" onClick={() => clerk.openUserProfile()}><UserRound size={14} />Account</button>
      <button type="button" disabled={!sync} onClick={() => setBackupsOpen(true)}><History size={14} />Backups</button>
      {sharing && <button type="button" onClick={() => setLinksOpen(true)}><Share2 size={14} />Shared diagrams</button>}
      <CopyLocalProject store={store} />
      <hr />
      <button type="button" disabled={saving} title={saving ? 'Wait for the current save to finish' : undefined} onClick={signOut}><LogOut size={14} />Sign out</button>
    </HeaderMenu>
  </>;

  return <AppStoreContext.Provider value={store}>
    <SharingContext.Provider value={{ account: sharing }}>
      <App accountControls={controls} />
    </SharingContext.Provider>
    {linksOpen && sharing && <SharedLinksDialog account={sharing} close={() => setLinksOpen(false)} />}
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
      const store = createAppStore(repository, usage.workspace('account'));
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

function GuestWorkspace() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    // Consume the landing action only after terms acceptance, once per navigation.
    const url = new URL(window.location.href);
    const start = url.searchParams.get('start');
    if (url.searchParams.get('guest') === '1' && (start === 'design' || start === 'example')) {
      url.searchParams.delete('start');
      window.history.replaceState(window.history.state, '', url);
      openGuestProject(guestStore.getState(), start);
    }
    setReady(true);
  }, []);
  return ready ? <App accountControls={<SignedOutControls />} /> : null;
}

export function AccountRoot() {
  const auth = useAuth();
  const clerk = useClerk();
  useEffect(() => { if (auth.isLoaded && auth.isSignedIn) guestStore.getState().clearHistory(); }, [auth.isLoaded, auth.isSignedIn]);
  if (!auth.isLoaded) return <LoadingScreen>Loading account…</LoadingScreen>;
  if (!auth.isSignedIn) {
    const guest = new URLSearchParams(window.location.search).get('guest') === '1';
    if (import.meta.env.BASE_URL === '/lew/' && !guest) return <WorkspaceLanding />;
    return <TermsGate key="guest">
      <SharingContext.Provider value={{ signIn: import.meta.env.BASE_URL === '/lew/' ? () => clerk.openSignIn() : undefined }}>
        <GuestWorkspace />
      </SharingContext.Provider>
    </TermsGate>;
  }
  if (!auth.userId || !auth.sessionId) return <LoadingScreen>Loading account…</LoadingScreen>;
  return <TermsGate key={`${auth.userId}:${auth.sessionId}`} userId={auth.userId} onExit={() => void auth.signOut()}>
    <AccountWorkspace userId={auth.userId} sessionId={auth.sessionId} />
  </TermsGate>;
}
