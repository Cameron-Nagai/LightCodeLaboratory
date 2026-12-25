import { SignInButton, SignUpButton } from '@clerk/react';
import { ArrowRight, CircuitBoard } from 'lucide-react';
import { useEffect } from 'react';
import { publicUsage } from '../analytics/usage';
import { UsageToggle } from '../analytics/UsageToggle';
import { FeedbackButton } from '../components/common/FeedbackButton';
import { LegalLinks } from '../components/common/LegalLinks';
import { usePhoneLayout } from '../components/layout/usePhoneLayout';
import { overview } from './overview';

const link = 'text-[#82dafa] underline underline-offset-4 hover:text-white';
const secondaryButton = 'inline-flex items-center justify-center rounded-lg border border-[#47728b] px-4 py-3 font-semibold text-white hover:bg-[#173448]';

export function WorkspaceLanding() {
  const phone = usePhoneLayout();
  useEffect(() => publicUsage('landing_viewed'), []);

  function enterGuest(action: 'design' | 'example') {
    publicUsage('guest_selected');
    publicUsage(action === 'design' ? 'design_selected' : 'example_selected');
  }

  return (
    <div className="min-h-screen bg-[#09111c] text-[1.06rem] leading-[1.65] text-[#c9d7e3]"
      style={{ backgroundImage: 'linear-gradient(150deg,#10283b,transparent 34rem)', fontFamily: '"Avenir Next","Segoe UI",sans-serif' }}>
      <div className="mx-auto max-w-3xl px-[clamp(20px,5vw,48px)]">
        <header className={`flex flex-wrap items-center justify-between border-b border-[#334357] ${phone ? 'gap-2 py-4 text-[.94rem]' : 'gap-4 py-[26px]'}`}>
          <a className={`inline-flex items-center font-bold text-white ${phone ? 'gap-1.5' : 'gap-3'}`} href="/lew/about">
            <span aria-hidden="true" className="h-6 w-6" style={{ background: 'radial-gradient(circle,#74ebff 2px,transparent 3px) 0 0/8px 8px' }} />
            LightCode Labs
          </a>
          <nav className={`flex flex-wrap items-center gap-y-2 ${phone ? 'gap-x-3 text-[.83rem]' : 'gap-x-5 text-[.94rem]'}`}>
            <SignInButton mode="modal">
              <button onClick={() => publicUsage('signin_selected')} className="font-semibold text-[#82dafa] hover:text-white">Sign in</button>
            </SignInButton>
            <SignUpButton mode="modal">
              <button className="rounded-lg border border-[#47728b] px-3 py-2 font-semibold text-white hover:bg-[#173448]" onClick={() => publicUsage('signup_selected')}>Create account</button>
            </SignUpButton>
          </nav>
        </header>
        <main className={phone ? 'py-7' : 'py-[clamp(40px,8vw,80px)]'}>
          <small className="font-mono text-[.8rem] uppercase tracking-[.08em] text-[#85cadf]">{overview.title}</small>
          <h1 className="my-[.35em] text-balance text-[clamp(2.25rem,7vw,3.75rem)] font-bold leading-[1.08] tracking-[-.035em] text-[#f6fbff]">
            Design your LED installation <span className="text-[#78deff]">with confidence.</span>
          </h1>
          <p className={phone ? 'text-base leading-relaxed' : 'text-lg sm:text-[1.3rem] sm:leading-relaxed'}>Calculate power requirements, plan voltage injection, configure controllers and generate professional wiring diagrams, all in one free engineering workspace.</p>
          <div className={`flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center ${phone ? 'mt-6' : 'mt-8'}`}>
            <a href="?guest=1&start=design" onClick={() => enterGuest('design')} className="inline-flex items-center justify-center gap-3 rounded-lg bg-[#78deff] px-5 py-3 font-bold text-[#051728] hover:bg-[#aff1ff]">
              Start Designing Free <ArrowRight size={18} aria-hidden="true" />
            </a>
            <a className={`${secondaryButton} gap-2`} href="?guest=1&start=example" onClick={() => enterGuest('example')}>
              <CircuitBoard size={19} aria-hidden="true" /> Explore Example Project
            </a>
          </div>
          <p className="mt-3 text-center text-base font-semibold text-[#d7f5ff] sm:text-left">No account required.</p>
          <p className="mt-6 text-[.92rem]">Review our <LegalLinks className={link} /> before you continue. <UsageToggle /></p>
          {overview.sections.map(({ title, text }) => (
            <section key={title} className="mt-11">
              <h2 className="mb-3 text-[1.4rem] font-bold leading-[1.1] tracking-[-.035em] text-[#f6fbff]">{title}</h2>
              <p>{text}</p>
            </section>
          ))}
        </main>
        <footer className="flex flex-wrap justify-between gap-4 border-t border-[#334357] py-[26px] text-[.92rem]">
          <a className={link} href="/lew/about">Workspace overview</a>
          <FeedbackButton className={`${link} inline-flex items-center gap-1.5`} />
          <a className={link} href="mailto:hello@lightcodelabs.studio">hello@lightcodelabs.studio</a>
        </footer>
      </div>
    </div>
  );
}
