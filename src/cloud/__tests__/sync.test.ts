import { describe, expect, it, vi } from 'vitest';
import { memoryRepository } from '../../data/repository';
import { createSeedLibraries } from '../../data/seedLibraries';
import { createAppStore, guestStore } from '../../store/useAppStore';
import { distroProduct, testProject } from '../../engine/__tests__/helpers';
import { createWorkspaceSync, fetchWorkspace, fetchWorkspaceHistoryList, fetchWorkspaceHistoryRevision } from '../sync';

function jsonResponse(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}

function accountStore() {
  return createAppStore(memoryRepository({
    projects: [testProject()],
    libraries: createSeedLibraries(),
    prefs: { theme: 'dark', unitSystem: 'imperial', activeProjectId: 'project-1' },
  }));
}

function token() {
  return Promise.resolve('session-token');
}

describe('workspace sync', () => {
  it('does not write the initial blank/loaded workspace', async () => {
    const store = accountStore();
    const fetcher = vi.fn(async () => jsonResponse({ revision: 1 }));
    const sync = createWorkspaceSync({ store, userId: 'user-a', getToken: token, initialRevision: 3, fetcher, debounceMs: 5 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetcher).not.toHaveBeenCalled();
    sync.destroy();
  });

  it('coalesces edits during an in-flight save and uses the acknowledged revision', async () => {
    const store = accountStore();
    const bodies: { revision: number; workspace: { projects: { name: string }[] } }[] = [];
    let finishFirst: (() => void) | undefined;
    const fetcher = vi.fn((_input: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      if (bodies.length === 1) {
        return new Promise<Response>((resolve) => { finishFirst = () => resolve(jsonResponse({ revision: 4 })); });
      }
      return Promise.resolve(jsonResponse({ revision: 5 }));
    });
    const sync = createWorkspaceSync({ store, userId: 'user-a', getToken: token, initialRevision: 3, fetcher, debounceMs: 1 });
    store.getState().updateProject('project-1', { name: 'First edit' });
    await vi.waitFor(() => expect(bodies).toHaveLength(1));
    store.getState().updateProject('project-1', { name: 'Latest edit' });
    finishFirst!();
    await vi.waitFor(() => expect(bodies).toHaveLength(2));
    await vi.waitFor(() => expect(sync.getState().phase).toBe('saved'));
    expect(bodies[0].revision).toBe(3);
    expect(bodies[0].workspace.projects[0].name).toBe('First edit');
    expect(bodies[1].revision).toBe(4);
    expect(bodies[1].workspace.projects[0].name).toBe('Latest edit');
    expect(fetcher).toHaveBeenCalledTimes(2);
    const init = fetcher.mock.calls[0][1];
    expect(fetcher.mock.calls[0][0]).toBe('/api/workspace');
    expect(init?.credentials).toBe('omit');
    expect(init?.cache).toBe('no-store');
    expect(init?.redirect).toBe('error');
    expect((init?.headers as Record<string, string>)['X-Workspace-User']).toBe('user-a');
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer session-token');
    sync.destroy();
  });

  it('keeps edits dirty after failure and retries manually', async () => {
    const store = accountStore();
    const fetcher = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ error: 'no' }, 500))
      .mockResolvedValueOnce(jsonResponse({ revision: 2 }));
    const sync = createWorkspaceSync({ store, userId: 'user-a', getToken: token, initialRevision: 1, fetcher, debounceMs: 1 });
    store.getState().updateProject('project-1', { name: 'Needs retry' });
    await vi.waitFor(() => expect(sync.getState().phase).toBe('error'));
    expect(sync.getState().dirty).toBe(true);
    sync.saveNow();
    await vi.waitFor(() => expect(sync.getState().phase).toBe('saved'));
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(sync.getState().dirty).toBe(false);
    sync.destroy();
  });

  it('stops automatic writes after a conflict and does not overwrite remotely', async () => {
    const store = accountStore();
    const fetcher = vi.fn(async () => jsonResponse({ error: 'conflict' }, 409));
    const sync = createWorkspaceSync({ store, userId: 'user-a', getToken: token, initialRevision: 1, fetcher, debounceMs: 1 });
    store.getState().updateProject('project-1', { name: 'Conflicted edit' });
    await vi.waitFor(() => expect(sync.getState().phase).toBe('conflict'));
    store.getState().updateProject('project-1', { name: 'Must not auto overwrite' });
    await new Promise((resolve) => setTimeout(resolve, 15));
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(sync.getState().dirty).toBe(true);
    expect(sync.getState().error).toContain('Export a JSON backup');
    sync.destroy();
  });


  it('rejects malformed non-empty read responses instead of treating them as a new workspace', async () => {
    await expect(fetchWorkspace('user-a', token, async () => jsonResponse({ revision: 4, workspace: null }))).rejects.toThrow('Workspace could not be loaded');
    const nonemptyWorkspace = {
      projects: [testProject()],
      libraries: createSeedLibraries(),
      theme: 'dark',
      unitSystem: 'imperial',
    };
    await expect(fetchWorkspace('user-a', token, async () => jsonResponse({ revision: 0, workspace: nonemptyWorkspace }))).rejects.toThrow('Workspace could not be loaded');
    await expect(fetchWorkspace('user-a', token, async () => jsonResponse({ revision: 1.5, workspace: nonemptyWorkspace }))).rejects.toThrow('Workspace could not be loaded');
  });

  it('rejects a mismatched acknowledgement without advancing the revision', async () => {
    const store = accountStore();
    const bodies: { revision: number }[] = [];
    const fetcher = vi.fn((_input: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return Promise.resolve(jsonResponse({ revision: bodies.length === 1 ? 3 : 2 }));
    });
    const sync = createWorkspaceSync({ store, userId: 'user-a', getToken: token, initialRevision: 1, fetcher, debounceMs: 1 });
    store.getState().updateProject('project-1', { name: 'Bad ack' });
    await vi.waitFor(() => expect(sync.getState().phase).toBe('error'));
    expect(sync.getState().dirty).toBe(true);
    sync.saveNow();
    await vi.waitFor(() => expect(sync.getState().phase).toBe('saved'));
    expect(bodies.map((body) => body.revision)).toEqual([1, 1]);
    sync.destroy();
  });

  it('does not send a save when the account is switched while the token is being resolved', async () => {
    const store = accountStore();
    let resolveToken: ((value: string) => void) | undefined;
    const slowToken = () => new Promise<string | null>((resolve) => { resolveToken = resolve; });
    const fetcher = vi.fn(async () => jsonResponse({ revision: 2 }));
    const sync = createWorkspaceSync({ store, userId: 'user-a', getToken: slowToken, initialRevision: 1, fetcher, debounceMs: 1 });
    store.getState().updateProject('project-1', { name: 'Switching accounts' });
    await new Promise((resolve) => setTimeout(resolve, 5));
    sync.destroy();
    resolveToken?.('late-token');
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('uses actionable errors for oversized and unauthorized saves', async () => {
    const store = accountStore();
    const fetcher = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ error: 'too large' }, 413));
    const sync = createWorkspaceSync({ store, userId: 'user-a', getToken: token, initialRevision: 1, fetcher, debounceMs: 1 });
    store.getState().updateProject('project-1', { name: 'Too large' });
    await vi.waitFor(() => { expect(sync.getState().error).toBe('Workspace exceeds 1.5 MB. Export projects before reducing its size.'); });
    sync.destroy();

    const secondStore = accountStore();
    const unauthorized = createWorkspaceSync({
      store: secondStore,
      userId: 'user-a',
      getToken: token,
      initialRevision: 1,
      fetcher: vi.fn(async () => jsonResponse({ error: 'denied' }, 403)),
      debounceMs: 1,
    });
    secondStore.getState().updateProject('project-1', { name: 'Unauthorized' });
    await vi.waitFor(() => { expect(unauthorized.getState().error).toBe('Sign-in needs attention. Export a JSON backup before signing in again.'); });
    unauthorized.destroy();
  });

  it('keeps account mutations out of the guest store', async () => {
    const before = guestStore.getState().projects;
    const store = accountStore();
    store.getState().updateProject('project-1', { name: 'Private account edit' });
    expect(guestStore.getState().projects).toBe(before);
    expect(guestStore.getState().projects.some((project) => project.name === 'Private account edit')).toBe(false);
  });

  it('fetches owner history list and detail through fixed authenticated endpoints', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetcher = vi.fn(async (input: string, init?: RequestInit) => {
      calls.push({ url: input, init });
      if (input.endsWith('?history=list')) return jsonResponse({ versions: [{ revision: 2, saved_at: '2026-01-01 00:00:00', archived_at: '2026-01-02 00:00:00' }] });
      return jsonResponse({
        revision: 2,
        workspace: {
          projects: [testProject()],
          libraries: createSeedLibraries(),
          theme: 'dark',
          unitSystem: 'imperial',
          activeProjectId: 'project-1',
        },
      });
    });
    const list = await fetchWorkspaceHistoryList('user-a', token, fetcher);
    expect(list).toEqual([{ revision: 2, saved_at: '2026-01-01 00:00:00', archived_at: '2026-01-02 00:00:00' }]);
    const detail = await fetchWorkspaceHistoryRevision('user-a', 2, token, fetcher);
    expect(detail.revision).toBe(2);
    expect(detail.workspace?.projects).toHaveLength(1);
    expect(calls.map((call) => call.url)).toEqual(['/api/workspace?history=list', '/api/workspace?history=2']);
    expect(calls.every((call) => call.init?.credentials === 'omit' && call.init?.cache === 'no-store')).toBe(true);
    expect((calls[0].init?.headers as Record<string, string>)['X-Workspace-User']).toBe('user-a');
  });

  it('rejects malformed history responses fail closed', async () => {
    await expect(fetchWorkspaceHistoryList('user-a', token, async () => jsonResponse({ versions: [{ revision: 0, saved_at: 'x', archived_at: 'y' }] }))).rejects.toThrow('Workspace history could not be loaded');
    await expect(fetchWorkspaceHistoryRevision('user-a', 2, token, async () => jsonResponse({ revision: 2, workspace: null }))).rejects.toThrow('Workspace snapshot could not be loaded');
  });

  it('autosaves undo and redo as normal forward revisions without serializing history', async () => {
    const store = accountStore();
    const bodies: { revision: number; workspace: { projects: { name: string }[] } }[] = [];
    const fetcher = vi.fn((_input: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { revision: number; workspace: { projects: { name: string }[] } };
      bodies.push(body);
      return Promise.resolve(jsonResponse({ revision: body.revision + 1 }));
    });
    const sync = createWorkspaceSync({ store, userId: 'user-a', getToken: token, initialRevision: 3, fetcher, debounceMs: 1 });
    try {
      const original = store.getState().projects[0].name;
      store.getState().updateProject('project-1', { name: 'Updated through history' });
      await vi.waitFor(() => expect(bodies).toHaveLength(1));
      store.getState().undo();
      await vi.waitFor(() => expect(bodies).toHaveLength(2));
      store.getState().redo();
      await vi.waitFor(() => expect(bodies).toHaveLength(3));
      await vi.waitFor(() => expect(sync.getState().phase).toBe('saved'));
      expect(bodies.map((body) => body.revision)).toEqual([3, 4, 5]);
      expect(bodies.map((body) => body.workspace.projects[0].name)).toEqual(['Updated through history', original, 'Updated through history']);
      for (const body of bodies) {
        expect(body.workspace).not.toHaveProperty('canUndo');
        expect(body.workspace).not.toHaveProperty('canRedo');
        expect(body.workspace).not.toHaveProperty('history');
      }
    } finally {
      sync.destroy();
    }
  });

  it('syncs a custom distro only through the owning account workspace store', async () => {
    const storeA = accountStore();
    const storeB = accountStore();
    const bodiesA: { workspace: { libraries: { distros: { id: string; name: string }[] } } }[] = [];
    const fetcherA = vi.fn((_input: string, init?: RequestInit) => {
      bodiesA.push(JSON.parse(String(init?.body)));
      return Promise.resolve(jsonResponse({ revision: 2 }));
    });
    const fetcherB = vi.fn(async () => jsonResponse({ revision: 2 }));
    const syncA = createWorkspaceSync({ store: storeA, userId: 'user-a', getToken: token, initialRevision: 1, fetcher: fetcherA, debounceMs: 1 });
    const syncB = createWorkspaceSync({ store: storeB, userId: 'user-b', getToken: token, initialRevision: 1, fetcher: fetcherB, debounceMs: 1 });
    try {
      const custom = distroProduct({ id: 'custom-distro-private', name: 'Private Account Board', isCustom: true });
      storeA.getState().upsertDistro(custom);
      await vi.waitFor(() => expect(bodiesA).toHaveLength(1));
      await vi.waitFor(() => expect(syncA.getState().phase).toBe('saved'));

      const init = fetcherA.mock.calls[0][1];
      expect((init?.headers as Record<string, string>)['X-Workspace-User']).toBe('user-a');
      expect(bodiesA[0].workspace.libraries.distros).toContainEqual(expect.objectContaining({ id: custom.id, name: custom.name }));
      expect(storeA.getState().libraries.distros).toContainEqual(custom);
      expect(fetcherB).not.toHaveBeenCalled();
      expect(storeB.getState().libraries.distros.some((product) => product.id === custom.id)).toBe(false);
      expect(guestStore.getState().libraries.distros.some((product) => product.id === custom.id)).toBe(false);
    } finally {
      syncA.destroy();
      syncB.destroy();
    }
  });
});
