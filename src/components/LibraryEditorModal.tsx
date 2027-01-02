import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Copy, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import type { AccessoryProduct, ControllerProduct, DistroProduct, LedProduct, PowerSupplyProduct, ReceiverProduct } from '../types/models';
import { useAppStore } from '../store/useAppStore';
import { resizeLedProduct } from '../engine/load';
import { METRIC_WIRE_SPECS, parseWireGauge } from '../engine/constants';
import { formatWireGauge } from '../engine/units';
import { DEFAULT_STRIP_COPPER, ledResistance, STRIP_COPPER_WEIGHTS, stripCopperPreset } from '../engine/stripCopper';
import { controllerProductSchema, distroProductSchema, ledProductSchema, powerSupplyProductSchema } from '../types/schemas';

type LibraryCategory = 'leds' | 'controllers' | 'powerSupplies' | 'distros' | 'receivers' | 'accessories';
type Draft = LedProduct | ControllerProduct | PowerSupplyProduct | DistroProduct | ReceiverProduct | AccessoryProduct;

interface LibraryEditorModalProps {
  open: boolean;
  onClose: () => void;
  createModel?: {
    kind: 'controller' | 'psu' | 'distro' | 'led';
    label?: string;
    onApply: (product: ControllerProduct | PowerSupplyProduct | DistroProduct | LedProduct, label: string) => void;
  };
}

const categories: Array<{ id: LibraryCategory; label: string }> = [
  { id: 'leds', label: 'LEDs' },
  { id: 'controllers', label: 'Controllers' },
  { id: 'powerSupplies', label: 'Power Supplies' },
  { id: 'distros', label: 'Distros' },
  { id: 'receivers', label: 'Receivers' },
  { id: 'accessories', label: 'Accessories' },
];

function newId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`;
}

function blankLed(): LedProduct {
  return {
    id: newId('custom-led'), name: 'New Custom LED Product', type: 'strip', chip: 'custom', voltage: 12,
    protocol: 'single_wire', dataRateKhz: 800, colorOrder: 'RGB', channelsPerPixel: 3,
    unitMode: 'per_meter', pixelsPerUnit: 30, ledsPerPixel: 1, cutLengthMeters: 0.033, reelLengthMeters: 5,
    maxWattsPerUnit: 9, ...DEFAULT_STRIP_COPPER, maxRunLengthBeforeInjectionMeters: 5,
    pricePerReelOrUnit: 0, supplierLink: '', notes: '', verified: false, isCustom: true,
  };
}

function blankController(): ControllerProduct {
  return {
    id: newId('custom-controller'), name: 'New Custom Controller', ports: 4, maxPixelsPerPort: 500,
    maxPixelsTotal: 2000, protocolsSupported: ['Art-Net'], outputVoltages: [5, 12, 24], price: 0,
    supplierLink: '', notes: '', verified: false, isCustom: true,
  };
}

function blankPowerSupply(): PowerSupplyProduct {
  return {
    id: newId('custom-psu'), name: 'New Custom Power Supply', manufacturer: '', series: 'Custom', modelNumber: '',
    voltage: 12, wattage: 100, efficiency: 0.88, ipRating: 'IP20', price: 0, supplierLink: '', notes: '',
    verified: false, isCustom: true,
  };
}

function blankDistro(): DistroProduct {
  return {
    id: newId('custom-distro'), name: 'New Custom Distro', supportedVoltages: [5, 12, 24], continuousAmps: 50,
    inputCount: 1, inputMaxAmps: 50, outputCount: 8, outputMaxAmps: 10, price: 0,
    supplierLink: '', notes: '', verified: false, isCustom: true,
  };
}

function blankReceiver(): ReceiverProduct {
  return {
    id: newId('custom-receiver'), name: 'New Custom Receiver', outputs: 2, maxPixelsPerOutput: 1020, price: 0,
    supplierLink: '', notes: '', verified: false, isCustom: true,
  };
}

function blankAccessory(): AccessoryProduct {
  return {
    id: newId('custom-accessory'), name: 'New Custom Accessory', category: 'other', spec: '', unit: 'each', price: 0,
    quantityRule: 'manual', quantityMultiplier: 1, supplierLink: '', notes: '', verified: false, isCustom: true,
  };
}

function VerifiedBadge({ verified }: { verified: boolean }) {
  if (verified) {
    return <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-medium text-emerald-300"><CheckCircle2 size={13} />Verified</span>;
  }
  return <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-300"><AlertTriangle size={13} />Verify against datasheet</span>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-xs font-medium text-slate-400">
      {label}
      {children}
    </label>
  );
}

const inputClass = 'min-w-0 rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100 outline-none focus:border-sky-500';
const selectClass = inputClass;

function TextInput({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return <Field label={label}><input className={inputClass} value={value} onChange={(event) => onChange(event.target.value)} /></Field>;
}

function NumberInput({ label, value, step = 'any', onChange }: { label: string; value: number; step?: string; onChange: (value: number) => void }) {
  return <Field label={label}><input className={inputClass} type="number" step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} /></Field>;
}

function SelectInput<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: readonly T[]; onChange: (value: T) => void }) {
  return (
    <Field label={label}>
      <select className={selectClass} value={String(value)} onChange={(event) => {
        const raw = event.target.value;
        onChange((typeof value === 'number' ? Number(raw) : raw) as T);
      }}>
        {options.map((option) => <option key={String(option)} value={String(option)}>{option === 'per_run' ? 'Per strip' : option}</option>)}
      </select>
    </Field>
  );
}

function setField<T extends Draft>(draft: T, field: string, value: unknown): T {
  return { ...draft, [field]: value } as T;
}

function Choices<T extends string | number>({ label, values, options, change }: {
  label: string; values: T[]; options: readonly T[]; change: (values: T[]) => void;
}) {
  return <fieldset className="col-span-full flex flex-wrap gap-2">
    <legend className="mb-2 text-xs font-medium text-slate-400">{label}</legend>
    {options.map(option => {
      const active = values.includes(option);
      return <button key={option} type="button" aria-pressed={active}
        className={`rounded-md border px-3 py-1.5 text-xs font-medium ${active ? 'border-sky-500 bg-sky-950 text-sky-200' : 'border-slate-700 text-slate-400 hover:border-slate-500'}`}
        onClick={() => change(active ? values.filter(v => v !== option) : [...values, option])}>
        {option}{typeof option === 'number' ? ' V' : ''}
      </button>;
    })}
  </fieldset>;
}

export function LibraryEditorModal({ open, onClose, createModel }: LibraryEditorModalProps) {
  const libraries = useAppStore((state) => state.libraries);
  const recordUsage = useAppStore(state => state.recordUsage);
  const upsertLed = useAppStore((state) => state.upsertLed);
  const deleteLed = useAppStore((state) => state.deleteLed);
  const upsertController = useAppStore((state) => state.upsertController);
  const deleteController = useAppStore((state) => state.deleteController);
  const upsertPowerSupply = useAppStore((state) => state.upsertPowerSupply);
  const deletePowerSupply = useAppStore((state) => state.deletePowerSupply);
  const upsertDistro = useAppStore((state) => state.upsertDistro);
  const deleteDistro = useAppStore((state) => state.deleteDistro);
  const upsertAccessory = useAppStore((state) => state.upsertAccessory);
  const deleteAccessory = useAppStore((state) => state.deleteAccessory);
  const upsertReceiver = useAppStore((state) => state.upsertReceiver);
  const deleteReceiver = useAppStore((state) => state.deleteReceiver);
  const resetLibrariesToDefaults = useAppStore((state) => state.resetLibrariesToDefaults);
  const batchEdits = useAppStore((state) => state.batchEdits);

  const [category, setCategory] = useState<LibraryCategory>('leds');
  const [selectedId, setSelectedId] = useState<string>();
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [label, setLabel] = useState(createModel?.label ?? '');
  const [error, setError] = useState('');
  const modelKind = createModel?.kind;

  const items = libraries[category] as Draft[];
  const filteredItems = useMemo(() => {
    const query = search.trim().toLowerCase();
    return query ? items.filter((item) => item.name.toLowerCase().includes(query)) : items;
  }, [items, search]);

  useEffect(() => {
    if (!open) return;
    if (modelKind) {
      const product = modelKind === 'led' ? blankLed() : modelKind === 'controller' ? blankController() : modelKind === 'psu' ? blankPowerSupply() : blankDistro();
      setDraft({ ...product, name: '' });
      return;
    }
    const first = items[0];
    const selected = items.find((item) => item.id === selectedId) ?? first;
    setSelectedId(selected?.id);
    setDraft(selected ? structuredClone(selected) : null);
  }, [open, category, modelKind]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose]);

  if (!open) return null;

  const saveDraft = () => {
    if (!draft) return;
    const price = (item: Draft) => 'price' in item ? item.price : item.pricePerReelOrUnit;
    if (createModel) {
      const name = draft.name.trim();
      if (!name) return setError('Enter a model name.');
      const product = { ...draft, name };
      if ('wattage' in product) {
        product.modelNumber = product.modelNumber.trim() || name;
        if (product.efficiency > 1) return setError('Efficiency must be greater than 0 and at most 1.');
      }
      if ('maxPixelsPerPort' in product && (!product.protocolsSupported.length || !product.outputVoltages.length)) {
        return setError('Select at least one protocol and one output voltage.');
      }
      const result = 'wattage' in product ? powerSupplyProductSchema.safeParse(product)
        : 'pixelsPerUnit' in product ? ledProductSchema.safeParse(product)
        : 'outputCount' in product ? distroProductSchema.safeParse(product) : controllerProductSchema.safeParse(product);
      if (!result.success) {
        const issue = result.error.issues[0];
        return setError(`${issue.path.join(' ').replace(/([A-Z])/g, ' $1')}: ${issue.message}`);
      }
      const model = result.data;
      batchEdits(() => {
        if ('wattage' in model) upsertPowerSupply(model);
        else if ('pixelsPerUnit' in model) upsertLed(model);
        else if ('outputCount' in model) upsertDistro(model);
        else upsertController(model);
        createModel.onApply(model, label.trim() || name);
      });
      if (price(draft)) recordUsage('catalog_price_changed');
      onClose();
      return;
    }
    if ('pixelsPerUnit' in draft) upsertLed(draft);
    else if ('maxPixelsPerPort' in draft) upsertController(draft);
    else if ('outputCount' in draft) upsertDistro(draft);
    else if ('maxPixelsPerOutput' in draft) upsertReceiver(draft);
    else if ('wattage' in draft) upsertPowerSupply(draft);
    else upsertAccessory(draft);
    const previous = items.find(item => item.id === draft.id);
    if (previous && price(draft) !== price(previous)) recordUsage('catalog_price_changed');
  };

  const addItem = () => {
    const product = category === 'leds' ? blankLed() : category === 'controllers' ? blankController() : category === 'powerSupplies' ? blankPowerSupply() : category === 'distros' ? blankDistro() : category === 'receivers' ? blankReceiver() : blankAccessory();
    if ('pixelsPerUnit' in product) upsertLed(product);
    else if ('maxPixelsPerPort' in product) upsertController(product);
    else if ('outputCount' in product) upsertDistro(product);
    else if ('maxPixelsPerOutput' in product) upsertReceiver(product);
    else if ('wattage' in product) upsertPowerSupply(product);
    else upsertAccessory(product);
    setSelectedId(product.id);
    setDraft(product);
  };

  const duplicateItem = () => {
    if (!draft) return;
    const copy = { ...structuredClone(draft), id: newId(`custom-${category}`), name: `${draft.name} Copy`, isCustom: true, verified: false } as Draft;
    if ('pixelsPerUnit' in copy) upsertLed(copy);
    else if ('maxPixelsPerPort' in copy) upsertController(copy);
    else if ('outputCount' in copy) upsertDistro(copy);
    else if ('maxPixelsPerOutput' in copy) upsertReceiver(copy);
    else if ('wattage' in copy) upsertPowerSupply(copy);
    else upsertAccessory(copy);
    setSelectedId(copy.id);
    setDraft(copy);
  };

  const deleteItem = () => {
    if (!draft || !window.confirm(`Delete "${draft.name}" from the library?`)) return;
    if ('pixelsPerUnit' in draft) deleteLed(draft.id);
    else if ('maxPixelsPerPort' in draft) deleteController(draft.id);
    else if ('outputCount' in draft) deleteDistro(draft.id);
    else if ('maxPixelsPerOutput' in draft) deleteReceiver(draft.id);
    else if ('wattage' in draft) deletePowerSupply(draft.id);
    else deleteAccessory(draft.id);
    setSelectedId(undefined);
    setDraft(null);
  };

  const update = (field: string, value: unknown) => {
    setError('');
    setDraft((current) => current ? setField(current, field, value) : current);
  };

  const updateLedPower = (patch: Partial<Pick<LedProduct, 'pixelsPerUnit' | 'ledsPerPixel' | 'maxWattsPerUnit' | 'maxWattsPerPixel'>>) => {
    setDraft((current) => {
      if (!current || !('pixelsPerUnit' in current)) return current;
      const next = { ...current, ...patch };
      if (current.type === 'strip' && ('ledsPerPixel' in patch || 'pixelsPerUnit' in patch)) {
        if (!Number.isFinite(next.pixelsPerUnit) || next.pixelsPerUnit <= 0) return current;
        return resizeLedProduct(current, next.pixelsPerUnit, next.ledsPerPixel ?? 1);
      }
      // Preserve the equivalent per-unit rating when switching back from per-pixel entry.
      const wattsPerPixel = next.maxWattsPerPixel ?? current.maxWattsPerPixel;
      const maxWattsPerUnit = wattsPerPixel === undefined ? next.maxWattsPerUnit : wattsPerPixel * next.pixelsPerUnit;
      if (!Number.isFinite(next.pixelsPerUnit) || next.pixelsPerUnit <= 0 || !Number.isFinite(maxWattsPerUnit) || maxWattsPerUnit < 0) return current;
      return { ...next, maxWattsPerUnit };
    });
  };
  const ledWattsPer = draft && 'pixelsPerUnit' in draft && draft.unitMode === 'per_unit' ? 'unit' : 'metre';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section role="dialog" aria-modal="true" aria-labelledby="library-editor-title" className={`flex w-full flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900 shadow-2xl ${createModel ? 'max-h-[92dvh] max-w-3xl' : 'h-[85vh] max-w-6xl'}`}>
        <header className="flex items-center justify-between gap-2 border-b border-slate-800 p-3 sm:px-5 sm:py-4">
          <div>
            <h2 id="library-editor-title" className="text-lg font-semibold text-slate-100">{createModel ? `Add custom ${modelKind === 'led' ? 'LED product' : modelKind === 'psu' ? 'power supply' : modelKind === 'distro' ? 'distribution board' : 'controller'}` : 'Library Editor'}</h2>
            <p className="text-xs text-slate-400">Seeded values are estimates. Confirm specifications before ordering or installation.</p>
          </div>
          <div className="flex items-center gap-2">
            {!createModel && <button type="button" className="inline-flex items-center gap-1 rounded border border-slate-700 px-3 py-1.5 text-sm text-slate-200 hover:bg-slate-800" onClick={() => {
              if (window.confirm('Reset all libraries to seeded defaults? Custom items will be removed.')) resetLibrariesToDefaults();
            }}><RotateCcw size={15} />Reset defaults</button>}
            <button type="button" aria-label="Close library editor" className="rounded p-2 text-slate-300 hover:bg-slate-800" onClick={onClose}><X size={18} /></button>
          </div>
        </header>

        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
          {!createModel && <aside className="flex h-52 shrink-0 flex-col border-b border-slate-800 lg:h-auto lg:w-80 lg:border-b-0 lg:border-r">
            <div className="flex flex-wrap gap-1 border-b border-slate-800 p-2 lg:p-3">
              {categories.map((entry) => (
                <button key={entry.id} type="button" onClick={() => setCategory(entry.id)} className={`rounded px-2 py-1 text-xs font-medium ${category === entry.id ? 'bg-sky-600 text-white' : 'text-slate-300 hover:bg-slate-800'}`}>
                  {entry.label}
                </button>
              ))}
            </div>
            <div className="flex gap-2 p-3">
              <input aria-label="Search library" className={`${inputClass} min-w-0 flex-1`} placeholder="Search…" value={search} onChange={(event) => setSearch(event.target.value)} />
              <button type="button" className="rounded bg-sky-600 p-2 text-white hover:bg-sky-500" aria-label="Add library item" onClick={addItem}><Plus size={16} /></button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {filteredItems.map((item) => (
                <button key={item.id} type="button" onClick={() => { setSelectedId(item.id); setDraft(structuredClone(item)); }} className={`block w-full border-b border-slate-800 px-3 py-2 text-left hover:bg-slate-800 ${selectedId === item.id ? 'bg-slate-800' : ''}`}>
                  <span className="block truncate text-sm font-medium text-slate-100">{item.name}</span>
                  <span className="mt-1 flex items-center gap-2"><VerifiedBadge verified={item.verified} />{item.isCustom && <span className="rounded bg-slate-700 px-1.5 py-0.5 text-[10px] text-slate-300">Custom</span>}</span>
                </button>
              ))}
              {filteredItems.length === 0 && <p className="p-4 text-sm text-slate-500">No matching items.</p>}
            </div>
          </aside>}

          <main className="min-w-0 shrink-0 p-3 sm:p-5 lg:flex-1 lg:overflow-y-auto">
            {draft ? (
              <div className="space-y-5">
                {!createModel && <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="text-xl font-semibold text-slate-100">{draft.name}</h3>
                    <div className="mt-2 flex items-center gap-2"><VerifiedBadge verified={draft.verified} />{draft.isCustom && <span className="rounded bg-slate-700 px-2 py-0.5 text-xs text-slate-300">Custom</span>}</div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className="inline-flex items-center gap-1 rounded border border-slate-700 px-3 py-1.5 text-sm hover:bg-slate-800" onClick={duplicateItem}><Copy size={15} />Duplicate</button>
                    <button type="button" className="inline-flex items-center gap-1 rounded border border-red-800 px-3 py-1.5 text-sm text-red-300 hover:bg-red-950" onClick={deleteItem}><Trash2 size={15} />Delete</button>
                    <button type="button" className="rounded bg-sky-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-sky-500" onClick={saveDraft}>Save</button>
                  </div>
                </div>}

                {createModel?.kind === 'distro' && <p className="rounded border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-400">Saved to your library in this workspace.</p>}
                <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                  <TextInput label={createModel ? 'Model name' : 'Name'} value={draft.name} onChange={(value) => update('name', value)} />
                  {createModel?.label !== undefined && <TextInput label="Project label" value={label} onChange={setLabel} />}
                  <TextInput label="Supplier link" value={draft.supplierLink} onChange={(value) => update('supplierLink', value)} />
                  {'price' in draft && <NumberInput label="Price" value={draft.price} onChange={(value) => update('price', value)} />}
                  {'pricePerReelOrUnit' in draft && <NumberInput label="Price per reel/unit" value={draft.pricePerReelOrUnit} onChange={(value) => update('pricePerReelOrUnit', value)} />}
                  <label className="flex items-center gap-2 pt-5 text-sm text-slate-300">
                    <input type="checkbox" checked={draft.verified} onChange={(event) => update('verified', event.target.checked)} /> Verified against datasheet
                  </label>
                </div>

                {'pixelsPerUnit' in draft && (
                  <section className="grid grid-cols-1 gap-4 rounded-lg border border-slate-800 p-4 md:grid-cols-3">
                    <h4 className="col-span-full text-sm font-semibold text-slate-200">LED electrical and physical specifications</h4>
                    <SelectInput label="Type" value={draft.type} options={['strip', 'pixel_string', 'bullet_node', 'fixture', 'matrix_panel'] as const} onChange={type => setDraft({ ...draft, type, ...ledResistance(draft, type) })} />
                    <SelectInput label="Chip" value={draft.chip} options={ledProductSchema.shape.chip.options} onChange={(value) => update('chip', value)} />
                    <SelectInput label="Voltage" value={draft.voltage} options={[5, 12, 24, 48] as const} onChange={(value) => update('voltage', value)} />
                    <SelectInput label="Protocol" value={draft.protocol} options={['single_wire', 'spi'] as const} onChange={(value) => update('protocol', value)} />
                    <NumberInput label="Data rate (kHz)" value={draft.dataRateKhz} onChange={(value) => update('dataRateKhz', value)} />
                    <SelectInput label="Color order" value={draft.colorOrder} options={['RGB', 'GRB', 'BRG', 'BGR', 'RGBW', 'GRBW', 'WRGB', 'BGRW'] as const} onChange={(value) => update('colorOrder', value)} />
                    <SelectInput label="Channels/pixel" value={draft.channelsPerPixel} options={[3, 4] as const} onChange={(value) => update('channelsPerPixel', value)} />
                    <SelectInput label="Unit mode" value={draft.unitMode} options={['per_meter', 'per_unit'] as const} onChange={(value) => update('unitMode', value)} />
                    <NumberInput label={draft.unitMode === 'per_meter' ? 'Pixel density (pixels/m)' : 'Pixels per unit'} value={draft.pixelsPerUnit} onChange={(pixelsPerUnit) => updateLedPower({ pixelsPerUnit })} />
                    <NumberInput label="LEDs / pixel" value={draft.ledsPerPixel ?? 1} step="1" onChange={(value) => updateLedPower({ ledsPerPixel: Math.max(1, Math.round(value)) })} />
                    {draft.unitMode === 'per_meter' && (
                      <div className="rounded border border-slate-800 bg-slate-950 p-3 text-sm tabular-nums text-slate-300">
                        <span className="block text-xs text-slate-500">Computed LED density</span>
                        <strong>{(draft.pixelsPerUnit * (draft.ledsPerPixel ?? 1)).toFixed(1)} LEDs/m</strong>
                        {draft.type === 'strip' && <span className="block text-xs">Estimated from {(draft.maxWattsPerUnit / draft.pixelsPerUnit / (draft.ledsPerPixel ?? 1)).toFixed(3)} W/LED. Enter the measured rating after changing density or grouping.</span>}
                      </div>
                    )}
                    <NumberInput label="Cut length (m)" value={draft.cutLengthMeters} onChange={(value) => update('cutLengthMeters', value)} />
                    <NumberInput label="Reel length (m; 0 = not reeled)" value={draft.reelLengthMeters} onChange={(value) => update('reelLengthMeters', value)} />
                    <SelectInput label="Wattage units" value={draft.maxWattsPerPixel === undefined ? `Watts per ${ledWattsPer}` : 'Watts per pixel'} options={[`Watts per ${ledWattsPer}`, 'Watts per pixel']} onChange={(value) => updateLedPower({ maxWattsPerPixel: value === 'Watts per pixel' ? draft.maxWattsPerUnit / draft.pixelsPerUnit : undefined })} />
                    <NumberInput label={`Max watts per ${draft.maxWattsPerPixel === undefined ? ledWattsPer : 'pixel'}`} value={draft.maxWattsPerPixel ?? draft.maxWattsPerUnit} onChange={(value) => updateLedPower(draft.maxWattsPerPixel === undefined ? { maxWattsPerUnit: value } : { maxWattsPerPixel: value })} />
                    {draft.type === 'strip' && (
                      <Field label="Copper weight">
                        <select className={selectClass} value={draft.stripCopperOz ?? 'custom'} onChange={event => {
                          const oz = STRIP_COPPER_WEIGHTS.find(weight => String(weight) === event.target.value);
                          if (oz) setDraft({ ...draft, ...stripCopperPreset(oz) });
                          else update('stripCopperOz', 'custom');
                        }}>
                          {STRIP_COPPER_WEIGHTS.map(oz => <option key={oz} value={oz}>{oz} oz {oz === 3 ? '(reference)' : '(estimated)'}</option>)}
                          <option value="custom">Custom resistance</option>
                        </select>
                      </Field>
                    )}
                    <NumberInput label="Loop resistance (Ω/m)" value={ledResistance(draft, draft.type).stripResistanceOhmsPerMeter} onChange={value => {
                      if (Number.isFinite(value) && value >= 0) setDraft({
                        ...draft, stripResistanceOhmsPerMeter: value, stripCopperOz: draft.type === 'strip' ? 'custom' : undefined,
                      });
                    }} />
                    {draft.type === 'strip' && (
                      <p className="col-span-full text-xs text-slate-400">
                        Copper weight estimates assume the same trace width.
                        Enter your own loop resistance to use a custom value instead.
                      </p>
                    )}
                    <NumberInput label="Max length before injection (m)" value={draft.maxRunLengthBeforeInjectionMeters} onChange={(value) => update('maxRunLengthBeforeInjectionMeters', value)} />
                    <TextInput label="Wattage preset ID (optional)" value={draft.wattagePresetId ?? ''} onChange={(value) => update('wattagePresetId', value || undefined)} />
                  </section>
                )}

                {'maxPixelsPerPort' in draft && (
                  <section className="grid grid-cols-1 gap-4 rounded-lg border border-slate-800 p-4 md:grid-cols-3">
                    <h4 className="col-span-full text-sm font-semibold text-slate-200">Controller capabilities</h4>
                    <TextInput label="Manufacturer / brand" value={draft.manufacturer ?? ''} onChange={(value) => update('manufacturer', value || undefined)} />
                    <NumberInput label="Normal data ports" value={draft.ports} onChange={(value) => update('ports', Math.round(value))} />
                    <NumberInput label={draft.maxRgbwPixelsPerPort ? 'Max RGB pixels/port' : 'Max pixels/port'} value={draft.maxPixelsPerPort} onChange={(value) => update('maxPixelsPerPort', Math.round(value))} />
                    {draft.maxRgbwPixelsPerPort !== undefined && (
                      <NumberInput label="Max RGBW pixels/port" value={draft.maxRgbwPixelsPerPort} onChange={(value) => update('maxRgbwPixelsPerPort', Math.max(1, Math.round(value)))} />
                    )}
                    <NumberInput label={draft.maxRgbwPixelsPerPort ? 'Max total RGB pixels' : 'Max total pixels'} value={draft.maxPixelsTotal} onChange={(value) => update('maxPixelsTotal', Math.round(value))} />
                    <Choices label="Protocols" values={draft.protocolsSupported} options={['Art-Net', 'sACN', 'DDP', 'E1.31', 'WLED']} change={values => update('protocolsSupported', values)} />
                    <Choices label="DC input / built-in output voltages" values={draft.outputVoltages} options={[5, 12, 24, 48]} change={values => update('outputVoltages', values)} />
                    <label className="flex items-center gap-2 self-end pb-1 text-sm text-slate-300">
                      <input type="checkbox" checked={draft.supportsExpandedMode ?? false} onChange={(event) => update('supportsExpandedMode', event.target.checked || undefined)} /> Supports expanded data mode
                      <span className="text-xs font-normal text-slate-500">Doubles data outputs at half pixels each; physical power outputs do not increase.</span>
                    </label>
                    <p className="col-span-full rounded border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-400">
                      {draft.supportsExpandedMode && draft.maxRgbwPixelsPerPort && (
                        <span className="block">Expanded mode: {Math.floor(draft.maxPixelsPerPort / 2)} RGB or {Math.floor(draft.maxRgbwPixelsPerPort / 2)} RGBW pixels per data output.</span>
                      )}
                      {draft.pixelPower?.outputs
                        ? `${draft.pixelPower.outputs} physical powered pixel output${draft.pixelPower.outputs === 1 ? '' : 's'}${draft.supportsExpandedMode ? `; expanded mode provides ${draft.ports * 2} data outputs without adding power connectors` : ''}${draft.pixelPower.maxAmpsPerOutput ? `; planning limit ${draft.pixelPower.maxAmpsPerOutput}A/output` : ''}${draft.pixelPower.maxAmps ? `, ${draft.pixelPower.maxAmps}A total` : ''}${draft.pixelPower.builtInSupply ? '; internal factory supply version' : ''}.`
                        : draft.longRange
                          ? 'Receiver-only transmitter: no direct powered pixel outputs; receivers are powered locally.'
                          : 'Data-only controller outputs: pixel power is not routed through the controller.'}
                      {draft.acInput ? ' AC mains input — not a DC supply/distro load.' : ''}
                      {draft.clocklessOnly ? ' Clockless/3-wire pixel data only.' : ''}
                    </p>
                  </section>
                )}

                {'wattage' in draft && (
                  <section className="grid grid-cols-1 gap-4 rounded-lg border border-slate-800 p-4 md:grid-cols-3">
                    <h4 className="col-span-full text-sm font-semibold text-slate-200">Power supply specifications</h4>
                    <TextInput label="Manufacturer" value={draft.manufacturer} onChange={(value) => update('manufacturer', value)} />
                    <SelectInput label="Series" value={draft.series} options={['LRS', 'HLG', 'ELG', 'RSP', 'SE', 'Custom'] as const} onChange={(value) => update('series', value)} />
                    <TextInput label="Model number" value={draft.modelNumber} onChange={(value) => update('modelNumber', value)} />
                    <SelectInput label="Voltage" value={draft.voltage} options={[5, 12, 24, 48] as const} onChange={(value) => update('voltage', value)} />
                    <NumberInput label="Wattage" value={draft.wattage} onChange={(value) => update('wattage', value)} />
                    <NumberInput label="Efficiency (0–1)" value={draft.efficiency} onChange={(value) => update('efficiency', value)} />
                    <SelectInput label="IP rating" value={draft.ipRating} options={['IP20', 'IP65', 'IP66', 'IP67'] as const} onChange={(value) => update('ipRating', value)} />
                  </section>
                )}

                {'outputCount' in draft && (
                  <section className="grid grid-cols-1 gap-4 rounded-lg border border-slate-800 p-4 md:grid-cols-3">
                    <h4 className="col-span-full text-sm font-semibold text-slate-200">Power distribution specifications</h4>
                    <Choices label="Supported voltages" values={draft.supportedVoltages} options={[5, 12, 24, 48]} change={values => update('supportedVoltages', values)} />
                    <NumberInput label="Continuous board amps" value={draft.continuousAmps} onChange={(value) => update('continuousAmps', value)} />
                    <NumberInput label="Input terminal count" value={draft.inputCount} step="1" onChange={(value) => update('inputCount', Math.max(1, Math.round(value)))} />
                    <NumberInput label="Max amps per input" value={draft.inputMaxAmps} onChange={(value) => update('inputMaxAmps', value)} />
                    <NumberInput label="Number of outputs" value={draft.outputCount} step="1" onChange={(value) => update('outputCount', Math.max(1, Math.round(value)))} />
                    <NumberInput label="Max amps per output" value={draft.outputMaxAmps} onChange={(value) => update('outputMaxAmps', value)} />
                  </section>
                )}

                {'maxPixelsPerOutput' in draft && (
                  <section className="grid grid-cols-1 gap-4 rounded-lg border border-slate-800 p-4 md:grid-cols-3">
                    <h4 className="col-span-full text-sm font-semibold text-slate-200">Receiver capabilities</h4>
                    <NumberInput label={draft.maxRgbwPixelsPerOutput ? 'Base pixel outputs' : 'Pixel outputs'} value={draft.outputs} onChange={(value) => update('outputs', Math.round(value))} />
                    <NumberInput label={draft.maxRgbwPixelsPerOutput ? 'Max RGB pixels/output' : 'Max pixels/output'} value={draft.maxPixelsPerOutput} onChange={(value) => update('maxPixelsPerOutput', Math.round(value))} />
                    {draft.maxRgbwPixelsPerOutput !== undefined && (
                      <NumberInput label="Max RGBW pixels/output" value={draft.maxRgbwPixelsPerOutput} onChange={(value) => update('maxRgbwPixelsPerOutput', Math.max(1, Math.round(value)))} />
                    )}
                    {draft.pixelGroundPorts !== undefined && (
                      <p className="col-span-full text-xs text-slate-400">
                        Local pixel ground ports: <strong>{draft.pixelGroundPorts}</strong>. Expanded Mode does not add ground pins.
                      </p>
                    )}
                  </section>
                )}

                {'quantityRule' in draft && (
                  <section className="grid grid-cols-1 gap-4 rounded-lg border border-slate-800 p-4 md:grid-cols-3">
                    <h4 className="col-span-full text-sm font-semibold text-slate-200">Accessory quantity rules</h4>
                    <SelectInput label="Category" value={draft.category} options={['wire', 'connector', 'fuse', 'fuse_holder', 'enclosure', 'mounting_clip', 'other'] as const} onChange={(value) => update('category', value)} />
                    <TextInput label="Specification" value={draft.spec} onChange={(value) => update('spec', value)} />
                    <Field label="Wire size">
                      <select className={inputClass} value={draft.awg ?? ''} onChange={event => update('awg', parseWireGauge(event.target.value))}>
                        <option value="">None</option>
                        <optgroup label="Metric (mm²)">
                          {METRIC_WIRE_SPECS.map(({ awg }) => <option key={awg} value={awg}>{formatWireGauge(awg)}</option>)}
                        </optgroup>
                        <optgroup label="AWG">
                          {typeof draft.awg === 'number' && draft.awg > 40 && <option value={draft.awg}>{formatWireGauge(draft.awg)}</option>}
                          {Array.from({ length: 40 }, (_, i) => <option key={i} value={i + 1}>{formatWireGauge(i + 1)}</option>)}
                        </optgroup>
                      </select>
                    </Field>
                    <SelectInput label="Unit" value={draft.unit} options={['ft', 'm', 'each'] as const} onChange={(value) => update('unit', value)} />
                    <SelectInput label="Quantity rule" value={draft.quantityRule} options={['per_run', 'per_injection', 'per_controller', 'per_psu', 'per_meter', 'per_wire_length', 'manual'] as const} onChange={(value) => update('quantityRule', value)} />
                    <NumberInput label="Quantity multiplier" value={draft.quantityMultiplier} onChange={(value) => update('quantityMultiplier', value)} />
                  </section>
                )}

                <label className="flex flex-col gap-1 text-xs font-medium text-slate-400">
                  Notes
                  <textarea className={`${inputClass} min-h-24`} value={draft.notes ?? ''} onChange={(event) => update('notes', event.target.value)} />
                </label>
              </div>
            ) : (
              <div className="flex h-full items-center justify-center text-slate-500">Select or add a library item.</div>
            )}
          </main>
        </div>
        {createModel && <footer className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-700 px-5 py-3 text-sm">
          {error && <span role="alert" className="mr-auto text-xs text-red-300">{error}</span>}
          <button type="button" className="text-slate-300 hover:text-white" onClick={onClose}>Cancel</button>
          <button type="button" className="rounded-md bg-sky-600 px-4 py-2 font-medium text-white hover:bg-sky-500" onClick={saveDraft}>Save to library &amp; apply</button>
        </footer>}
      </section>
    </div>
  );
}
