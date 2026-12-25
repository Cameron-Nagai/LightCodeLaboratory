import { useEffect, useState } from 'react';
import { usage } from './usage';

export function UsageToggle() {
  const [enabled, setEnabled] = useState(usage.enabled);
  useEffect(() => {
    const refresh = () => setEnabled(usage.enabled());
    window.addEventListener('storage', refresh);
    return () => window.removeEventListener('storage', refresh);
  }, []);
  if (!usage.available) return null;

  return <button type="button" aria-pressed={enabled} className="whitespace-nowrap text-xs underline underline-offset-2 hover:no-underline"
    title="Count feature usage without project details or user IDs. Turn off to exclude this browser from product counts."
    onClick={() => {
      usage.setEnabled(!enabled);
      setEnabled(usage.enabled());
    }}>
    Anonymous usage stats: {enabled ? 'On' : 'Off'}
  </button>;
}
