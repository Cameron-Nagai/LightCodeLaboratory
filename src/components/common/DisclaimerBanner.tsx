import { AlertTriangle } from 'lucide-react';

export function DisclaimerBanner() {
  return (
    <div className="flex items-center justify-center gap-2 border-b border-amber-300/40 bg-amber-50 px-3 py-1 text-center text-xs font-medium text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/40 dark:text-amber-200">
      <AlertTriangle size={13} aria-hidden="true" />
      <span>Estimates for planning only. Verify against manufacturer datasheets and local electrical code before installation.</span>
    </div>
  );
}
