import { useSyncExternalStore } from 'react';
import { usage } from './usage';

export function UsageToggle() {
  const enabled = useSyncExternalStore(usage.subscribe, usage.enabled, () => false);
  if (!usage.available) return null;

  return <button type="button" aria-pressed={enabled} className="whitespace-nowrap text-xs underline underline-offset-2 hover:no-underline"
    title="Count feature usage without project details or user IDs. Turn off to exclude this browser from product counts."
    onClick={() => usage.setEnabled(!enabled)}>
    Anonymous usage stats: {enabled ? 'On' : 'Off'}
  </button>;
}
