import { useState, type ReactNode } from 'react';
import { UsageToggle } from '../../analytics/UsageToggle';
import { legalEffectiveDate, termsVersion } from '../../cloud/legalVersion';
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
  const [accepted, setAccepted] = useState(() => {
    try {
      const record = JSON.parse(localStorage.getItem(key) ?? 'null');
      return record?.version === termsVersion && Number.isFinite(Date.parse(record.acceptedAt));
    } catch {
      return false;
    }
  });
  const [checked, setChecked] = useState(false);
  if (accepted) return <>{children}</>;

  function accept() {
    if (!checked) return;
    try {
      localStorage.setItem(key, JSON.stringify({ version: termsVersion, acceptedAt: new Date().toISOString() }));
    } catch {
      // Storage may be blocked; acceptance then lasts only until this view unmounts.
    }
    setAccepted(true);
  }

  const link = 'text-sky-300 underline underline-offset-4 hover:text-white';
  return (
    <main className={`grid place-items-center bg-gradient-to-br from-[#10283b] to-[#09111c] text-slate-200 ${phone ? 'min-h-dvh p-3' : 'min-h-screen p-5'}`}>
      <section className={`max-w-lg rounded-2xl border border-slate-700 bg-slate-900 shadow-xl ${phone ? 'space-y-4 p-4' : 'space-y-5 p-6 sm:p-8'}`}>
        <p className="font-mono text-xs tracking-widest text-sky-300">LIGHTCODE LABS / LEW</p>
        <h1 className={`font-bold tracking-tight text-white ${phone ? 'text-2xl' : 'text-3xl'}`}>Before you start planning</h1>
        <p>These estimates are not certified electrical designs. Errors can cause fire, shock, serious injury, death or property damage.</p>
        <p>Have a qualified professional verify the wiring, protection and loads against equipment specifications and local codes before installation. A plan without warnings can still be unsafe.</p>
        <p className="text-sm text-slate-300">The terms include warranty and liability exclusions. The <a className={link} href={privacyUrl} target="_blank" rel="noreferrer">Privacy policy</a> explains how we count feature usage and what others can see if you share a diagram.</p>
        <UsageToggle />
        <div className="flex items-start gap-3">
          <input id="accept-terms" className="mt-1 h-5 w-5 shrink-0 accent-sky-400" type="checkbox" checked={checked}
            onChange={event => setChecked(event.target.checked)} />
          <div>
            <label htmlFor="accept-terms">I agree to the Terms of service and understand the electrical safety warning.</label>
            <a className={`${link} mt-2 block text-sm`} href={termsUrl} target="_blank" rel="noreferrer">Read Terms of service (effective {legalEffectiveDate})</a>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <button type="button" disabled={!checked} onClick={accept}
            className="rounded-lg bg-sky-300 px-4 py-3 font-semibold text-slate-950 hover:bg-sky-200 disabled:cursor-not-allowed disabled:opacity-50">
            Agree and open workspace
          </button>
          {onExit ? <button type="button" className={link} onClick={onExit}>Sign out</button>
            : <a className={link} href="https://lightcodelabs.studio/lew/about">Workspace overview</a>}
        </div>
      </section>
    </main>
  );
}
