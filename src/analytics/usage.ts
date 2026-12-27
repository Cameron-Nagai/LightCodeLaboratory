import { createWorkspaceUsage, progressKey } from './designs';
import type { RecordUsage, Usage } from './schema';

const preference = 'lew:usage:off';
const lastOpen = 'lew:usage:last-open';

export function createUsageClient(browser?: Window) {
  const navigator = browser?.navigator as (Navigator & { globalPrivacyControl?: boolean }) | undefined;
  const available = !!browser && !navigator?.webdriver && !navigator?.globalPrivacyControl && navigator?.doNotTrack !== '1';
  let storageFailed = false;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach(listener => listener());

  function subscribe(listener: () => void) {
    listeners.add(listener);
    browser?.addEventListener('storage', listener);
    return () => {
      listeners.delete(listener);
      browser?.removeEventListener('storage', listener);
    };
  }

  function enabled() {
    try {
      return available && !storageFailed && browser?.localStorage.getItem(preference) !== '1'
        && !!browser?.sessionStorage;
    } catch {
      return false;
    }
  }

  function setEnabled(value: boolean) {
    if (!browser || (value && !available)) return;
    try {
      if (value) browser.localStorage.removeItem(preference);
      else {
        browser.localStorage.setItem(preference, '1');
        browser.localStorage.removeItem(lastOpen);
        browser.localStorage.removeItem(progressKey);
      }
      storageFailed = false;
    } catch {
      storageFailed = true;
    }
    notify();
  }

  // A bookmarked testing URL opts the browser out before even the landing event.
  if (browser && new URLSearchParams(browser.location.search).get('analytics') === 'off') setEnabled(false);
  if (browser && !available) {
    try {
      browser.localStorage.removeItem(lastOpen);
      browser.localStorage.removeItem(progressKey);
    } catch {
      // Browser privacy controls may also disable storage.
    }
  }

  function send(event: Usage['event'], mode: Usage['mode']) {
    if (!browser || !enabled()) return;
    const screen = browser.innerWidth < 1024 ? 'compact' : 'wide';
    void browser.fetch('/lew/api/usage', {
      method: 'POST', credentials: 'omit', redirect: 'error', referrerPolicy: 'origin',
      keepalive: true, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event, mode, screen }),
    }).catch(() => undefined);
  }

  function record(event: Usage['event'], mode: Usage['mode']) {
    if (!browser || !enabled()) return;
    try {
      const day = new Date().toISOString().slice(0, 10);
      const key = `lew:usage:${mode}:${event}`;
      // One milestone per tab, mode and UTC day, including across reloads and StrictMode remounts.
      if (browser.sessionStorage.getItem(key) === day) return;
      browser.sessionStorage.setItem(key, day);
      send(event, mode);
      if (event === 'workspace_opened') {
        const previous = browser.localStorage.getItem(lastOpen);
        browser.localStorage.setItem(lastOpen, day);
        if (previous && previous < day) record('returning_browser', mode);
      }
    } catch {
      // Blocked storage or a failed request must never interrupt an edit or a cloud save.
    }
  }

  function workspace(mode: 'guest' | 'account') {
    if (!browser || !available) return;
    return createWorkspaceUsage(browser, {
      enabled, notify, record: event => record(event, mode), send: event => send(event, mode),
    });
  }

  return { available, enabled, setEnabled, subscribe, record, workspace };
}

export const usage = createUsageClient(
  typeof window !== 'undefined' && import.meta.env.PROD && import.meta.env.BASE_URL === '/lew/' ? window : undefined,
);
export const publicUsage: RecordUsage = event => usage.record(event, 'public');
export const guestUsage: RecordUsage = event => usage.record(event, 'guest');
export const accountUsage: RecordUsage = event => usage.record(event, 'account');
