import { suppliesPower } from '../../engine/busBar';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { chainSlotCapacity, chainSlotsUsed, compatibleReceivers, firstChainPortWithCapacity, isChainSender, localOutputCount, receiverCapacity, receiverChainSlots, receiverIdsForMode, senderPortNumbers } from '../../engine/receivers';
import { longRangeSpec, partialPixLitePairing, pixLiteReceivers } from '../../engine/pixLite';
import { falconF16v4ChainPorts, falconF16v4Layout } from '../../engine/falconF16v4';
import { receiverFedRuns, receiverPowerSpec, type ReceiverPowerPlan } from '../../engine/receiverPower';
import { useAppStore } from '../../store/useAppStore';
import type { Libraries, Project, ProjectController, ProjectReceiver } from '../../types/models';
import { receiverClockCheck } from './clockedPixels';
import { usePixelClock } from './PixelClockDialog';
import { pairingNote, receiverHostLabel, senderBoardCapacityFull, senderSupportsReceiver } from './receiverPick';
import { useSenderChange } from './SenderCompatibilityDialog';
import { modeName, receiverRequirement, senderModeWarning, shortName } from './senderMode';

const inputClass = 'w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';

interface ReceiverSettingsProps {
  project: Project;
  libraries: Libraries;
  controller: ProjectController;
  /** When set, renders only this receiver board (used by the diagram inspector). */
  receiverId?: string;
  receiverPlans?: ReceiverPowerPlan[];
}

export function ExpandedModeSetting({ project, controller, libraries }: ReceiverSettingsProps) {
  const { changeMode, hardwareDialog } = useSenderChange(project, libraries);
  const product = libraries.controllers.find(item => item.id === controller.controllerLibraryId);
  if (!product?.supportsExpandedMode) return null;
  const modeId = `expanded-mode-${controller.id}`;
  return <>
    {hardwareDialog}
    <label className={`grid cursor-pointer grid-cols-[auto_1fr] items-center gap-x-2 gap-y-1 rounded-lg border px-2.5 py-2 hover:border-sky-500 ${controller.expandedMode
      ? 'border-sky-400 bg-sky-50 dark:border-sky-600 dark:bg-sky-950/40'
      : 'border-slate-200 dark:border-slate-700'}`}>
      <input type="checkbox" className="size-4 cursor-pointer accent-sky-600 dark:[color-scheme:dark]"
        aria-labelledby={modeId} aria-describedby={`${modeId}-help`}
        checked={controller.expandedMode ?? false} onChange={event => changeMode({ controller, expanded: event.target.checked })} />
      <span id={modeId} className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs font-semibold text-slate-700 dark:text-slate-200">
        Expanded mode
        <span className="rounded bg-slate-100 px-1.5 text-[10px] font-medium tabular-nums text-slate-600 dark:bg-slate-800 dark:text-slate-300">{product.ports * 2} data outputs</span>
      </span>
      <span id={`${modeId}-help`} className="col-start-2 text-[11px] leading-4 text-slate-600 dark:text-slate-400">
        Data only, with half the pixel limit per output. Power outputs stay the same.
      </span>
    </label>
  </>;
}

/** Compact receiver-board editor for long-range senders: connection, model, RJ45 port, and removal. */
export function ReceiverSettings({ project, libraries, controller, receiverId, receiverPlans }: ReceiverSettingsProps) {
  const addReceiver = useAppStore((state) => state.addReceiver);
  const updateReceiver = useAppStore((state) => state.updateReceiver);
  const deleteProjectReceiver = useAppStore((state) => state.deleteProjectReceiver);
  const reorderChainReceiver = useAppStore((state) => state.reorderChainReceiver);
  const updateRun = useAppStore((state) => state.updateRun);
  const { reviewClock, reviewHardware, reviewSwitch, clockDialog } = usePixelClock(project, libraries);
  const product = libraries.controllers.find((candidate) => candidate.id === controller.controllerLibraryId);
  const longRange = longRangeSpec(product);
  if (!product || !longRange) return null;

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
  const expanded = Boolean(product.supportsExpandedMode && controller.expandedMode);

  // Other-mode models are guidance for switching the sender, not selectable on this jack.
  const normalIds = receiverIdsForMode(product, false);
  const expandedIds = product.supportsExpandedMode ? receiverIdsForMode(product, true) : [];

  const senderOptions = project.controllers.flatMap((candidate) => {
    const senderProduct = libraries.controllers.find((item) => item.id === candidate.controllerLibraryId);
    if (!senderProduct?.longRange) return [];
    return [{
      id: candidate.id,
      label: candidate.label,
      product: senderProduct,
      instance: candidate,
    }];
  });

  const names = (ids: string[], inExpandedMode: boolean) => ids.map((id) => {
    const name = shortName(libraries.receivers.find((r) => r.id === id)?.name ?? id);
    return name + pairingNote(product, inExpandedMode, id);
  }).join(', ');
  const sameLists = normalIds.join('|') === expandedIds.join('|');
  const modeNotice = expandedIds.length > 0
    ? sameLists
      ? `Both modes: ${names(normalIds, false)}.`
      : `Normal Mode: ${names(normalIds, false) || 'none'}. Expanded Mode: ${names(expandedIds, true)}.`
    : undefined;

  const renderBoard = (board: ProjectReceiver) => {
    const receiverProduct = libraries.receivers.find((candidate) => candidate.id === board.receiverProductId);
    const capacity = receiverProduct ? receiverCapacity(product, controller, receiverProduct) : undefined;
    const occupied = new Set(boards.filter((candidate) => candidate.id !== board.id && candidate.senderPort !== undefined).map((candidate) => candidate.senderPort));
    const validNow = compatible.some((receiver) => receiver.id === board.receiverProductId);
    const wrongMode = !validNow && (expanded ? normalIds : expandedIds).includes(board.receiverProductId);
    const offerNormalMode = wrongMode && expanded && !chained && receiverProduct
      && !senderModeWarning({ controller, libraries, expanded: false });
    const reviewReceiver = (sender: ProjectController, port?: number) => {
      const request = receiverRequirement(project, libraries, sender, board);
      reviewHardware({ ...request, port }, request.message);
    };
    const setPort = (value: string) => {
      const senderPort = value === '' ? undefined : Number(value);
      if (senderPort !== undefined && !validNow) return reviewReceiver(controller, senderPort);
      updateReceiver(project.id, controller.id, board.id, { senderPort });
    };
    const moveToSender = (id: string) => {
      const sender = senderOptions.find(item => item.id === id);
      if (!sender || id === controller.id || !receiverProduct) return;
      const senderPort = firstChainPortWithCapacity(sender.instance, sender.product, receiverProduct, libraries);
      if (senderPort === undefined) return;
      const move = (mode?: 'normal') => updateReceiver(project.id, controller.id, board.id, { senderPort }, id, mode);
      const clock = receiverClockCheck(project, libraries, controller, board, sender.instance, senderPort);
      if (clock?.issue.kind === 'blocked') return reviewHardware({
        controller: sender.instance, expanded: false, receiver: board, port: senderPort,
      }, clock.issue.reason);
      if (clock) return reviewClock([clock], () => move('normal'));
      if (senderSupportsReceiver(sender, receiverProduct.id)) return move();
      reviewReceiver(sender.instance, senderPort);
    };
    const partial = validNow && partialPixLitePairing(product, expanded, board.receiverProductId);
    const dataOnly = capacity?.dataOnly;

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
            <select aria-label={`Model for ${board.label}`} className={`${inputClass} mt-0.5`} value={board.receiverProductId}
              onChange={event => {
                const receiverProductId = event.target.value;
                const clock = receiverClockCheck(project, libraries, controller, { ...board, receiverProductId }, controller);
                if (clock?.issue.kind === 'blocked') return reviewHardware({
                  controller, receiver: { ...board, receiverProductId }, expanded: false,
                }, clock.issue.reason);
                if (clock) return reviewClock([clock]);
                updateReceiver(project.id, controller.id, board.id, { receiverProductId });
              }}>
              {!validNow && receiverProduct && <option value={receiverProduct.id} disabled>{shortName(receiverProduct.name)} ({wrongMode ? `requires ${modeName(!expanded)}` : 'incompatible'})</option>}
              {!receiverProduct && <option value={board.receiverProductId} disabled>Missing product</option>}
              {compatible.map(receiver => <option key={receiver.id} value={receiver.id}>{shortName(receiver.name)}{pairingNote(product, expanded, receiver.id)}</option>)}
            </select>
          </label>
          <label className="text-[10px] font-medium text-slate-500">{chained ? 'Chain (RJ45)' : 'RJ45 output'}
            <select aria-label={`RJ45 output for ${board.label}`} className={`${inputClass} mt-0.5`} value={board.senderPort?.toString() ?? ''} onChange={event => setPort(event.target.value)}>
              <option value="">Disconnected</option>
              {board.senderPort !== undefined && !ports.includes(board.senderPort) && (
                <option value={board.senderPort} disabled>RJ45 {board.senderPort} (inactive in this configuration)</option>
              )}
              {ports.map((port) => {
                if (!chained) return <option key={port} value={port} disabled={!receiverProduct || occupied.has(port)}>
                  RJ45 {port}{occupied.has(port) ? ' (in use)' : offerNormalMode ? ' (Normal Mode)' : !validNow ? ' (review hardware)' : ''}
                </option>;
                const used = chainSlotsUsed(controller, port, libraries, board.id);
                const needed = receiverChainSlots(receiverProduct);
                const fits = slotCapacity - used >= needed;
                return <option key={port} value={port} disabled={!validNow || !fits}>{chainName(port)} ({used}/{slotCapacity} slots{fits ? '' : ` — needs ${needed}`})</option>;
              })}
            </select>
          </label>
          {senderOptions.length > 1 && (
            <label className="text-[10px] font-medium text-slate-500">Sender
              <select aria-label={`Sender for ${board.label}`} className={`${inputClass} mt-0.5`} value={controller.id} onChange={event => moveToSender(event.target.value)}>
                {senderOptions.map((sender) => {
                  if (sender.id === controller.id) return <option key={sender.id} value={sender.id}>{sender.label}</option>;
                  const senderCompatible = receiverProduct && senderSupportsReceiver(sender, board.receiverProductId);
                  const full = senderBoardCapacityFull(sender, libraries, board.receiverProductId);
                  const normal = !senderCompatible && sender.instance.expandedMode && sender.product.supportsExpandedMode
                    && receiverIdsForMode(sender.product, false).includes(board.receiverProductId)
                    && !senderModeWarning({ controller: sender.instance, libraries, expanded: false });
                  const blocked = !receiverProduct || (!senderCompatible && (chained || isChainSender(sender.product))) || full;
                  return (
                    <option key={sender.id} value={sender.id} disabled={blocked}>
                      {blocked ? `${sender.label} (${full ? 'full' : 'incompatible'})` : normal ? `${sender.label} (Normal Mode)`
                        : !senderCompatible ? `${sender.label} (review hardware)` : receiverHostLabel(sender, board.receiverProductId)}
                    </option>
                  );
                })}
              </select>
            </label>
          )}
        </div>
        <div className="mt-1 text-[10px] tabular-nums text-slate-500">
          {!receiverProduct ? 'Missing receiver product' : validNow && capacity ? (
            <>
              {capacity.outputs} data {capacity.outputs === 1 ? 'run' : 'runs'} · up to {capacity.maxPixelsPerOutput}
              {capacity.maxRgbwPixelsPerOutput ? ` RGB or ${capacity.maxRgbwPixelsPerOutput} RGBW` : ''} px/run{dataOnly ? ' · data-only' : ''}
            </>
          ) : 'No active outputs'}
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
        {validNow && board.receiverProductId === pixLiteReceivers.r1f.id && capacity?.outputs === 2 && (
          <p className="mt-1 text-xs font-medium text-amber-800 dark:text-amber-300">Both data-only strips share one connector: 10 A total, not per strip.</p>
        )}
        {partial === 'shared-connectors' && (
          <div className="mt-1 rounded border border-amber-300 bg-amber-50 p-1.5 text-[10px] text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
            Partial support. Four data-only strips share two power connectors. Advatek recommends the R4D-S.
          </div>
        )}
        {partial === 'limited-pinout' && (
          <div className="mt-1 rounded border border-amber-300 bg-amber-50 p-1.5 text-[10px] text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
            Partial support: use the expanded wiring layout with sender Expanded Mode OFF. No clock or SPI.{' '}
            <a className="underline" href="https://www.advateklighting.com/en-us/insights/selecting-a-long-range-transmitter-and-receiver-for-your-project" target="_blank" rel="noopener noreferrer">Advatek pairing guide</a>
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
            const proceed = () => updateRun(project.id, runId, { powerReceiverId: board.id, receiverPowerOutput: output });
            if (run.psuInstanceId || run.distroInstanceId || (run.powerReceiverId && run.powerReceiverId !== board.id)) {
              return reviewSwitch({
                title: 'Switch power feeds?',
                reason: <>This will replace the existing power feed for <strong>{run.name}</strong>.</>,
                detail: { title: 'New power connection', content: `${board.label} P${output} to ${run.name}` },
                proceed,
              });
            }
            proceed();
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
                {spec.voltages.join(' / ')} V · {spec.outputs === 1 ? '1 power connector' : `max ${spec.maxAmpsPerOutput} A per output`} · {spec.maxAmps} A total
                {validNow && (dataOnly ? ' · data + DC ± (no clock)' : ' · data + clock, DC ±')}
              </div>
              {spec.operatingCurrent && (
                <p className="mt-0.5 text-[10px] text-slate-600 dark:text-slate-400">
                  {spec.outputs} fused outputs. Board operating current: {spec.operatingCurrent.amps} A at {spec.operatingCurrent.voltage} V.
                  {spec.coolingAboveVolts && ` Check cooling above ${spec.coolingAboveVolts} V.`}
                </p>
              )}
              {board.receiverProductId === pixLiteReceivers.r1f.id && (
                <p className="mt-0.5 text-[10px] text-slate-600 dark:text-slate-400">
                  The <a className="underline" href="https://cdn.sanity.io/files/3y31615s/production/b42ac26afab3f1b0a64a36a746419e733b081c10.pdf" target="_blank" rel="noopener noreferrer">R1F-S datasheet</a> requires output fusing if the power supply can deliver more than 10 A.
                </p>
              )}
              {spec.outputFuse && (
                <p className="mt-0.5 text-[10px] text-slate-600 dark:text-slate-400">
                  {spec.outputFuse.amps} A {spec.outputFuse.type} fuse per output (protection only).{' '}
                  <a className="underline" href={spec.outputFuse.manualUrl} target="_blank" rel="noopener noreferrer">
                    {spec.outputFuse.hardwareRevision ? `Rev ${spec.outputFuse.hardwareRevision} manual` : 'Receiver manual'}
                  </a>
                </p>
              )}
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
                        <span className="text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                          P{output}{output <= (receiverProduct?.pixelGroundPorts ?? 0) && ` · GND ${output}`}
                          {dataLabel && <span className="font-normal text-slate-400"> · {dataLabel}</span>}
                        </span>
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
        {!validNow && !chained && receiverProduct && (
          <div className="mt-1 rounded border border-red-300 bg-red-50 p-1.5 text-[10px] text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">
            {wrongMode ? `${shortName(receiverProduct.name)} requires ${modeName(!expanded)} — it cannot drive outputs while the sender is in ${modeName(expanded)}.`
              : `${shortName(receiverProduct.name)} is not compatible with ${shortName(product.name)}.`}
            <button type="button" className="mt-1 block rounded border border-red-400 px-1.5 py-0.5 font-medium hover:bg-red-100 dark:hover:bg-red-900"
              onClick={() => reviewReceiver(controller)}>{wrongMode ? `Switch sender to ${modeName(!expanded)}` : 'Choose compatible hardware'}</button>
          </div>
        )}
      </div>
    );
  };

  if (receiverId) {
    const board = boards.find((candidate) => candidate.id === receiverId);
    if (!board) return null;
    return <div className="space-y-2">{clockDialog}{renderBoard(board)}</div>;
  }

  return (
    <section aria-label={`Receivers for ${controller.label}`} className="rounded-md border border-sky-200 bg-sky-50/50 p-2.5 dark:border-sky-900 dark:bg-sky-950/20">
      {clockDialog}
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
      {modeNotice && <p className="mt-1.5 text-[10px] text-slate-500 dark:text-slate-400">{modeNotice} Switching modes disconnects manual strips on lost outputs.</p>}
      <button type="button" className="mt-1.5 inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
        disabled={!compatible.length || senderBoardCapacityFull({ product, instance: controller }, libraries, compatible[0].id)}
        onClick={() => addReceiver(project.id, controller.id)}>
        <Plus size={12} />Add receiver
      </button>
    </section>
  );
}
