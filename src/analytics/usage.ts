import type { RecordUsage, Usage } from './schema';

const preference = 'lew:usage:off';
const lastOpen = 'lew:usage:last-open';

export function createUsageClient(browser?: Window) {
  const navigator = browser?.navigator as (Navigator & { globalPrivacyControl?: boolean }) | undefined;
  const available = !!browser && !navigator?.webdriver && !navigator?.globalPrivacyControl && navigator?.doNotTrack !== '1';
  let storageFailed = false;

  function enabled() {
    try {
      return available && !storageFailed && browser?.localStorage.getItem(preference) !== '1';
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
      }
      storageFailed = false;
    } catch {
      storageFailed = true;
    }
  }

  // A bookmarked testing URL opts the browser out before even the landing event.
  if (browser && new URLSearchParams(browser.location.search).get('analytics') === 'off') setEnabled(false);

  function record(event: Usage['event'], mode: Usage['mode']) {
    if (!browser || !enabled()) return;
    try {
      const day = new Date().toISOString().slice(0, 10);
      const key = `lew:usage:${mode}:${event}`;
      // One milestone per tab, mode and UTC day, including across reloads and StrictMode remounts.
      if (browser.sessionStorage.getItem(key) === day) return;
      browser.sessionStorage.setItem(key, day);
      const screen = browser.innerWidth < 1024 ? 'compact' : 'wide';
      void browser.fetch('/lew/api/usage', {
        method: 'POST', credentials: 'omit', redirect: 'error', referrerPolicy: 'origin',
        keepalive: true, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event, mode, screen }),
      }).catch(() => undefined);
      if (event === 'workspace_opened') {
        const previous = browser.localStorage.getItem(lastOpen);
        browser.localStorage.setItem(lastOpen, day);
        if (previous && previous < day) record('returning_browser', mode);
      }
    } catch {
      // Blocked storage or a failed request must never interrupt an edit or a cloud save.
    }
  }

  return { available, enabled, setEnabled, record };
}

export const usage = createUsageClient(
  typeof window !== 'undefined' && import.meta.env.PROD && import.meta.env.BASE_URL === '/lew/' ? window : undefined,
);
export const publicUsage: RecordUsage = event => usage.record(event, 'public');
export const guestUsage: RecordUsage = event => usage.record(event, 'guest');
export const accountUsage: RecordUsage = event => usage.record(event, 'account');
