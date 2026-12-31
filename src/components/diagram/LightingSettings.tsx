import { useState } from 'react';
import { lostEthernetInputs } from '../../engine/controllerEthernet';
import { calculateDecoderDmxPlan, followsPsuVoltage, pruneLightingInputs, pwmLoad, signalNames } from '../../engine/lighting';
import { feetToMeters, formatLength, metersToFeet } from '../../engine/units';
import { useWorkspaceStore } from '../../store/useAppStore';
import { maxLightingPorts, type LightingModule } from '../../types/lighting';
import type { Project, UnitSystem, Voltage } from '../../types/models';
import { useSwitchDialog } from '../common/SwitchDialog';
import { CableGauge, CableLength, PwmLeadReading } from './CableFields';
import type { CableEdge } from './editorGraph';

const field = 'block min-w-0 text-xs font-medium text-slate-500 dark:text-slate-400';

function Numeric({ label, value, min = 0, max, integer, ports, change }: {
  label: string; value: number; min?: number; max?: number; integer?: boolean; ports?: boolean; change: (n: number) => void;
}) {
  const [draft, setDraft] = useState<string>();
  return <label className={field}>{label}
    <input type="number" min={min} max={ports ? maxLightingPorts : max} required step={ports || integer ? 1 : 'any'}
      value={draft ?? value} onChange={({ currentTarget: input }) => {
        setDraft(input.value);
        if (!ports && input.validity.valid && input.valueAsNumber >= min) change(input.valueAsNumber);
      }}
      onBlur={({ currentTarget: input }) => {
        // Don't remove connected ports midway through typing a multi-digit number.
        if (ports && input.validity.valid && input.valueAsNumber !== value) change(input.valueAsNumber);
        setDraft(undefined);
      }}
      onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
  </label>;
}

export function LightingSettings({ project, module, unitSystem, pwmLead, pwmHead, setup = false }: {
  project: Project; module: LightingModule; unitSystem: UnitSystem; pwmLead?: CableEdge; setup?: boolean;
  pwmHead?: Extract<LightingModule, { kind: 'pwmLed' }>;
}) {
  const store = useWorkspaceStore();
  const { reviewSwitch, switchDialog } = useSwitchDialog(project);
  const [wattsDraft, setWattsDraft] = useState<string>();
  const [universeDraft, setUniverseDraft] = useState<string>();
  const [addressDraft, setAddressDraft] = useState<string>();
  const imperial = unitSystem === 'imperial';
  const modules = project.lightingModules ?? [];
  const dmxPatch = module.kind === 'decoder'
    ? calculateDecoderDmxPlan(modules, project.assumptions.defaultStartUniverse, project.assumptions.artNetUniverseIndexing)
      .find((patch) => patch.decoderId === module.id)
    : undefined;
  const save = (next: LightingModule) => {
    const changed = modules.map(m => m.id === module.id ? next : m);
    const lightingModules = pruneLightingInputs(changed);
    const lost = lostEthernetInputs(project.controllers, lightingModules).map(controller => `${controller.label}: Ethernet input`);
    changed.forEach((target, index) => {
      const kept = lightingModules[index].inputs;
      if (kept.length === target.inputs.length) return;
      for (const link of target.inputs) {
        if (!kept.includes(link)) lost.push(`${target.label}: ${signalNames[link.signal]} input ${link.input}`);
      }
    });
    const proceed = () => store.getState().updateProject(project.id, { lightingModules });
    if (!lost.length) return proceed();
    reviewSwitch({
      title: 'Switch port configurations?',
      reason: <>The new port layout on <strong>{module.label}</strong> will disconnect {lost.length} {lost.length === 1 ? 'cable' : 'cables'}.</>,
      detail: { title: 'Inputs to disconnect', content: lost.join(', ') },
      proceed,
    });
  };
  const load = module.kind === 'pwmLed' ? pwmLoad(module, pwmHead?.brightness) : undefined;
  const chained = pwmHead && pwmHead.id !== module.id;
  return <>
    {switchDialog}
    <label className={field}>Label<input value={module.label} onChange={e => save({ ...module, label: e.target.value })} /></label>
    {module.kind !== 'decoder' && module.kind !== 'pwmLed' && <>
      <label className={field}>Power consumption (W)
        <input type="number" min="0.001" step="any" placeholder="Not set" value={wattsDraft ?? module.acWatts ?? ''}
          onChange={({ currentTarget: input }) => {
            setWattsDraft(input.value);
            if (input.validity.valid) save({ ...module, acWatts: input.value === '' ? undefined : input.valueAsNumber });
          }} onBlur={() => setWattsDraft(undefined)} />
      </label>
      <p className={field}>Enter the watts drawn at the outlet. This counts toward the connected breaker’s load.</p>
    </>}
    {module.kind === 'pwmLed' && load && <>
      <label className={field}>Size by
        <select value={module.sizing} onChange={e => save({ ...module, sizing: e.target.value === 'length' ? 'length' : 'count',
          lengthMeters: load.meters, ledCount: load.count })}>
          <option value="length">Length</option><option value="count">LED count</option>
        </select>
      </label>
      <div className="grid grid-cols-2 gap-3">
        {module.sizing === 'length'
          ? <Numeric label={imperial ? 'Length (ft)' : 'Length (m)'} min={0.000001}
              value={imperial ? Number(metersToFeet(module.lengthMeters).toFixed(6)) : module.lengthMeters}
              change={value => save({ ...module, lengthMeters: imperial ? feetToMeters(value) : value })} />
          : <Numeric label="LED count" min={1} integer value={module.ledCount} change={ledCount => save({ ...module, ledCount })} />}
        <Numeric label="LEDs/m" min={0.000001} value={module.ledsPerMeter} change={ledsPerMeter => save({ ...module, ledsPerMeter })} />
        <Numeric label="Watts per LED" min={0.000001} value={module.wattsPerLed} change={wattsPerLed => save({ ...module, wattsPerLed })} />
        {chained ? <p className={field}>Brightness cap<br />{pwmHead.brightness}% from {pwmHead.label}</p>
          : <Numeric label="Brightness cap (%)" max={100} value={module.brightness} change={brightness => save({ ...module, brightness })} />}
      </div>
      <p className="text-xs tabular-nums">{load.count} LEDs · {formatLength(load.meters, unitSystem)} · {load.fullWatts.toFixed(2)} W at full brightness</p>
      {pwmLead ? <>
        <h4 className="border-t border-slate-200 pt-3 text-sm font-semibold dark:border-slate-700">{chained ? 'Strip to strip cable' : 'Decoder to LED cable'}</h4>
        <div className="grid grid-cols-2 gap-3">
          <label className={field}>{setup ? 'Feed run length' : 'Lead length'} ({imperial ? 'ft' : 'm'})
            <CableLength key={`${pwmLead.id}:${unitSystem}`} edge={pwmLead} project={project} unitSystem={unitSystem} className="w-full" />
          </label>
          <label className={field}>Wire gauge
            <CableGauge edge={pwmLead} project={project} className="w-full" />
          </label>
        </div>
        <PwmLeadReading edge={pwmLead} />
        <p className={field}>Enter the one-way cable length, not the strip length. Current includes all downstream strips. Voltage at the LED includes upstream cable drops, not strip trace losses.</p>
      </> : <p className={field}>Connect PWM IN to a decoder output or another strip’s PWM OUT to set cable length and gauge.</p>}
      <p className={field}>Connect PWM OUT to the next strip’s PWM IN. All strips in a chain share the first strip’s brightness cap.</p>
    </>}
    {module.kind === 'showPc' && <>
      <Numeric ports label="Eth ports" min={1} value={module.artnetOut} change={artnetOut => save({ ...module, artnetOut })} />
      <p className={field}>Connect AC IN to mains. Connect Eth to a controller’s Eth input, switch, gateway or Art-Net decoder. Differential pixel receiver jacks are not Ethernet.</p>
    </>}
    {module.kind !== 'pwmLed' && module.kind !== 'showPc' && <>
      <div className="grid grid-cols-2 gap-3">
        {module.kind !== 'networkSwitch' && <>
          <Numeric ports label="DMX inputs" value={module.dmxIn} change={dmxIn => save({ ...module, dmxIn })} />
          <Numeric ports label="DMX outputs" value={module.dmxOut} change={dmxOut => save({ ...module, dmxOut })} />
        </>}
        <Numeric ports label="Eth (Art-Net) inputs" min={module.kind === 'networkSwitch' ? 1 : 0} value={module.artnetIn} change={artnetIn => save({ ...module, artnetIn })} />
        <Numeric ports label="Eth (Art-Net) outputs" value={module.artnetOut} change={artnetOut => save({ ...module, artnetOut })} />
        {module.kind === 'decoder' && <>
          <Numeric ports label="PWM outputs" value={module.pwmOut} change={pwmOut => save({ ...module, pwmOut })} />
          <label className={field}>Voltage
            <select value={followsPsuVoltage(module) ? 'auto' : module.voltage} onChange={e => save(e.target.value === 'auto'
              ? { ...module, autoInputVoltage: true }
              : { ...module, autoInputVoltage: false, voltage: Number(e.target.value) as Voltage })}>
              <option value="auto">Auto · {followsPsuVoltage(module) && module.psuInstanceId ? `${module.voltage} V` : 'Follow PSU'}</option>
              {[5, 12, 24, 48].map(v => <option key={v} value={v}>{v} V</option>)}
            </select>
          </label>
        </>}
      </div>
      {module.kind === 'decoder' && <p className={field}>Voltage applies to the DC input and all PWM outputs. Auto follows the connected PSU.</p>}
      <p className={field}>{module.kind === 'networkSwitch'
        ? `${module.artnetIn + module.artnetOut} Eth ports total. Place uplinks on top and device connections below. Use Art-Net Ethernet, not differential pixel data.`
        : 'Inputs are on top, outputs below. Drag DMX out to the next DMX input to chain boards. Eth carries Art-Net, not differential pixel data.'}</p>
      {module.kind === 'decoder' && <>
        <h4 className="border-t border-slate-200 pt-3 text-sm font-semibold dark:border-slate-700">DMX addressing</h4>
        <div className="grid grid-cols-2 gap-3">
          <label className={field}>Channel mode
            <select value={module.dmxChannels ?? 3} onChange={e => save({ ...module, dmxChannels: Number(e.target.value) === 4 ? 4 : 3 })}>
              <option value={3}>3 ch (RGB)</option>
              <option value={4}>4 ch (RGBW)</option>
            </select>
          </label>
          <label className={field}>DMX universe
            <input type="number" min="0" step="1" placeholder={dmxPatch ? `Auto · U${dmxPatch.universe}` : 'Auto'}
              value={universeDraft ?? module.dmxUniverse ?? ''}
              onChange={({ currentTarget: input }) => {
                setUniverseDraft(input.value);
                if (input.validity.valid) save({ ...module, dmxUniverse: input.value === '' ? undefined : Math.round(input.valueAsNumber) });
              }} onBlur={() => setUniverseDraft(undefined)} />
          </label>
          <label className={field}>DMX start address
            <input type="number" min="1" max="512" step="1" placeholder={dmxPatch ? `Auto · Ch ${dmxPatch.startChannel}` : 'Auto'}
              value={addressDraft ?? module.dmxStartChannel ?? ''}
              onChange={({ currentTarget: input }) => {
                setAddressDraft(input.value);
                if (input.validity.valid) save({ ...module, dmxStartChannel: input.value === '' ? undefined : Math.round(input.valueAsNumber) });
              }} onBlur={() => setAddressDraft(undefined)} />
          </label>
        </div>
        {dmxPatch && (
          <p className={`text-xs tabular-nums ${dmxPatch.overlap || dmxPatch.overflow ? 'font-medium text-amber-700 dark:text-amber-300' : 'text-slate-600 dark:text-slate-300'}`}>
            U{dmxPatch.universe} · Ch {dmxPatch.startChannel}–{dmxPatch.endChannel} ({dmxPatch.channels} ch{dmxPatch.isAutoAddress ? ', auto' : ', manual'})
            {dmxPatch.overflow ? ' · exceeds 512!' : dmxPatch.overlap ? ' · overlaps another decoder!' : ''}
          </p>
        )}
        <p className={field}>Connect a matching project PSU to DC. Each PWM output can drive a chain of strips. Loads exclude decoder overhead. Check channel and total ratings separately.</p>
      </>}
    </>}
    {!setup && !!module.inputs.length && <div className="space-y-1 border-t border-slate-200 pt-2 text-xs dark:border-slate-700">
      {module.inputs.map(i => <p key={`${i.signal}:${i.input}`}>{signalNames[i.signal]} in {i.input} &larr; {modules.find(m => m.id === i.source)?.label} · out {i.output}</p>)}
    </div>}
  </>;
}
