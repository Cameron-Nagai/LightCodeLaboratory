import { suppliesPower } from '../../engine/busBar';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { chainSlotCapacity, chainSlotsUsed, compatibleReceivers, isChainSender, localOutputCount, receiverCapacity, receiverChainSlots, receiverIdsForMode, senderHasCapacityFor, senderPortNumbers, usesT8LimitedPinout } from '../../engine/receivers';
import { falconF16v4ChainPorts, falconF16v4Layout } from '../../engine/falconF16v4';
import { receiverFedRuns, receiverPowerSpec, type ReceiverPowerPlan } from '../../engine/receiverPower';
import { useAppStore } from '../../store/useAppStore';
import type { Libraries, Project, ProjectController, ProjectReceiver } from '../../types/models';

const inputClass = 'w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';

interface ReceiverSettingsProps {
  project: Project;
  libraries: Libraries;
  controller: ProjectController;
  /** When set, renders only this receiver board (used by the diagram inspector). */
  receiverId?: string;
  receiverPlans?: ReceiverPowerPlan[];
}

const shortName = (name: string) => name.replace(/^Advatek PixLite /, '');

/** Compact receiver-board editor for long-range senders: connection, model, RJ45 port, and removal. */
export function ReceiverSettings({ project, libraries, controller, receiverId, receiverPlans }: ReceiverSettingsProps) {
  const addReceiver = useAppStore((state) => state.addReceiver);
  const updateReceiver = useAppStore((state) => state.updateReceiver);
  const updateProjectController = useAppStore((state) => state.updateProjectController);
  const deleteProjectReceiver = useAppStore((state) => state.deleteProjectReceiver);
  const reorderChainReceiver = useAppStore((state) => state.reorderChainReceiver);
  const updateRun = useAppStore((state) => state.updateRun);
  const product = libraries.controllers.find((candidate) => candidate.id === controller.controllerLibraryId);
  if (!product?.longRange) return null;

  const longRange = product.longRange;
  const chained = isChainSender(product);
  const hasLocalOutputs = localOutputCount(product, controller) > 0;
  const ports = senderPortNumbers(product, controller);
  const f16 = falconF16v4Layout(product, controller);
  const chainName = (port: number) => (f16 ? falconF16v4ChainPorts(f16).find((jack) => jack.port === port)?.label : undefined) ?? `Chain ${port}`;
  const chainPorts = ports.length;
  const slotCapacity = chainSlotCapacity(product);
  const max = chained ? chainPorts : longRange.maxReceivers;
  const boards = controller.receivers ?? [];
  const compatible = compatibleReceivers(product, controller, libraries);
  const connected = boards.filter((board) => board.senderPort !== undefined).length;
  const expanded = Boolean(controller.expandedMode);

  // Union of normal- and expanded-mode receiver choices, deduped by id in first-seen order.
  const normalIds = receiverIdsForMode(product, false);
  const expandedIds = product.supportsExpandedMode ? receiverIdsForMode(product, true) : [];
  const unionIds = [...new Set([...normalIds, ...expandedIds])];
  const unionProducts = unionIds.map((id) => libraries.receivers.find((receiver) => receiver.id === id)).filter((receiver): receiver is NonNullable<typeof receiver> => Boolean(receiver));
  const unionIdSet = new Set(unionIds);

  const modelAnnotation = (id: string) => {
    // The T8 R1F-S limited pinout inherently requires normal mode (Expanded Mode OFF).
    if (product.id === 'ctrl-advatek-pixlite-t8-s-mk3' && id === 'rcvr-advatek-pixlite-r1f-s') return ' (limited, data-only)';
    const parts: string[] = [];
    if (!expandedIds.includes(id) && normalIds.includes(id) && expandedIds.length > 0) parts.push('requires Normal Mode');
    if (!normalIds.includes(id)) parts.push('requires Expanded Mode');
    return parts.length ? ` (${parts.join('; ')})` : '';
  };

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

  const modeName = (isExpanded: boolean) => (isExpanded ? 'Expanded Mode' : 'Normal Mode');
  const names = (ids: string[]) => ids.map((id) => shortName(libraries.receivers.find((r) => r.id === id)?.name ?? id)).join(', ');
  const sameLists = normalIds.join('|') === expandedIds.join('|');
  const modeSwapNotice = expandedIds.length > 0
    ? sameLists
      ? `Both modes: ${names(normalIds)}. Switching modes swaps incompatible boards and disconnects manual strips on lost outputs.`
      : `${modeName(false)}: ${names(normalIds) || 'none'}. ${modeName(true)}: ${names(expandedIds)}. Switching modes swaps incompatible boards and disconnects manual strips on lost outputs.`
    : undefined;

  /** Atomically switch the sender mode and set this board's model in one update so run ports remap once. */
  const switchModeForModel = (board: ProjectReceiver, receiverProductId: string, nextExpanded: boolean) => {
    updateProjectController(project.id, controller.id, {
      expandedMode: nextExpanded || undefined,
      receivers: boards.map((candidate) => candidate.id === board.id ? { ...candidate, receiverProductId } : candidate),
    });
  };

  const renderBoard = (board: ProjectReceiver) => {
    const receiverProduct = libraries.receivers.find((candidate) => candidate.id === board.receiverProductId);
    const capacity = receiverProduct ? receiverCapacity(product, controller, receiverProduct) : undefined;
    const occupied = new Set(boards.filter((candidate) => candidate.id !== board.id && candidate.senderPort !== undefined).map((candidate) => candidate.senderPort));
    const inUnion = unionIdSet.has(board.receiverProductId);
    const validNow = compatible.some((receiver) => receiver.id === board.receiverProductId);
    const wrongMode = inUnion && !validNow;
    const requiredExpanded = wrongMode ? !expanded : undefined;
    const limitedPinout = validNow && usesT8LimitedPinout(product, controller, board.receiverProductId);
    const dataOnly = validNow && (limitedPinout || expanded || chained);

    const onModelChange = (nextId: string) => {
      if (compatible.some((receiver) => receiver.id === nextId)) {
        updateReceiver(project.id, controller.id, board.id, { receiverProductId: nextId });
        return;
      }
      if (!unionIdSet.has(nextId) || !product.supportsExpandedMode) return;
      const nextExpanded = !expanded;
      if (!window.confirm(`"${shortName(libraries.receivers.find((r) => r.id === nextId)?.name ?? nextId)}" requires ${modeName(nextExpanded)}. Switching the mode affects ALL receiver boards on ${controller.label}: incompatible models will be swapped and manual strips on lost outputs will be disconnected. Continue?`)) return;
      switchModeForModel(board, nextId, nextExpanded);
    };

    return (
      <div key={board.id} className="rounded border border-slate-200 p-2 dark:border-slate-700" data-testid={`receiver-${board.id}`}>
        <div className="flex items-center gap-2">
          <input aria-label={`Name for ${board.label}`} className={`${inputClass} min-w-0 flex-1`} value={board.label} onChange={(event) => updateReceiver(project.id, controller.id, board.id, { label: event.target.value })} />
          {chained && board.senderPort !== undefined && boards.filter((candidate) => candidate.senderPort === board.senderPort).length > 1 && (
            <span className="flex shrink-0 items-center gap-0.5" title="Chain order is the physical daisy-chain order">
              <button type="button" aria-label={`Move ${board.label} earlier in chain`} className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800" onClick={() => reorderChainReceiver(project.id, controller.id, board.id, -1)}><ArrowUp size={12} /></button>
              <button type="button" aria-label={`Move ${board.label} later in chain`} className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800" onClick={() => reorderChainReceiver(project.id, controller.id, board.id, 1)}><ArrowDown size={12} /></button>
            </span>
          )}
          <button type="button" aria-label={`Delete receiver ${board.label}`} className="shrink-0 rounded p-1 text-red-500 hover:bg-red-50 dark:hover:bg-red-950" onClick={() => {
            if (window.confirm(`Delete receiver "${board.label}"? Strips on its outputs will be disconnected.`)) deleteProjectReceiver(project.id, controller.id, board.id);
          }}><Trash2 size={13} /></button>
        </div>
        <div className="mt-1.5 grid gap-1.5">
          <label className="text-[10px] font-medium text-slate-500">Model
            <select aria-label={`Model for ${board.label}`} className={`${inputClass} mt-0.5`} value={board.receiverProductId} onChange={(event) => onModelChange(event.target.value)}>
              {!inUnion && receiverProduct && <option value={receiverProduct.id}>{shortName(receiverProduct.name)} (incompatible)</option>}
              {!receiverProduct && <option value={board.receiverProductId}>Missing product</option>}
              {unionProducts.map((receiver) => <option key={receiver.id} value={receiver.id}>{shortName(receiver.name)}{modelAnnotation(receiver.id)}</option>)}
            </select>
          </label>
          <label className="text-[10px] font-medium text-slate-500">{chained ? 'Chain (RJ45)' : 'RJ45 output'}
            <select aria-label={`RJ45 output for ${board.label}`} className={`${inputClass} mt-0.5`} value={board.senderPort?.toString() ?? ''} onChange={(event) => updateReceiver(project.id, controller.id, board.id, { senderPort: event.target.value === '' ? undefined : Number(event.target.value) })}>
              <option value="">Disconnected</option>
              {board.senderPort !== undefined && !ports.includes(board.senderPort) && (
                <option value={board.senderPort} disabled>RJ45 {board.senderPort} (inactive in this configuration)</option>
              )}
              {ports.map((port) => {
                if (!chained) return <option key={port} value={port} disabled={occupied.has(port)}>RJ45 {port}{occupied.has(port) ? ' (in use)' : ''}</option>;
                const used = chainSlotsUsed(controller, port, libraries, board.id);
                const needed = receiverChainSlots(receiverProduct);
                const fits = slotCapacity - used >= needed;
                return <option key={port} value={port} disabled={!fits}>{chainName(port)} ({used}/{slotCapacity} slots{fits ? '' : ` — needs ${needed}`})</option>;
              })}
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
                  const full = isChainSender(sender.product)
                    ? !senderHasCapacityFor(sender.instance, sender.product, receiverProduct, libraries)
                    : sender.boardCount >= (sender.product.longRange?.maxReceivers ?? 0);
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
          {!receiverProduct ? 'Missing receiver product' : validNow && capacity ? `${capacity.outputs} output${capacity.outputs === 1 ? '' : 's'} · up to ${capacity.maxPixelsPerOutput} px/output${dataOnly ? ' · data-only' : ''}` : 'No active outputs'}
          {chained && receiverProduct ? ` · ${receiverChainSlots(receiverProduct)} chain slot${receiverChainSlots(receiverProduct) === 1 ? '' : 's'}` : ''}
        </div>
        {chained && validNow && (
          <div className="mt-0.5 text-[10px] tabular-nums text-slate-500">
            {f16
              ? 'Matching numbered ports share a pixel budget across SmartReceivers A–F. 3-wire (data-only) pixels; terminate the last receiver only.'
              : "Shares the chain pixel budget — all boards on the chain split one controller port's pixels. 3-wire (data-only) pixels; terminate the last receiver only."}
          </div>
        )}
        {longRange.differentialPairsPerPort && (
          <div className="mt-0.5 text-[10px] tabular-nums text-slate-500">
            {longRange.differentialPairsPerPort} differential pairs · {longRange.differentialPairsPerPort * 2}/8 pins active per RJ45
          </div>
        )}
        {validNow && expanded && product.id === 'ctrl-advatek-pixlite-t16x-s-mk3' && board.receiverProductId === 'rcvr-advatek-pixlite-r1f-s' && (
          <p className="mt-1 text-xs font-medium text-amber-800 dark:text-amber-300">Both data-only strips share one connector: 10 A total, not per strip.</p>
        )}
        {validNow && expanded && product.id === 'ctrl-advatek-pixlite-t8-s-mk3' && board.receiverProductId === 'rcvr-advatek-pixlite-r2f-s' && (
          <div className="mt-1 rounded border border-amber-300 bg-amber-50 p-1.5 text-[10px] text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
            Four data-only strips share two power connectors. Advatek recommends the R4D-S.
          </div>
        )}
        {limitedPinout && (
          <div className="mt-1 rounded border border-amber-300 bg-amber-50 p-1.5 text-[10px] text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
            Limited pinout: 2 data-only outputs, no clock — clocked SPI pixels cannot use this board. Uses the expanded pinout with sender Expanded Mode OFF.
          </div>
        )}
        {(() => {
          const spec = receiverPowerSpec(board.receiverProductId);
          if (!spec) return null;
          const dc = receiverPlans?.find(plan => plan.receiver.id === board.id);
          const inputValue = board.powerPsuInstanceId ? `psu:${board.powerPsuInstanceId}` : board.powerDistroInstanceId ? `distro:${board.powerDistroInstanceId}` : '';
          const fedRuns = receiverFedRuns(project.runs, dc ? [dc] : []).filter(run => run.powerReceiverId === board.id);
          // Data outputs map onto power connectors in contiguous blocks (e.g. T8-expanded
          // R2F-S: D1+D2 on P1, D3+D4 on P2).
          const dataCount = validNow && capacity ? capacity.outputs : 0;
          const stride = spec.outputs > 0 && dataCount > 0 ? Math.max(1, Math.round(dataCount / spec.outputs)) : 1;
          const assignable = project.runs.filter((run) => !run.powerFromRunId);
          const onInputChange = (value: string) => {
            if (value.startsWith('psu:')) {
              updateReceiver(project.id, controller.id, board.id, { powerPsuInstanceId: value.slice(4), powerDistroInstanceId: undefined, distroOutput: undefined, psuOutput: undefined });
            } else if (value.startsWith('distro:')) {
              updateReceiver(project.id, controller.id, board.id, { powerDistroInstanceId: value.slice(7), powerPsuInstanceId: undefined, distroOutput: undefined, psuOutput: undefined });
            } else {
              updateReceiver(project.id, controller.id, board.id, { powerPsuInstanceId: undefined, powerDistroInstanceId: undefined, distroOutput: undefined, psuOutput: undefined });
            }
          };
          const assignRun = (output: number, runId: string) => {
            if (!runId) return;
            const run = project.runs.find((candidate) => candidate.id === runId);
            if (!run) return;
            if ((run.psuInstanceId || run.distroInstanceId || (run.powerReceiverId && run.powerReceiverId !== board.id))
              && !window.confirm(`"${run.name}" already has an explicit power feed — replace it with ${board.label} P${output}?`)) return;
            updateRun(project.id, runId, { powerReceiverId: board.id, receiverPowerOutput: output });
          };
          return (
            <div className="mt-1.5 rounded border border-slate-200 p-1.5 dark:border-slate-700" data-testid={`receiver-power-${board.id}`}>
              <label className="text-[10px] font-medium text-slate-500">DC power in
                <select aria-label={`DC power in for ${board.label}`} className={`${inputClass} mt-0.5`} value={inputValue} onChange={(event) => onInputChange(event.target.value)}>
                  <option value="">{dc?.stepDownId ? `Automatic step down (${dc.inputVoltage} V)` : project.assumptions.autoStepDown?.enabled ? 'Automatic' : 'None — not powered'}</option>
                  {project.psus.map((psu) => {
                    const psuProduct = libraries.powerSupplies.find((candidate) => candidate.id === psu.psuProductId);
                    return <option key={psu.id} value={`psu:${psu.id}`}>PSU: {psu.label}{psuProduct ? ` (${psuProduct.voltage} V)` : ''}</option>;
                  })}
                  {project.distros.filter(suppliesPower).map((distro) => <option key={distro.id} value={`distro:${distro.id}`}>Distro: {distro.label}</option>)}
                </select>
              </label>
              <div className="mt-0.5 text-[10px] tabular-nums text-slate-500">
                {spec.voltages.join(' / ')} V · max {spec.maxAmpsPerOutput} A per output · {spec.maxAmps} A total{dataOnly ? ' · data + DC ± (no clock)' : ' · data + clock, DC ±'}
              </div>
              {!inputValue && !dc?.powered && (
                <p className="mt-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">No local DC input — data-only operation still requires board power; fed strips are unpowered.</p>
              )}
              <div className="mt-1 space-y-1">
                {Array.from({ length: spec.outputs }, (_, index) => index + 1).map((output) => {
                  const onOutput = fedRuns.filter((run) => (run.receiverPowerOutput ?? 1) === output);
                  const firstData = (output - 1) * stride + 1;
                  const lastData = Math.min(output * stride, dataCount || output * stride);
                  const dataLabel = dataCount > 0 ? (firstData === lastData ? `D${firstData}` : `D${firstData}–D${lastData}`) : '';
                  return (
                    <div key={output} className="rounded border border-slate-100 px-1.5 py-1 dark:border-slate-800">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[10px] font-semibold text-slate-600 dark:text-slate-300">P{output}{dataLabel ? <span className="font-normal text-slate-400"> · {dataLabel}</span> : null}</span>
                        <span className="text-[9px] tabular-nums text-slate-400">≤ {spec.maxAmpsPerOutput} A</span>
                      </div>
                      {onOutput.map((run) => (
                        <div key={run.id} className="mt-0.5 flex items-center justify-between gap-1 text-[10px] text-slate-600 dark:text-slate-300">
                          <span className="min-w-0 truncate">{run.name}</span>
                          <button type="button" aria-label={`Remove ${run.name} from P${output}`} className="shrink-0 text-red-500 hover:underline" onClick={() => updateRun(project.id, run.id, { powerReceiverId: undefined, receiverPowerOutput: undefined, powerDisconnected: true })}>remove</button>
                        </div>
                      ))}
                      <select aria-label={`Assign strip to ${board.label} P${output}`} className={`${inputClass} mt-0.5`} value="" onChange={(event) => { assignRun(output, event.target.value); event.target.value = ''; }}>
                        <option value="">Assign strip…</option>
                        {assignable.filter((run) => !onOutput.some((fed) => fed.id === run.id)).map((run) => <option key={run.id} value={run.id}>{run.name}</option>)}
                      </select>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })()}
        {wrongMode && receiverProduct && requiredExpanded !== undefined && (
          <div className="mt-1 rounded border border-red-300 bg-red-50 p-1.5 text-[10px] text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">
            {shortName(receiverProduct.name)} requires {modeName(requiredExpanded)} — it cannot drive outputs while the sender is in {modeName(expanded)}.
            {product.supportsExpandedMode && (
              <button type="button" className="mt-1 block rounded border border-red-400 px-1.5 py-0.5 font-medium hover:bg-red-100 dark:hover:bg-red-900" onClick={() => {
                if (window.confirm(`Switching ${controller.label} to ${modeName(requiredExpanded)} affects ALL receiver boards: incompatible models will be swapped and manual strips on lost outputs will be disconnected. Continue?`)) {
                  switchModeForModel(board, board.receiverProductId, requiredExpanded);
                }
              }}>Switch sender to {modeName(requiredExpanded)}</button>
            )}
          </div>
        )}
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
        <span className="text-[10px] tabular-nums text-slate-500">{chained ? `${boards.length} board${boards.length === 1 ? '' : 's'} · ${chainPorts} chains × ${slotCapacity} slots` : `${connected}/${max} RJ45 connected`}</span>
      </div>
      {boards.length === 0 && (hasLocalOutputs ? (
        <p className="mt-1.5 text-[11px] text-slate-600 dark:text-slate-400">
          {f16 && ports.length === 0
            ? 'No independent SmartReceiver jacks are active in this Board Configuration.'
            : 'No external receivers added. Use the onboard pixel outputs, or add a receiver for remote strips.'}
        </p>
      ) : (
        <div className="mt-1.5 rounded border border-dashed border-amber-300 bg-amber-50 p-2 text-[11px] text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          No receiver boards — this sender cannot drive any pixel strips until a compatible receiver is connected.
        </div>
      ))}
      <div className="mt-1.5 space-y-1.5">
        {chained ? (
          <>
            {ports
              .filter((port) => boards.some((board) => board.senderPort === port))
              .map((port) => {
                const chainBoards = boards.filter((board) => board.senderPort === port);
                const slots = chainSlotsUsed(controller, port, libraries);
                return (
                  <div key={port} className="rounded border border-slate-300/60 p-1.5 dark:border-slate-600">
                    <div className="flex items-center justify-between px-0.5 pb-1 text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                      <span>{chainName(port)}</span>
                      <span className={`tabular-nums ${slots > slotCapacity ? 'text-red-500' : ''}`}>{slots}/{slotCapacity} slots{f16 ? ' · per-port budgets' : " · shares one port's pixels"}</span>
                    </div>
                    <div className="space-y-1.5">{chainBoards.map(renderBoard)}</div>
                  </div>
                );
              })}
            {[...new Set(boards.filter((board) => board.senderPort !== undefined && !ports.includes(board.senderPort)).map((board) => board.senderPort!))].map((port) => (
              <div key={`inactive-${port}`} className="rounded border border-amber-300/60 p-1.5 dark:border-amber-800">
                <div className="px-0.5 pb-1 text-[10px] font-semibold text-amber-600 dark:text-amber-400">RJ45 {port} — inactive in this Board Configuration</div>
                <div className="space-y-1.5">{boards.filter((board) => board.senderPort === port).map(renderBoard)}</div>
              </div>
            ))}
            {boards.some((board) => board.senderPort === undefined) && (
              <div className="space-y-1.5">{boards.filter((board) => board.senderPort === undefined).map(renderBoard)}</div>
            )}
          </>
        ) : boards.map(renderBoard)}
      </div>
      {modeSwapNotice && <p className="mt-1.5 text-[10px] text-slate-500 dark:text-slate-400">{modeSwapNotice}</p>}
      <button type="button" className="mt-1.5 inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800" disabled={(chained ? !ports.some((port) => chainSlotCapacity(product) - chainSlotsUsed(controller, port, libraries) >= 1) : boards.length >= max || ports.length === 0) || compatible.length === 0} onClick={() => addReceiver(project.id, controller.id)}>
        <Plus size={12} />Add receiver
      </button>
    </section>
  );
}
