import { autoUpdate, computePosition, flip, offset, shift } from '@floating-ui/dom';
import { useEffect, useRef, useState } from 'react';

export function hint(heading: string, description: string) {
  return { 'data-hint': heading, 'aria-description': description };
}

/** One floating hint per toolbar; never wrap a drag handle or capture its pointer. */
export function ToolbarHint() {
  const tooltip = useRef<HTMLDivElement>(null);
  const [target, setTarget] = useState<HTMLElement>();

  useEffect(() => {
    const bar = tooltip.current!.parentElement!;
    const events = new AbortController();
    const { signal } = events;
    let timer: number;
    function hide() {
      window.clearTimeout(timer);
      setTarget(undefined);
    }
    function show(event: FocusEvent | PointerEvent) {
      if ('pointerType' in event && (event.pointerType === 'touch' || event.buttons)) return;
      const control = (event.target as Element).closest<HTMLElement>('[data-hint]');
      if (!control || control.contains(event.relatedTarget as Node | null)) return;
      if (event.type === 'focusin' && !(event.target as Element).matches(':focus-visible')) return;
      hide();
      timer = window.setTimeout(() => setTarget(control), event.type === 'focusin' ? 0 : 450);
    }
    function leave(event: PointerEvent) {
      const control = (event.target as Element).closest('[data-hint]');
      if (control && !control.contains(event.relatedTarget as Node | null)) hide();
    }
    bar.addEventListener('pointerover', show, { signal });
    bar.addEventListener('pointerout', leave, { signal });
    bar.addEventListener('focusin', show, { signal });
    bar.addEventListener('focusout', hide, { signal });
    bar.addEventListener('pointerdown', hide, { signal });
    document.addEventListener('keydown', hide, { signal });
    bar.addEventListener('scroll', hide, { capture: true, signal });
    return () => {
      window.clearTimeout(timer);
      events.abort();
    };
  }, []);

  useEffect(() => {
    if (!target) return;
    const panel = tooltip.current!;
    return autoUpdate(target, panel, () => {
      void computePosition(target, panel, {
        strategy: 'fixed', placement: 'bottom', middleware: [offset(8), flip(), shift({ padding: 8 })],
      }).then(({ x, y }) => Object.assign(panel.style, { left: `${x}px`, top: `${y}px` }));
    });
  }, [target]);

  return <div ref={tooltip} hidden={!target} aria-hidden="true"
    className="pointer-events-none fixed z-50 w-60 max-w-[90vw] whitespace-normal rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-left text-xs font-normal leading-5 text-slate-300 shadow-xl">
    <strong className="block font-semibold text-white">{target?.dataset.hint}</strong>
    {target?.getAttribute('aria-description')}
  </div>;
}
