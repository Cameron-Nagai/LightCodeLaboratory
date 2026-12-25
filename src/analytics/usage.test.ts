import { afterEach, describe, expect, it, vi } from 'vitest';
import { createUsageClient } from './usage';

function storage() {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => items.set(key, value),
    removeItem: (key: string) => items.delete(key),
  };
}

function browser(search = '', navigator = {}) {
  return {
    location: { search, hash: '#private-link' }, innerWidth: 480, navigator,
    sessionStorage: storage(), localStorage: storage(),
    fetch: vi.fn(async (_url: string, _init: RequestInit) => new Response(null, { status: 204 })),
  };
}

describe('product usage', () => {
  afterEach(() => vi.useRealTimers());

  it('counts once across reloads, without passing identifiers, and detects a later day locally', () => {
    vi.useFakeTimers();
    vi.setSystemTime('2026-12-24T19:00:00Z');
    const tab = browser('?guest=1&unrelated=private');
    const open = () => createUsageClient(tab as unknown as Window).record('workspace_opened', 'guest');
    open();
    open();
    expect(tab.fetch).toHaveBeenCalledTimes(1);
    const [url, init] = tab.fetch.mock.calls[0];
    expect(url).toBe('/lew/api/usage');
    expect(init).toMatchObject({ credentials: 'omit', referrerPolicy: 'origin', keepalive: true });
    expect(JSON.parse(String(init.body))).toEqual({ event: 'workspace_opened', mode: 'guest', screen: 'compact' });
    vi.advanceTimersByTime(86_400_000);
    open();
    open();
    expect(tab.fetch.mock.calls.map(([, req]) => JSON.parse(String(req.body)).event))
      .toEqual(['workspace_opened', 'workspace_opened', 'returning_browser']);
  });

  it('persists testing opt-out before the first event and respects browser privacy signals', () => {
    const tab = browser('?analytics=off');
    createUsageClient(tab as unknown as Window).record('landing_viewed', 'public');
    tab.location.search = '';
    const next = createUsageClient(tab as unknown as Window);
    next.record('workspace_opened', 'account');
    expect(tab.fetch).not.toHaveBeenCalled();
    next.setEnabled(true);
    next.record('project_created', 'account');
    expect(tab.fetch).toHaveBeenCalledTimes(1);
    for (const signal of [{ webdriver: true }, { doNotTrack: '1' }, { globalPrivacyControl: true }]) {
      const other = browser('', signal);
      createUsageClient(other as unknown as Window).record('landing_viewed', 'public');
      expect(other.fetch).not.toHaveBeenCalled();
    }
  });

  it('never blocks work or attempts tracking when storage is inaccessible', () => {
    const tab = browser();
    Object.defineProperty(tab, 'localStorage', { get() { throw new Error('denied'); } });
    createUsageClient(tab as unknown as Window).record('strip_added', 'guest');
    expect(tab.fetch).not.toHaveBeenCalled();
  });
});
