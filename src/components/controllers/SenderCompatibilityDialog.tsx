import { AlertTriangle, Cable, CircuitBoard, X } from 'lucide-react';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { partialPixLitePairing } from '../../engine/pixLite';
import { controllerMaxPixelsPerPort, controllerPortCount, receiverCapacity, senderPortNumbers, senderWidth } from '../../engine/receivers';
import { useWorkspaceStore } from '../../store/useAppStore';
import type { ControllerProduct, Libraries, Project, ProjectController, ReceiverProduct } from '../../types/models';
import { pairingNote } from './receiverPick';
import { replaceReceivers, senderChoices, senderPatch, type HardwareRequest, type SenderChoices, type SenderPatch } from './senderChoices';
import { approveSenderMode, describeReceiver, lostExpandedStrips, modeName, senderModeWarning, shortName, type SenderChange } from './senderMode';

interface Prompt {
  project: Project;
  libraries: Libraries;
  request: HardwareRequest;
  warning: string;
  choices?: SenderChoices;
  apply: (patch: SenderPatch) => void;
}

const modelName = (product: ControllerProduct) => shortName(product.name).replace(/ \(Long Range\)$/, '');

function receiverDetail(product: ControllerProduct, target: ProjectController, model: ReceiverProduct) {
  const partial = partialPixLitePairing(product, Boolean(target.expandedMode), model.id);
  if (partial === 'shared-connectors') return 'Partial support: 4 data outputs share 2 power connectors.';
  if (partial === 'limited-pinout') return 'Partial support: 2 data outputs share 1 connector. No clock.';
  const capacity = receiverCapacity(product, target, model);
  return `${capacity.outputs} ${capacity.dataOnly ? 'data' : 'data + clock'} output${capacity.outputs === 1 ? '' : 's'}`;
}

function controllerDetail(model: ControllerProduct, candidate: ProjectController, receiverId?: string) {
  const dataOnly = candidate.expandedMode || model.clocklessOnly;
  if (!model.longRange) {
    return `${controllerPortCount(model, candidate)} ${dataOnly ? 'data' : 'data + clock'} outputs · ${controllerMaxPixelsPerPort(model, candidate)} RGB pixels per output`;
  }
  const width = senderWidth(model, candidate);
  const ports = senderPortNumbers(model, candidate).length;
  const limited = candidate.receivers?.filter(board => (board.senderPort !== undefined || board.id === receiverId)
    && partialPixLitePairing(model, Boolean(candidate.expandedMode), board.receiverProductId));
  const signal = dataOnly ? 'data ' : limited?.length ? '' : 'data + clock ';
  const detail = `${ports} RJ45 ports · ${width} ${signal}output${width === 1 ? '' : 's'} per port`;
  if (!limited?.length) return detail;
  const jacks = limited.map(board => board.senderPort ? `RJ45 ${board.senderPort}` : board.label).join(', ');
  const limitation = candidate.expandedMode ? 'R2F-S shares 2 power connectors across 4 data outputs' : 'R1F-S is data-only, no clock';
  return `${detail}. Partial support on ${jacks}: ${limitation}.`;
}

function Choice({ group, checked, onSelect, name, detail }: {
  group: string; checked: boolean; onSelect: () => void; name: string; detail: string;
}) {
  return <label className={`flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2.5 hover:border-sky-500 focus-within:ring-2 focus-within:ring-sky-500 ${checked
    ? 'border-sky-500 bg-sky-50 dark:bg-sky-950/70' : 'border-slate-300 dark:border-slate-600'}`}>
    <input type="radio" name={group} checked={checked} onChange={onSelect} className="size-4 shrink-0 accent-sky-600 dark:[color-scheme:dark]" />
    <span className="min-w-0">
      <span className="block font-semibold">{name}</span>
      <span className="block text-xs leading-5 text-slate-600 dark:text-slate-300">{detail}</span>
    </span>
  </label>;
}

function SenderCompatibilityDialog({ request, project, libraries, choices, warning, close, apply }: Prompt & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [selected, select] = useState<ProjectController | 'receivers'>();
  const [picks, setPicks] = useState<Record<string, string>>({});
  const { controller, receiver, port, expanded, clock } = request;
  const available = choices && (choices.controllers.length > 0 || choices.canReplace);
  const next = selected === 'receivers' ? choices && replaceReceivers(choices, picks) : selected;
  const preview = next && senderPatch(project, libraries, next, clock);
  const changingReceiver = receiver && controller.receivers?.some(item => item.id === receiver.id && item.receiverProductId !== receiver.receiverProductId);
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  const heading = 'mb-2 flex items-center gap-2 text-sm font-semibold';
  return <dialog ref={dialog} aria-labelledby={title} aria-describedby={`${title}-reason`}
    onKeyDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); close(); }}
    className="m-auto w-[min(30rem,calc(100vw-1.5rem))] max-w-none overflow-hidden rounded-xl border border-slate-300 bg-white p-0 text-sm leading-5 text-slate-900 shadow-2xl backdrop:bg-slate-950/60 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100">
    <div className="flex max-h-[90dvh] flex-col">
      <header className="flex shrink-0 items-center gap-2 pl-4 pr-2 py-2 sm:pl-5">
        <AlertTriangle size={20} className="shrink-0 text-amber-500" />
        <h2 id={title} className="flex-1 text-base font-semibold">{available ? 'Choose compatible hardware' : 'Incompatible hardware'}</h2>
        <button type="button" aria-label="Close" onClick={close} className="grid size-10 place-items-center rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"><X size={18} /></button>
      </header>
      <div className="min-h-0 space-y-4 overflow-y-auto break-words px-4 pb-4 sm:px-5">
        {available ? <>
          <div id={`${title}-reason`} className="space-y-2 rounded-lg bg-amber-50 p-3 text-amber-950 dark:bg-amber-950 dark:text-amber-100">
            {port && receiver ? <p><strong>{controller.label}</strong> ({modelName(choices.current)}) · RJ45 {port}</p>
              : clock || changingReceiver || !choices.replacements.length ? <p>{warning}</p>
              : <p><strong>{controller.label}</strong> ({modelName(choices.current)}) cannot use {choices.replacements.length === 1 ? 'this receiver' : 'these receivers'} in {modeName(expanded)}.</p>}
            {port && <p>{warning.split('\n')[0]}</p>}
            {request.disconnect && <p>This will unplug {request.disconnect.label} from RJ45 {port}.</p>}
            {choices.replacements.map(({ board }) => <p key={board.id} className="flex flex-wrap items-baseline gap-x-2 font-medium">
              {board.senderPort && <span className="font-mono text-xs font-bold">RJ45 {board.senderPort}</span>}
              <span>{describeReceiver(board, libraries)}</span>
            </p>)}
          </div>
          {choices.controllers.length > 0 && <section>
            <h3 className={heading}><CircuitBoard size={17} />{!choices.current.longRange ? 'Compatible controllers'
              : changingReceiver ? 'Use the selected receiver'
              : 'Keep the receivers'}</h3>
            <div className="space-y-2">
              {choices.controllers.map(candidate => {
                const model = libraries.controllers.find(item => item.id === candidate.controllerLibraryId)!;
                const same = model.id === choices.current.id;
                const mode = modeName(Boolean(candidate.expandedMode));
                return <Choice key={model.id} group={title} checked={selected === candidate} onSelect={() => select(candidate)}
                  name={same ? `Switch ${controller.label} to ${mode}` : `Switch to ${model.longRange ? modelName(model) : model.name}`}
                  detail={`${same ? 'Keep ' + modelName(model) : mode} · ${controllerDetail(model, candidate, receiver?.id)}`} />;
              })}
            </div>
          </section>}
          {choices.canReplace && <section>
            <h3 className={heading}><Cable size={17} />Keep the {modelName(choices.current)} in {modeName(expanded)}</h3>
            <div className="space-y-2">
              {choices.replacements.length === 1 ? choices.replacements[0].models.map(model => {
                const board = choices.replacements[0].board;
                return <Choice key={model.id} group={title} checked={selected === 'receivers' && picks[board.id] === model.id}
                  onSelect={() => { select('receivers'); setPicks({ [board.id]: model.id }); }}
                  name={`Use ${shortName(model.name)}`} detail={receiverDetail(choices.current, choices.target, model)} />;
              }) : <>
                <Choice group={title} checked={selected === 'receivers'} onSelect={() => select('receivers')}
                  name={`Change ${choices.replacements.length} receivers`} detail="Choose a replacement for each jack." />
                {selected === 'receivers' && choices.replacements.map(({ board, models }) =>
                  <label key={board.id} className="block text-xs font-medium">
                    RJ45 {board.senderPort}: {board.label}
                    <select className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-2 text-sm dark:border-slate-600 dark:bg-slate-950"
                      value={picks[board.id] ?? ''} onChange={event => setPicks({ ...picks, [board.id]: event.target.value })}>
                      <option value="">Choose a receiver</option>
                      {models.map(model => <option key={model.id} value={model.id}>{shortName(model.name)}{pairingNote(choices.current, expanded, model.id)}</option>)}
                    </select>
                  </label>)}
              </>}
            </div>
          </section>}
        </> : <p id={`${title}-reason`} className="whitespace-pre-line">{warning}</p>}
      </div>
      <footer className="shrink-0 space-y-3 border-t border-slate-200 px-4 py-3 dark:border-slate-700 sm:px-5">
        {!!preview?.lost.length && <p role="alert" className="max-h-[18dvh] overflow-auto break-words text-amber-800 dark:text-amber-200">
          <strong>Data will disconnect:</strong> {preview.lost.join(', ')}. These outputs are not available in the new configuration.
        </p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={close} className="min-h-11 min-w-20 rounded-lg border border-slate-300 px-4 font-semibold hover:bg-slate-100 dark:border-slate-600 dark:hover:bg-slate-800">{available ? 'Cancel' : 'OK'}</button>
          {available && <button type="button" disabled={!preview} onClick={() => { if (preview) { close(); apply(preview.patch); } }}
            className="min-h-11 rounded-lg bg-sky-700 px-4 font-semibold text-white hover:bg-sky-600 disabled:cursor-not-allowed disabled:opacity-50">
            {port || clock ? 'Apply and connect' : 'Apply changes'}
          </button>}
        </div>
      </footer>
    </div>
  </dialog>;
}

export function useSenderChange(project: Project, libraries: Libraries) {
  const workspace = useWorkspaceStore();
  const [prompt, setPrompt] = useState<Prompt>();
  const reviewHardware = (request: HardwareRequest, warning: string, commit?: Prompt['apply'], choices = senderChoices(project, libraries, request)) => {
    const apply = (patch: SenderPatch) => {
      const state = workspace.getState();
      if (!state.projects.includes(project) || state.libraries !== libraries) return;
      if (commit) commit(patch);
      else state.updateProject(project.id, patch);
    };
    setPrompt({ project, libraries, request, choices, warning, apply });
  };
  const changeMode = (request: SenderChange) => {
    const change = { ...request, project, libraries };
    if (!request.expanded && !senderModeWarning(change)) {
      const lost = lostExpandedStrips(project, request.controller, libraries);
      if (lost.length) {
        const choices = senderChoices(project, libraries, request);
        if (choices?.controllers.some(item => item.controllerLibraryId !== request.controller.controllerLibraryId)) {
          return reviewHardware(request, `Switching ${request.controller.label} to Normal Mode would disconnect ${lost.map(run => run.name).join(', ')}. A larger controller can keep these outputs.`, undefined, choices);
        }
      }
    }
    if (approveSenderMode(change, warning => reviewHardware(request, warning))) {
      workspace.getState().updateProjectController(project.id, request.controller.id, { expandedMode: request.expanded || undefined });
    }
  };
  const hardwareDialog = prompt && prompt.project === project && prompt.libraries === libraries
    ? createPortal(<SenderCompatibilityDialog {...prompt} close={() => setPrompt(undefined)} />, document.body)
    : null;
  return { changeMode, reviewHardware, hardwareDialog };
}
