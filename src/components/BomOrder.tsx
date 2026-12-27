import { useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, GripVertical, ListOrdered, RotateCcw } from 'lucide-react';
import type { BomLine } from '../engine/bom';
import { useAppStore } from '../store/useAppStore';
import type { Project } from '../types/models';

export function useBomOrder(project: Project, lines: BomLine[]) {
  const updateProject = useAppStore(state => state.updateProject);
  const [drag, setDrag] = useState<{ id: string; over: number }>();
  const [notice, setNotice] = useState('');
  const source = drag ? lines.findIndex(line => line.id === drag.id) : -1;

  function move(from: number, to: number, control?: HTMLButtonElement) {
    if (!lines[from] || !lines[to] || from === to) return;
    // Keep the positions of temporarily disabled optional materials.
    const order = [...new Set([...(project.bomLineOrder ?? []), ...lines.map(line => line.id)])];
    const destination = order.indexOf(lines[to].id);
    order.splice(order.indexOf(lines[from].id), 1);
    order.splice(destination, 0, lines[from].id);
    updateProject(project.id, { bomLineOrder: order });
    setNotice(`${lines[from].item || 'Custom item'} moved to position ${to + 1} of ${lines.length}.`);
    if (control) requestAnimationFrame(() => {
      // At either end the pressed arrow is disabled. Keep focus on the same item.
      const next = control.disabled ? control.parentElement?.querySelector<HTMLButtonElement>('button:enabled') : control;
      next?.focus({ preventScroll: true });
      next?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
  }

  function reset() {
    updateProject(project.id, { bomLineOrder: undefined });
    setNotice('Default BOM order restored.');
  }

  function row(index: number) {
    const target = drag?.over === index && source >= 0 && source !== index;
    return {
      style: {
        opacity: source === index ? 0.4 : undefined,
        boxShadow: target ? `inset 0 ${source > index ? 3 : -3}px #0ea5e9` : undefined,
      },
      onDragOver(event: DragEvent) {
        if (!drag) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        if (drag.over !== index) setDrag({ ...drag, over: index });
      },
      onDrop(event: DragEvent) {
        if (!drag) return;
        event.preventDefault();
        setDrag(undefined);
        move(source, index);
      },
    };
  }

  function handle(index: number) {
    return {
      draggable: true,
      onDragStart(event: DragEvent) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('application/x-lightcode-bom', 'move');
        const row = event.currentTarget.closest('tr, li');
        if (row) event.dataTransfer.setDragImage(row, 20, 18);
        setDrag({ id: lines[index].id, over: index });
      },
      onDragEnd: () => setDrag(undefined),
    };
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>, index: number) {
    if (!(event.target instanceof HTMLButtonElement) || event.metaKey || event.ctrlKey || event.altKey) return;
    const target: Record<string, number> = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: lines.length - 1 };
    if (target[event.key] === undefined) return;
    event.preventDefault();
    move(index, target[event.key], event.target);
  }

  return { handle, row, move, reset, onKeyDown, notice };
}

const arrow = 'grid size-10 place-items-center rounded-lg border border-slate-200 hover:bg-sky-50 hover:text-sky-700 disabled:pointer-events-none disabled:opacity-30 dark:border-slate-700 dark:hover:bg-sky-950 dark:hover:text-sky-300';

export function BomOrderDialog({ project, lines, initial, close }: {
  project: Project; lines: BomLine[]; initial: number; close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const order = useBomOrder(project, lines);
  function focusItem(index: number) {
    list.current?.children[index]?.querySelector<HTMLButtonElement>('button:enabled')?.focus();
  }
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    focusItem(initial);
    return () => element.close();
  }, [initial]);

  return createPortal(
    <dialog ref={dialog} aria-label="Reorder BOM items" onCancel={close}
      className="m-auto max-h-[90dvh] w-[min(94vw,40rem)] overflow-hidden rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-950/70 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
      <div className="flex max-h-[89dvh] flex-col">
        <header className="border-b border-slate-200 px-4 py-3 dark:border-slate-700">
          <h2 className="flex items-center gap-2 font-semibold"><ListOrdered size={18} className="text-sky-500" />Reorder BOM items</h2>
          <p className="mt-1 text-xs leading-5 text-slate-600 dark:text-slate-300">Drag or use the arrows. Changes are saved with the project and apply to the estimate, pull list and CSV.</p>
        </header>
        <ol ref={list} className="divide-y divide-slate-200 overflow-y-auto overscroll-contain dark:divide-slate-800">
          {lines.map((line, index) => (
            <li key={line.id} {...order.row(index)}
              className="flex items-center gap-2 px-2 py-2 focus-within:bg-sky-50 dark:focus-within:bg-sky-950/60 sm:gap-3 sm:px-4">
              <span {...order.handle(index)} title="Drag to reorder" className="flex cursor-grab select-none items-center gap-1 py-2 text-xs tabular-nums text-slate-500 active:cursor-grabbing dark:text-slate-400">
                <GripVertical size={16} />{index + 1}
              </span>
              <div className="min-w-0 flex-1 break-words">
                <p className={`text-sm font-semibold ${line.hidden ? 'text-slate-500 line-through' : ''}`}>{line.item || 'Custom item'}</p>
                <p className="text-xs text-slate-600 dark:text-slate-400">{line.hidden && 'Hidden · '}{line.spec || line.category}</p>
              </div>
              <div className="flex gap-1" onKeyDown={event => order.onKeyDown(event, index)}>
                <button type="button" className={arrow} aria-label={`Move line ${index + 1}, ${line.item || 'Custom item'} up`} disabled={!index}
                  onClick={event => order.move(index, index - 1, event.currentTarget)}><ArrowUp size={16} /></button>
                <button type="button" className={arrow} aria-label={`Move line ${index + 1}, ${line.item || 'Custom item'} down`} disabled={index === lines.length - 1}
                  onClick={event => order.move(index, index + 1, event.currentTarget)}><ArrowDown size={16} /></button>
              </div>
            </li>
          ))}
        </ol>
        <p className="sr-only" role="status">{order.notice}</p>
        <footer className="flex items-center justify-between gap-3 border-t border-slate-200 px-4 py-3 dark:border-slate-700">
          <button type="button" disabled={!project.bomLineOrder?.length} onClick={() => {
            order.reset();
            requestAnimationFrame(() => focusItem(0));
          }} className="inline-flex min-h-10 items-center gap-2 text-sm font-medium enabled:hover:text-sky-600 disabled:opacity-40"><RotateCcw size={15} />Reset order</button>
          <button type="button" onClick={close} className="rounded-lg bg-sky-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-sky-600">Done</button>
        </footer>
      </div>
    </dialog>, document.body,
  );
}
