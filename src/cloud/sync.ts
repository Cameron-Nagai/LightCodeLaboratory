import { stripCount } from '../analytics/designEdits';
import { isExampleProject } from '../data/exampleProject';
import type { AppState, AppStore } from '../store/useAppStore';
import { workspaceHistoryListSchema, workspaceSchema, type Workspace, type WorkspaceHistoryVersion, type WorkspaceReadResponse } from './schema';

export type WorkspaceSyncPhase = 'saved' | 'dirty' | 'saving' | 'error' | 'conflict';

export interface WorkspaceSyncState {
  phase: WorkspaceSyncPhase;
  dirty: boolean;
  conflict: boolean;
  error?: string;
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
type GetToken = () => Promise<string | null>;
type Listener = () => void;

export interface WorkspaceSync {
  getState(): WorkspaceSyncState;
  subscribe(listener: Listener): () => void;
  saveNow(): void;
  destroy(): void;
}

export class WorkspaceSyncError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

export function workspaceSnapshot(state: AppState): Workspace {
  return {
    projects: state.projects,
    libraries: state.libraries,
    theme: state.theme,
    unitSystem: state.unitSystem,
    ...(state.activeProjectId ? { activeProjectId: state.activeProjectId } : {}),
  };
}

function sameSnapshot(a: Workspace, b: Workspace): boolean {
  return a.projects === b.projects
    && a.libraries === b.libraries
    && a.theme === b.theme
    && a.unitSystem === b.unitSystem
    && a.activeProjectId === b.activeProjectId;
}

function relevantChanged(a: AppState, b: AppState): boolean {
  return a.projects !== b.projects
    || a.libraries !== b.libraries
    || a.theme !== b.theme
    || a.unitSystem !== b.unitSystem
    || a.activeProjectId !== b.activeProjectId;
}

async function requestWorkspace(userId: string, getToken: GetToken, init: RequestInit, fetcher: FetchLike, suffix = ''): Promise<Response> {
  const token = await getToken();
  if (init.signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
  if (!token) throw new WorkspaceSyncError('Not authenticated', 401);
  if (suffix !== '' && suffix !== '?history=list' && !/^\?history=[1-9]\d*$/.test(suffix)) throw new WorkspaceSyncError('Invalid workspace history request');
  return fetcher(`${import.meta.env.BASE_URL}api/workspace${suffix}`, {
    ...init,
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    headers: {
      ...(init.headers ?? {}),
      Authorization: `Bearer ${token}`,
      'X-Workspace-User': userId,
    },
  });
}

export async function fetchWorkspace(userId: string, getToken: GetToken, fetcher: FetchLike = fetch, signal?: AbortSignal): Promise<WorkspaceReadResponse> {
  const response = await requestWorkspace(userId, getToken, { method: 'GET', signal }, fetcher);
  if (!response.ok) throw new WorkspaceSyncError('Workspace could not be loaded', response.status);
  const body: unknown = await response.json();
  if (typeof body !== 'object' || body === null || !('revision' in body) || typeof body.revision !== 'number') {
    throw new WorkspaceSyncError('Workspace could not be loaded');
  }
  const encoded = body as { revision: number; workspace?: unknown };
  if (!Number.isSafeInteger(encoded.revision) || encoded.revision < 0) throw new WorkspaceSyncError('Workspace could not be loaded');
  if (encoded.workspace === null && encoded.revision === 0) return { revision: 0, workspace: null };
  if (encoded.revision === 0 || encoded.workspace == null) throw new WorkspaceSyncError('Workspace could not be loaded');
  return { revision: encoded.revision, workspace: workspaceSchema.parse(encoded.workspace) as Workspace };
}


export async function fetchWorkspaceHistoryList(userId: string, getToken: GetToken, fetcher: FetchLike = fetch, signal?: AbortSignal): Promise<WorkspaceHistoryVersion[]> {
  const response = await requestWorkspace(userId, getToken, { method: 'GET', signal }, fetcher, '?history=list');
  if (!response.ok) throw new WorkspaceSyncError('Workspace history could not be loaded', response.status);
  try {
    return workspaceHistoryListSchema.parse(await response.json()).versions;
  } catch {
    throw new WorkspaceSyncError('Workspace history could not be loaded');
  }
}

export async function fetchWorkspaceHistoryRevision(userId: string, revision: number, getToken: GetToken, fetcher: FetchLike = fetch, signal?: AbortSignal): Promise<WorkspaceReadResponse> {
  if (!Number.isSafeInteger(revision) || revision < 1) throw new WorkspaceSyncError('Workspace snapshot could not be loaded');
  const response = await requestWorkspace(userId, getToken, { method: 'GET', signal }, fetcher, `?history=${revision}`);
  if (!response.ok) throw new WorkspaceSyncError('Workspace snapshot could not be loaded', response.status);
  const body: unknown = await response.json();
  if (typeof body !== 'object' || body === null || !('revision' in body) || body.revision !== revision || !('workspace' in body) || body.workspace == null) {
    throw new WorkspaceSyncError('Workspace snapshot could not be loaded');
  }
  try {
    return { revision, workspace: workspaceSchema.parse(body.workspace) as Workspace };
  } catch {
    throw new WorkspaceSyncError('Workspace snapshot could not be loaded');
  }
}

export function createWorkspaceSync({
  store,
  userId,
  getToken,
  initialRevision,
  fetcher = fetch,
  debounceMs = 1000,
}: {
  store: AppStore;
  userId: string;
  getToken: GetToken;
  initialRevision: number;
  fetcher?: FetchLike;
  debounceMs?: number;
}): WorkspaceSync {
  let revision = initialRevision;
  let phase: WorkspaceSyncPhase = 'saved';
  let dirty = false;
  let conflict = false;
  let error: string | undefined;
  let saving = false;
  let destroyed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let saveGeneration = 0;
  let activeAbort: AbortController | undefined;
  const listeners = new Set<Listener>();

  const state = (): WorkspaceSyncState => ({ phase, dirty, conflict, error });
  const notify = () => listeners.forEach((listener) => listener());
  const setPhase = (next: WorkspaceSyncPhase, nextError?: string) => {
    phase = next;
    error = nextError;
    notify();
  };
  const clearTimer = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  const schedule = () => {
    if (destroyed || conflict) return;
    clearTimer();
    timer = setTimeout(() => void flush(), debounceMs);
  };

  async function flush(): Promise<void> {
    if (destroyed || conflict || saving || !dirty) return;
    clearTimer();
    saving = true;
    const generation = ++saveGeneration;
    const controller = new AbortController();
    activeAbort = controller;
    const savedSnapshot = workspaceSnapshot(store.getState());
    const savedRevision = revision;
    setPhase('saving');
    try {
      const response = await requestWorkspace(userId, getToken, {
        method: 'PUT',
        signal: controller.signal,
        body: JSON.stringify({ revision: savedRevision, workspace: savedSnapshot }),
        headers: { 'Content-Type': 'application/json' },
      }, fetcher);
      if (response.status === 409) {
        conflict = true;
        clearTimer();
        setPhase('conflict', 'This workspace changed elsewhere. Export a JSON backup before reloading; automatic saving is stopped.');
        return;
      }
      if (response.status === 413) throw new WorkspaceSyncError('Workspace exceeds 1.5 MB. Export projects before reducing its size.', 413);
      if (response.status === 401 || response.status === 403) throw new WorkspaceSyncError('Sign-in needs attention. Export a JSON backup before signing in again.', response.status);
      if (!response.ok) throw new WorkspaceSyncError('Workspace could not be saved', response.status);
      const body: unknown = await response.json();
      if (typeof body !== 'object' || body === null || !('revision' in body) || typeof body.revision !== 'number' || body.revision !== savedRevision + 1) {
        throw new WorkspaceSyncError('Workspace could not be saved');
      }
      if (destroyed || generation !== saveGeneration) return;
      revision = body.revision;
      store.getState().recordUsage('cloud_saved');
      if (revision === 1) store.getState().recordUsage('first_cloud_save');
      if (savedSnapshot.projects.filter(project => !isExampleProject(project) && stripCount(project)).length > 1) {
        store.getState().recordUsage('multi_project_save');
      }
      if (sameSnapshot(workspaceSnapshot(store.getState()), savedSnapshot)) {
        dirty = false;
        setPhase('saved');
      } else {
        dirty = true;
        setPhase('dirty');
        schedule();
      }
    } catch (caught) {
      if (destroyed || generation !== saveGeneration || controller.signal.aborted) return;
      dirty = true;
      const message = caught instanceof WorkspaceSyncError ? caught.message : 'Workspace could not be saved';
      setPhase('error', message);
    } finally {
      if (generation === saveGeneration) {
        saving = false;
        activeAbort = undefined;
      }
    }
  }

  const unsubscribeStore = store.subscribe((next, previous) => {
    if (destroyed || conflict || !relevantChanged(next, previous)) return;
    dirty = true;
    if (!saving) setPhase('dirty');
    schedule();
  });

  const beforeUnload = (event: BeforeUnloadEvent) => {
    if (!dirty) return;
    event.preventDefault();
    event.returnValue = '';
  };
  if (typeof window !== 'undefined') window.addEventListener('beforeunload', beforeUnload);

  return {
    getState: state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    saveNow() {
      if (conflict || destroyed) return;
      schedule();
      void flush();
    },
    destroy() {
      destroyed = true;
      saveGeneration += 1;
      clearTimer();
      activeAbort?.abort();
      unsubscribeStore();
      listeners.clear();
      if (typeof window !== 'undefined') window.removeEventListener('beforeunload', beforeUnload);
    },
  };
}
