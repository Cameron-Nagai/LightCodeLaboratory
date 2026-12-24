import { autoUpdate, computePosition, flip, offset, shift } from '@floating-ui/dom';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

export function HeaderMenu({ label, trigger, children, className, disabled, wide }: {
  label: string;
  trigger: ReactNode;
  children: ReactNode;
  className?: string;
  disabled?: boolean;
  wide?: boolean;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open) return;
    const anchor = button.current!, menu = panel.current!;
    return autoUpdate(anchor, menu, () => {
      void computePosition(anchor, menu, {
        strategy: 'fixed', placement: 'bottom-end', middleware: [offset(7), flip(), shift({ padding: 8 })],
      }).then(({ x, y }) => Object.assign(menu.style, { left: `${x}px`, top: `${y}px` }));
    });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      if (!button.current?.contains(event.target as Node) && !panel.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  return <>
    <button type="button" ref={button} disabled={disabled} className={className ?? 'header-tool'}
      aria-expanded={open} aria-controls={open ? id : undefined} aria-label={label} title={label}
      onClick={() => setOpen(!open)}>{trigger}</button>
    {open && <div ref={panel} id={id} role="group" aria-label={label}
      className={`header-menu ${wide ? 'w-80' : 'w-56'}`}
      onClick={event => { if ((event.target as Element).closest('button')) setOpen(false); }}>
      {children}
    </div>}
  </>;
}
