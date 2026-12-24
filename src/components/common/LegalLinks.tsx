const origin = import.meta.env.DEV && typeof window !== 'undefined' ? window.location.origin : 'https://lightcodelabs.studio';
export const termsUrl = `${origin}/lew/terms`;
export const privacyUrl = `${origin}/lew/privacy`;

export function LegalLinks({ className = 'underline underline-offset-2 hover:no-underline' }: { className?: string }) {
  return <>
    <a className={className} href={termsUrl} target="_blank" rel="noreferrer">Terms of service</a>
    {' and '}
    <a className={className} href={privacyUrl} target="_blank" rel="noreferrer">Privacy policy</a>
  </>;
}
