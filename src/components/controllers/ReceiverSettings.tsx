import { Plus, Trash2 } from 'lucide-react';
import { compatibleReceivers, receiverCapacity } from '../../engine/receivers';
import { useAppStore } from '../../store/useAppStore';
import type { Libraries, Project, ProjectController, ProjectReceiver } from '../../types/models';

const inputClass = 'w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';

interface ReceiverSettingsProps {
  project: Project;
  libraries: Libraries;
  controller: ProjectController;
  /** When set, renders only this receiver board (used by the diagram inspector). */
  receiverId?: string;
}

/** Compact receiver-board editor for long-range senders: connection, model, RJ45 port, and removal. */
export function ReceiverSettings({ project, libraries, controller, receiverId }: ReceiverSettingsProps) {
  const addReceiver = useAppStore((state) => state.addReceiver);
  const updateReceiver = useAppStore((state) => state.updateReceiver);
  const deleteProjectReceiver = useAppStore((state) => state.deleteProjectReceiver);
  const product = libraries.controllers.find((candidate) => candidate.id === controller.controllerLibraryId);
  if (!product?.longRange) return null;

  const max = product.longRange.maxReceivers;
  const boards = controller.receivers ?? [];
  const compatible = compatibleReceivers(product, controller, libraries);
  const connected = boards.filter((board) => board.senderPort !== undefined).length;
  const senderOptions = project.controllers.flatMap((candidate) => {
    const senderProduct = libraries.controllers.find((item) => item.id === candidate.controllerLibraryId);
    if (!senderProduct?.longRange) return [];
    return [{
      id: candidate.id,
      label: candidate.label,
      product: senderProduct,
      instance: candidate,
      boardCount: candidate.receivers?.length ?? 0,
    }];
  });
  const modeSwapNotice = product.longRange.expandedReceiverProductIds?.length
    ? `Normal and expanded modes use different receiver models on this sender (e.g. T8-S R2F-S ↔ R4D-S); switching the mode swaps incompatible boards automatically and remaps run ports.`
    : undefined;

  const renderBoard = (board: ProjectReceiver) => {
    const receiverProduct = libraries.receivers.find((candidate) => candidate.id === board.receiverProductId);
    const capacity = receiverProduct ? receiverCapacity(product, controller, receiverProduct) : undefined;
    const occupied = new Set(boards.filter((candidate) => candidate.id !== board.id && candidate.senderPort !== undefined).map((candidate) => candidate.senderPort));
    return (
      <div key={board.id} className="rounded border border-slate-200 p-2 dark:border-slate-700" data-testid={`receiver-${board.id}`}>
        <div className="flex items-center gap-2">
          <input aria-label={`Name for ${board.label}`} className={`${inputClass} min-w-0 flex-1`} value={board.label} onChange={(event) => updateReceiver(project.id, controller.id, board.id, { label: event.target.value })} />
          <button type="button" aria-label={`Delete receiver ${board.label}`} className="shrink-0 rounded p-1 text-red-500 hover:bg-red-50 dark:hover:bg-red-950" onClick={() => {
            if (window.confirm(`Delete receiver "${board.label}"? Runs on its outputs will be disconnected.`)) deleteProjectReceiver(project.id, controller.id, board.id);
          }}><Trash2 size={13} /></button>
        </div>
        <div className="mt-1.5 grid gap-1.5">
          <label className="text-[10px] font-medium text-slate-500">Model
            <select aria-label={`Model for ${board.label}`} className={`${inputClass} mt-0.5`} value={board.receiverProductId} onChange={(event) => updateReceiver(project.id, controller.id, board.id, { receiverProductId: event.target.value })}>
              {!compatible.some((receiver) => receiver.id === board.receiverProductId) && receiverProduct && <option value={receiverProduct.id}>{receiverProduct.name} (incompatible)</option>}
              {!receiverProduct && <option value={board.receiverProductId}>Missing product</option>}
              {compatible.map((receiver) => <option key={receiver.id} value={receiver.id}>{receiver.name.replace(/^Advatek PixLite /, '')}</option>)}
            </select>
          </label>
          <label className="text-[10px] font-medium text-slate-500">RJ45 output
            <select aria-label={`RJ45 output for ${board.label}`} className={`${inputClass} mt-0.5`} value={board.senderPort?.toString() ?? ''} onChange={(event) => updateReceiver(project.id, controller.id, board.id, { senderPort: event.target.value === '' ? undefined : Number(event.target.value) })}>
              <option value="">Disconnected</option>
              {Array.from({ length: max }, (_, index) => index + 1).map((port) => (
                <option key={port} value={port} disabled={occupied.has(port)}>RJ45 {port}{occupied.has(port) ? ' (in use)' : ''}</option>
              ))}
            </select>
          </label>
          {senderOptions.length > 1 && (
            <label className="text-[10px] font-medium text-slate-500">Sender
              <select aria-label={`Sender for ${board.label}`} className={`${inputClass} mt-0.5`} value={controller.id} onChange={(event) => {
                if (event.target.value && event.target.value !== controller.id) updateReceiver(project.id, controller.id, board.id, {}, event.target.value);
              }}>
                {senderOptions.map((sender) => {
                  if (sender.id === controller.id) return <option key={sender.id} value={sender.id}>{sender.label}</option>;
                  const senderCompatible = compatibleReceivers(sender.product, sender.instance, libraries).some((receiver) => receiver.id === board.receiverProductId);
                  const full = sender.boardCount >= (sender.product.longRange?.maxReceivers ?? 0);
                  const blocked = !senderCompatible || full;
                  return (
                    <option key={sender.id} value={sender.id} disabled={blocked}>
                      {sender.label}{!senderCompatible ? ' (incompatible)' : full ? ' (full)' : ''}
                    </option>
                  );
                })}
              </select>
            </label>
          )}
        </div>
        <div className="mt-1 text-[10px] tabular-nums text-slate-500">
          {capacity ? `${capacity.outputs} output${capacity.outputs === 1 ? '' : 's'} · up to ${capacity.maxPixelsPerOutput} px/output` : 'Missing receiver product'}
        </div>
      </div>
    );
  };

  if (receiverId) {
    const board = boards.find((candidate) => candidate.id === receiverId);
    if (!board) return null;
    return <div className="space-y-2">{renderBoard(board)}</div>;
  }

  return (
    <section aria-label={`Receivers for ${controller.label}`} className="rounded-md border border-sky-200 bg-sky-50/50 p-2.5 dark:border-sky-900 dark:bg-sky-950/20">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">Long-range receivers</span>
        <span className="text-[10px] tabular-nums text-slate-500">{connected}/{max} RJ45 connected</span>
      </div>
      {boards.length === 0 && (
        <div className="mt-1.5 rounded border border-dashed border-amber-300 bg-amber-50 p-2 text-[11px] text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          No receiver boards — this sender cannot drive any pixel runs until a compatible receiver is connected.
        </div>
      )}
      <div className="mt-1.5 space-y-1.5">
        {boards.map(renderBoard)}
      </div>
      {modeSwapNotice && <p className="mt-1.5 text-[10px] text-slate-500 dark:text-slate-400">{modeSwapNotice}</p>}
      <button type="button" className="mt-1.5 inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800" disabled={boards.length >= max || compatible.length === 0} onClick={() => addReceiver(project.id, controller.id)}>
        <Plus size={12} />Add receiver
      </button>
    </section>
  );
}
