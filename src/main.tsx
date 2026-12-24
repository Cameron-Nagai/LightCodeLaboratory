import React, { lazy, Suspense } from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { privacyUrl, termsUrl } from './components/common/LegalLinks';
import { TermsGate } from './components/common/TermsGate';
import './index.css';

const guestRecovery = window.location.hostname === 'lightcodelaboratory.pages.dev'
  && new URLSearchParams(window.location.search).get('recover') === 'local';
const publishableKey = guestRecovery ? undefined : import.meta.env.VITE_CLERK_PUBLISHABLE_KEY as string | undefined;
const home = import.meta.env.BASE_URL;

const LazyAccountRoot = lazy(async () => {
  const [{ ClerkProvider }, { AccountRoot }] = await Promise.all([
    import('@clerk/react'),
    import('./cloud/AccountRoot'),
  ]);
  return {
    default: () => (
      <ClerkProvider publishableKey={publishableKey!} afterSignOutUrl={home}
        signInFallbackRedirectUrl={home} signUpFallbackRedirectUrl={home}
        appearance={{ options: { termsPageUrl: termsUrl, privacyPageUrl: privacyUrl } }}>
        <AccountRoot />
      </ClerkProvider>
    ),
  };
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {publishableKey ? (
      <Suspense fallback={<main className="flex min-h-screen items-center justify-center bg-white text-sm text-slate-600 dark:bg-slate-950 dark:text-slate-300">Loading account…</main>}>
        <LazyAccountRoot />
      </Suspense>
    ) : (
      <TermsGate><App /></TermsGate>
    )}
  </React.StrictMode>,
);
