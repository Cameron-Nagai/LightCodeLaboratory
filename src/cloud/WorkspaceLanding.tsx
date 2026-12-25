import { SignInButton, SignUpButton } from '@clerk/react';
import { ArrowRight } from 'lucide-react';
import { useEffect } from 'react';
import { publicUsage } from '../analytics/usage';
import { UsageToggle } from '../analytics/UsageToggle';
import { FeedbackButton } from '../components/common/FeedbackButton';
import { LegalLinks } from '../components/common/LegalLinks';
import { overview } from './overview';

const link = 'text-[#82dafa] underline underline-offset-4 hover:text-white';
const secondaryButton = 'inline-flex items-center justify-center rounded-lg border border-[#47728b] px-4 py-3 font-semibold text-white hover:bg-[#173448]';

export function WorkspaceLanding() {
  useEffect(() => publicUsage('landing_viewed'), []);

  return (
    <div className="min-h-screen bg-[#09111c] text-[1.06rem] leading-[1.65] text-[#c9d7e3]"
      style={{ backgroundImage: 'linear-gradient(150deg,#10283b,transparent 34rem)', fontFamily: '"Avenir Next","Segoe UI",sans-serif' }}>
      <div className="mx-auto max-w-3xl px-[clamp(20px,5vw,48px)]">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[#334357] py-[26px]">
          <a className="inline-flex items-center gap-3 font-bold text-white" href="/lew/about">
            <span aria-hidden="true" className="h-6 w-6" style={{ background: 'radial-gradient(circle,#74ebff 2px,transparent 3px) 0 0/8px 8px' }} />
            LightCode Labs
          </a>
          <nav className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[.94rem]">
            <FeedbackButton className={`${link} inline-flex items-center gap-1.5`} />
            <a className={link} href="/lew/privacy">Privacy policy</a>
            <a className={link} href="/lew/terms">Terms of service</a>
          </nav>
        </header>
        <main className="py-[clamp(40px,8vw,80px)]">
          <small className="font-mono text-[.8rem] tracking-[.08em] text-[#85cadf]">LIGHTCODE LABS / LEW</small>
          <h1 className="my-[.35em] text-[clamp(2.25rem,7vw,4.35rem)] font-bold leading-[1.1] tracking-[-.035em] text-[#f6fbff]">{overview.title}</h1>
          <p className="text-[1.3rem]">{overview.intro}</p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
            <SignInButton mode="modal">
              <button onClick={() => publicUsage('signin_selected')} className="inline-flex items-center justify-center gap-3 rounded-lg bg-[#78deff] px-5 py-3 font-bold text-[#051728] hover:bg-[#aff1ff]">
                Sign in <ArrowRight size={18} aria-hidden="true" />
              </button>
            </SignInButton>
            <SignUpButton mode="modal">
              <button className={secondaryButton} onClick={() => publicUsage('signup_selected')}>Create account</button>
            </SignUpButton>
            <a className={secondaryButton} href="?guest=1" onClick={() => publicUsage('guest_selected')}>Continue as guest</a>
          </div>
          <p className="mt-4 text-[.92rem]">Review our <LegalLinks className={link} /> before you continue. <UsageToggle /></p>
          {overview.sections.map(({ title, text }) => (
            <section key={title} className="mt-11">
              <h2 className="mb-3 text-[1.4rem] font-bold leading-[1.1] tracking-[-.035em] text-[#f6fbff]">{title}</h2>
              <p>{text}</p>
            </section>
          ))}
        </main>
        <footer className="flex flex-wrap justify-between gap-4 border-t border-[#334357] py-[26px] text-[.92rem]">
          <a className={link} href="/lew/about">Workspace overview</a>
          <a className={link} href="mailto:hello@lightcodelabs.studio">hello@lightcodelabs.studio</a>
        </footer>
      </div>
    </div>
  );
}
