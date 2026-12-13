import React, { lazy, Suspense } from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

const publishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY as string | undefined;

const LazyAccountRoot = lazy(async () => {
  const [{ ClerkProvider }, { AccountRoot }] = await Promise.all([
    import('@clerk/react'),
    import('./cloud/AccountRoot'),
  ]);
  return {
    default: () => (
      <ClerkProvider publishableKey={publishableKey!}>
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
      <App />
    )}
  </React.StrictMode>,
);
