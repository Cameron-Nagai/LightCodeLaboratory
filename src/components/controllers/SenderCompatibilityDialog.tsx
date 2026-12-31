import { Cable, CircuitBoard } from 'lucide-react';
import { useId, useState } from 'react';
import { partialPixLitePairing } from '../../engine/pixLite';
import { controllerMaxPixelsPerPort, controllerOutputs, controllerPortCount, receiverCapacity, senderPortNumbers, senderWidth } from '../../engine/receivers';
import { useWorkspaceStore } from '../../store/useAppStore';
import type { ControllerProduct, Libraries, Project, ProjectController, ReceiverProduct } from '../../types/models';
import { SwitchDialog, useSwitchDialog } from '../common/SwitchDialog';
import { pairingNote } from './receiverPick';
import { replaceReceivers, senderChoices, senderPatch, type HardwareRequest, type SenderChoices, type SenderPatch } from './senderChoices';
import { describeReceiver, lostExpandedStrips, modeName, senderModeWarning, shortName, type SenderChange } from './senderMode';

interface Prompt {
  project: Project;
  libraries: Libraries;
  request: HardwareRequest;
  warning: string;
  choices: SenderChoices;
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

function wiringImpact(lost: string[], { disconnect, port }: HardwareRequest) {
  if (!disconnect && !lost.length) return;
  return <>
    {disconnect && <p>This will unplug {disconnect.label} from RJ45 {port}.</p>}
    {!!lost.length && <p><strong>Data will disconnect:</strong> {lost.join(', ')}. These outputs are not available in the new configuration.</p>}
  </>;
}

function SenderCompatibilityDialog({ request, project, libraries, choices, warning, close, apply }: Prompt & { close: () => void }) {
  const title = useId();
  const [selected, select] = useState<ProjectController | 'receivers'>();
  const [picks, setPicks] = useState<Record<string, string>>({});
  const { controller, receiver, port, expanded, clock } = request;
  const next = selected === 'receivers' ? replaceReceivers(choices, picks) : selected;
  const preview = next && senderPatch(project, libraries, next, clock);
  const changingReceiver = receiver && controller.receivers?.some(item => item.id === receiver.id && item.receiverProductId !== receiver.receiverProductId);
  const reason = port ? warning.split('\n')[0]
    : clock || changingReceiver || !choices.replacements.length ? warning
    : <><strong>{controller.label}</strong> ({modelName(choices.current)}) cannot use {choices.replacements.length === 1 ? 'this receiver' : 'these receivers'} in {modeName(expanded)}.</>;
  const sockets = [...new Set(clock?.map(({ socket }) => socket?.receiver
    ? `${describeReceiver(socket.receiver, libraries)} · RJ45 ${socket.receiver.senderPort} · Out ${socket.output}`
    : socket?.label ?? 'Automatic port'))];
  const affected = choices.replacements.filter(({ board }) => !(port && board.id === receiver?.id)
    && !clock?.some(item => item.socket?.receiver?.id === board.id));
  const detail = {
    title: port || clock ? 'Requested connection' : affected.length ? `Affected receiver${affected.length === 1 ? '' : 's'}` : 'Current controller',
    content: <>
      {port && receiver && <p>{controller.label}: {describeReceiver(receiver, libraries)} · RJ45 {port}</p>}
      {sockets.map(socket => <p key={socket}>{controller.label}: {socket}</p>)}
      {affected.map(({ board }) =>
        <p key={board.id}>{board.senderPort && <strong>RJ45 {board.senderPort} · </strong>}{describeReceiver(board, libraries)}</p>)}
      {!port && !clock && !affected.length && <p>{controller.label} · {modelName(choices.current)} · {modeName(Boolean(controller.expandedMode))}</p>}
    </>,
  };
  const heading = 'mb-2 flex items-center gap-2 text-sm font-semibold';
  return <SwitchDialog title="Choose compatible hardware" reason={reason} detail={detail} close={close}
    impact={wiringImpact(preview?.lost ?? [], request)} disabled={!preview} proceed={() => { if (preview) apply(preview.patch); }}>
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
  </SwitchDialog>;
}

export function useSenderChange(project: Project, libraries: Libraries) {
  const workspace = useWorkspaceStore();
  const { reviewSwitch, switchDialog } = useSwitchDialog(project, libraries);
  const [prompt, setPrompt] = useState<Prompt>();
  const reviewHardware = (request: HardwareRequest, warning: string, commit?: Prompt['apply'], choices = senderChoices(project, libraries, request)) => {
    if (!choices || (!choices.controllers.length && !choices.canReplace)) {
      return reviewSwitch({ title: 'Incompatible hardware', reason: warning });
    }
    const apply = (patch: SenderPatch) => {
      const state = workspace.getState();
      if (!state.projects.includes(project) || state.libraries !== libraries) return;
      if (commit) commit(patch);
      else state.updateProject(project.id, patch);
    };
    const choose = () => setPrompt({ project, libraries, request, choices, warning, apply });
    const { receiver, controller, expanded } = request;
    if (!receiver || !choices.modeSwitch) return choose();

    const mode = modeName(expanded);
    const port = request.port ?? receiver.senderPort;
    const { patch, lost } = senderPatch(project, libraries, choices.modeSwitch);
    const model = libraries.receivers.find(item => item.id === receiver.receiverProductId);
    const partial = model && partialPixLitePairing(choices.current, expanded, model.id);
    reviewSwitch({
      title: `Switch to ${mode}?`,
      reason: <><strong>{describeReceiver(receiver, libraries)}</strong> requires {mode}. {controller.label} is in {modeName(!expanded)}.</>,
      detail: {
        title: port ? `Connection in ${mode}` : `Controller in ${mode}`,
        content: <>
          <p>{controller.label}: {receiver.label}{port ? ` · RJ45 ${port}` : ' stays disconnected until you choose a jack.'}</p>
          {partial && <p className="mt-1 text-xs">{receiverDetail(choices.current, choices.modeSwitch, model)}</p>}
        </>,
      },
      impact: wiringImpact(lost, request),
      proceed: () => apply(patch),
      alternatives: choices.controllers.length > 1 ? choose : undefined,
    });
  };
  const changeMode = (request: SenderChange) => {
    const { controller, expanded } = request;
    const warning = senderModeWarning({ project, controller, libraries, expanded });
    if (warning) return reviewHardware(request, warning);
    const proceed = () => workspace.getState().updateProjectController(project.id, controller.id, { expandedMode: expanded || undefined });
    const lost = expanded ? [] : lostExpandedStrips(project, controller, libraries);
    if (!lost.length) return proceed();

    const choices = senderChoices(project, libraries, request);
    const count = controllerOutputs({ ...controller, expandedMode: undefined }, libraries).length;
    reviewSwitch({
      title: 'Switch to Normal Mode?',
      reason: <><strong>{controller.label}</strong> uses outputs that are only available in Expanded Mode.</>,
      detail: { title: 'Outputs in Normal Mode', content: `${controller.label}: ${count} data output${count === 1 ? '' : 's'}` },
      impact: wiringImpact(lost.map(run => run.name), request),
      proceed,
      alternatives: choices?.controllers.some(item => item.controllerLibraryId !== controller.controllerLibraryId)
        ? () => reviewHardware(request, `Switching ${controller.label} to Normal Mode would disconnect ${lost.map(run => run.name).join(', ')}. A larger controller can keep these outputs.`, undefined, choices)
        : undefined,
    });
  };
  const hardwareDialog = prompt && prompt.project === project && prompt.libraries === libraries
    ? <SenderCompatibilityDialog {...prompt} close={() => setPrompt(undefined)} />
    : switchDialog;
  return { changeMode, reviewHardware, reviewSwitch, hardwareDialog };
}
