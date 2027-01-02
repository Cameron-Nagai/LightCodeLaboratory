import { useLayoutEffect, useRef, type ReactNode } from 'react';

export function PhoneSheet({ label, close, className, children }: {
  label: string;
  close: () => void;
  className: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const sheet = ref.current!;
    const viewport = window.visualViewport;
    // Mobile keyboards can shrink and pan the visual viewport without changing 100dvh.
    function fit(event?: Event) {
      if (!viewport || viewport.scale !== 1) return;
      sheet.style.setProperty('--sheet-height', `${viewport.height}px`);
      sheet.style.setProperty('--sheet-bottom', `${Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)}px`);
      if (event?.type === 'resize' && document.activeElement?.closest('dialog') === sheet) {
        document.activeElement.scrollIntoView({ block: 'nearest' });
      }
    }
    fit();
    sheet.showModal();
    viewport?.addEventListener('resize', fit);
    viewport?.addEventListener('scroll', fit);
    return () => {
      viewport?.removeEventListener('resize', fit);
      viewport?.removeEventListener('scroll', fit);
      sheet.close();
    };
  }, []);

  return <dialog ref={ref} aria-label={label} className={`phone-sheet ${className}`}
    onKeyDown={event => event.stopPropagation()}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); close(); }}
    onClick={event => {
      event.stopPropagation();
      if (event.target === event.currentTarget) close();
    }}>
    {children}
  </dialog>;
}
