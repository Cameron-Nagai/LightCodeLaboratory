import { useState, type ReactNode } from 'react';
import { UsageToggle } from '../../analytics/UsageToggle';
import { legalEffectiveDate, termsChanges, termsVersion } from '../../cloud/legalVersion';
import { privacyUrl, termsUrl } from './LegalLinks';
import { usePhoneLayout } from '../layout/usePhoneLayout';

interface TermsGateProps {
  children: ReactNode;
  userId?: string;
  onExit?: () => void;
}

export function TermsGate({ children, userId, onExit }: TermsGateProps) {
  const phone = usePhoneLayout();
  const key = `lew:terms:${userId ? `account:${userId}` : 'guest'}`;
  const [acceptedVersion, setAcceptedVersion] = useState<string | undefined>(() => {
    try {
      const record = JSON.parse(localStorage.getItem(key) ?? 'null');
      if (typeof record?.version === 'string' && typeof record.acceptedAt === 'string' && Number.isFinite(Date.parse(record.acceptedAt))) {
        return record.version;
      }
    } catch {
      return undefined;
    }
  });
  const [checked, setChecked] = useState(false);
  if (acceptedVersion === termsVersion) return <>{children}</>;

  function accept() {
    if (!checked) return;
    try {
      localStorage.setItem(key, JSON.stringify({ version: termsVersion, acceptedAt: new Date().toISOString() }));
    } catch {
      // Storage may be blocked; acceptance then lasts only until this view unmounts.
    }
    setAcceptedVersion(termsVersion);
  }

  const link = 'text-sky-300 underline underline-offset-4 hover:text-white';
  return (
    <main className={`grid place-items-center bg-gradient-to-br from-[#10283b] to-[#09111c] text-slate-200 ${phone ? 'min-h-dvh p-3' : 'min-h-screen p-5'}`}>
      <section className={`max-w-lg rounded-2xl border border-slate-700 bg-slate-900 shadow-xl ${phone ? 'space-y-4 p-4' : 'space-y-5 p-6 sm:p-8'}`}>
        <p className="font-mono text-xs tracking-widest text-sky-300">LIGHTCODE LABS / LEW</p>
        <h1 className={`font-bold tracking-tight text-white ${phone ? 'text-2xl' : 'text-3xl'}`}>
          {acceptedVersion ? 'Review the updated terms' : 'Before you start planning'}
        </h1>
        {acceptedVersion && <div className="text-sm text-slate-300">
          <h2 className="font-semibold text-white">What changed</h2>
          <ul className="mt-1 list-disc space-y-1 pl-5">{termsChanges.map(change => <li key={change}>{change}</li>)}</ul>
        </div>}
        <p>These estimates are not certified electrical designs. Errors can cause fire, shock, serious injury, death or property damage. <strong>A plan without warnings can still be unsafe.</strong></p>
        <p id="electrical-review">Before installation or power-up, resolve safety issues and have a qualified electrical professional independently check the plan against equipment ratings, site conditions and local codes.</p>
        <div className="space-y-2">
          <a className={link} href={termsUrl} target="_blank" rel="noreferrer">Read Terms of service (effective {legalEffectiveDate})</a>
          <p id="terms-summary" className="text-sm text-slate-300">The terms exclude warranties and limit liability, including for ordinary negligence where permitted by law. Business users may have to reimburse us for certain third-party claims they cause.</p>
        </div>
        <div className="flex items-start gap-3">
          <input id="accept-terms" aria-describedby="electrical-review terms-summary" className="mt-1 h-5 w-5 shrink-0 accent-sky-400" type="checkbox" checked={checked}
            onChange={event => setChecked(event.target.checked)} />
          <label htmlFor="accept-terms">I am at least 18, agree to the Terms of service and understand the electrical risks and review requirements.</label>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <button type="button" disabled={!checked} onClick={accept}
            className="rounded-lg bg-sky-300 px-4 py-3 font-semibold text-slate-950 hover:bg-sky-200 disabled:cursor-not-allowed disabled:opacity-50">
            Agree and open workspace
          </button>
          {onExit ? <button type="button" className={link} onClick={onExit}>Sign out</button>
            : <a className={link} href="https://lightcodelabs.studio/lew/about">Workspace overview</a>}
        </div>
        <div className="space-y-2 text-sm text-slate-300">
          <p>The <a className={link} href={privacyUrl} target="_blank" rel="noreferrer">Privacy policy</a> explains usage counts and what others can see in shared diagrams.</p>
          <UsageToggle />
        </div>
      </section>
    </main>
  );
}
