import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronRight, Search } from 'lucide-react';
import type { LedProduct } from '../../types/models';

export interface LedProductGroup {
  id: string;
  label: string;
  products: LedProduct[];
}

export function groupLedProducts(leds: LedProduct[]): LedProductGroup[] {
  const remaining = new Map(leds.map((led) => [led.id, led]));
  const take = (predicate: (led: LedProduct) => boolean) => {
    const matches: LedProduct[] = [];
    for (const led of leds) {
      if (remaining.has(led.id) && predicate(led)) {
        matches.push(led);
        remaining.delete(led.id);
      }
    }
    return matches;
  };

  const groups: LedProductGroup[] = [
    { id: 'custom', label: 'Custom LEDs', products: take((led) => led.isCustom) },
    { id: '5v-single-wire', label: '5V Single-Wire Strips', products: take((led) => led.type === 'strip' && led.voltage === 5 && led.protocol === 'single_wire') },
    { id: '5v-spi', label: '5V Clocked SPI Strips', products: take((led) => led.type === 'strip' && led.voltage === 5 && led.protocol === 'spi') },
    { id: '12v', label: '12V Strips & Dual-Data', products: take((led) => led.type === 'strip' && led.voltage === 12) },
    { id: '24v-48v', label: '24V / 48V Strips', products: take((led) => led.type === 'strip' && led.voltage >= 24) },
    { id: 'nodes-strings', label: 'Nodes & Pixel Strings', products: take((led) => led.type === 'bullet_node' || led.type === 'pixel_string') },
    { id: 'panels-fixtures', label: 'Matrix Panels & Fixtures', products: take((led) => led.type === 'matrix_panel' || led.type === 'fixture') },
    { id: 'other', label: 'Other LEDs', products: [...remaining.values()] },
  ];
  return groups.filter((group) => group.products.length > 0);
}

interface LedProductPickerProps {
  id?: string;
  ariaLabel?: string;
  leds: LedProduct[];
  value: string;
  onChange: (ledProductId: string) => void;
  disabled?: boolean;
  className?: string;
  compact?: boolean;
}

function specText(led: LedProduct): string {
  return `${led.voltage}V · ${led.chip} · ${led.colorOrder} · ${led.channelsPerPixel === 4 ? 'RGBW' : 'RGB'}`;
}

export function LedProductPicker({ id, ariaLabel = 'LED product', leds, value, onChange, disabled = false, className = '', compact = false }: LedProductPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const groups = useMemo(() => groupLedProducts(leds), [leds]);
  const selected = leds.find((led) => led.id === value);
  const selectedGroupId = groups.find((group) => group.products.some((led) => led.id === value))?.id ?? groups[0]?.id ?? '';
  const [activeGroupId, setActiveGroupId] = useState(selectedGroupId);

  useEffect(() => {
    if (open) setActiveGroupId(selectedGroupId);
  }, [open, selectedGroupId]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const normalizedQuery = query.trim().toLowerCase();
  const filteredGroups = useMemo(() => {
    if (!normalizedQuery) return groups;
    return groups.map((group) => ({
      ...group,
      products: group.products.filter((led) => [
        led.name,
        led.chip,
        `${led.voltage}V`,
        led.protocol,
        led.protocol === 'spi' ? 'spi clocked' : '1-wire single wire',
        led.colorOrder,
        led.notes ?? '',
      ].join(' ').toLowerCase().includes(normalizedQuery)),
    })).filter((group) => group.products.length > 0);
  }, [groups, normalizedQuery]);
  const activeGroup = groups.find((group) => group.id === activeGroupId) ?? groups[0];
  const visibleGroups = normalizedQuery ? filteredGroups : activeGroup ? [activeGroup] : [];

  const renderProduct = (led: LedProduct) => (
    <button
      key={led.id}
      type="button"
      role="option"
      aria-selected={led.id === value}
      className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-sky-50 dark:hover:bg-sky-950/40 ${led.id === value ? 'bg-sky-50 text-sky-800 dark:bg-sky-950/50 dark:text-sky-200' : 'text-slate-700 dark:text-slate-200'}`}
      onClick={(event) => {
        event.stopPropagation();
        setOpen(false);
        setQuery('');
        onChange(led.id);
        triggerRef.current?.focus({ preventScroll: true });
      }}
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{led.name}</span>
        <span className="mt-0.5 block truncate text-xs text-slate-500 dark:text-slate-400">{specText(led)}</span>
      </span>
      {led.id === value && <Check size={15} className="shrink-0 text-sky-600" />}
    </button>
  );

  return (
    <div ref={rootRef} className={`${compact ? 'static' : 'relative'} ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        id={id}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        title={compact ? selected?.name : undefined}
        className={compact
          ? 'flex h-8 w-full min-w-0 items-center gap-1 rounded-md border border-slate-300 bg-white px-2 text-left text-sm font-semibold text-slate-900 outline-none hover:border-sky-400 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100'
          : 'flex w-full items-center gap-2 rounded-md border border-slate-300 bg-white px-2.5 py-2 text-left text-sm text-slate-900 outline-none hover:border-sky-400 focus:border-sky-500 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100'}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{selected?.name ?? 'Select LED product'}</span>
          {selected && !compact && (
            <span className="mt-1 flex flex-wrap gap-1">
              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">{selected.voltage}V</span>
              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">{selected.chip}</span>
              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">{selected.protocol === 'spi' ? 'SPI' : '1-Wire'}</span>
            </span>
          )}
        </span>
        <ChevronDown size={16} className={`shrink-0 text-slate-500 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className={`absolute z-50 mt-1 overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl [container-type:inline-size] dark:border-slate-700 dark:bg-slate-900 ${compact ? 'right-0 top-full w-full max-w-[42rem]' : 'left-0 w-[min(42rem,calc(100vw-2rem))] [.diagram-run-editor_&]:w-full'}`}>
          <div className="border-b border-slate-200 p-2 dark:border-slate-800">
            <label className="relative block">
              <span className="sr-only">Search LED products</span>
              <Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                autoFocus
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search by chip, name, voltage, or SPI..."
                className="w-full rounded-md border border-slate-300 bg-white py-2 pl-8 pr-2 text-sm text-slate-900 outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </label>
          </div>

          {normalizedQuery ? (
            <div role="listbox" aria-label={ariaLabel} className="max-h-72 overflow-y-auto">
              {visibleGroups.map((group) => (
                <div key={group.id}>
                  <div className="sticky top-0 bg-slate-100 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:bg-slate-800 dark:text-slate-400">{group.label}</div>
                  {group.products.map(renderProduct)}
                </div>
              ))}
              {visibleGroups.length === 0 && <div className="px-3 py-8 text-center text-sm text-slate-500">No LED products match.</div>}
            </div>
          ) : (
            <>
              <div className="max-h-72 overflow-y-auto [@container(min-width:30rem)]:hidden">
                {groups.map((group) => {
                  const expanded = group.id === activeGroup?.id;
                  return (
                    <div key={group.id} className="border-b border-slate-100 last:border-b-0 dark:border-slate-800">
                      <button type="button" aria-expanded={expanded} className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm font-medium" onClick={() => setActiveGroupId(expanded ? '' : group.id)}>
                        <span className="min-w-0 flex-1 truncate">{group.label}</span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] tabular-nums text-slate-600 dark:bg-slate-800 dark:text-slate-300">{group.products.length}</span>
                        <ChevronDown size={14} className={expanded ? 'rotate-180 text-sky-600' : 'text-slate-400'} />
                      </button>
                      {expanded && <div role="listbox" aria-label={group.label}>{group.products.map(renderProduct)}</div>}
                    </div>
                  );
                })}
              </div>

              <div className="hidden grid-cols-[190px_minmax(0,1fr)] [@container(min-width:30rem)]:grid">
                <nav aria-label="LED categories" className="max-h-72 overflow-y-auto border-r border-slate-200 p-1.5 dark:border-slate-800">
                  {groups.map((group) => (
                    <button
                      key={group.id}
                      type="button"
                      aria-pressed={group.id === activeGroup?.id}
                      className={`flex w-full items-center gap-1 rounded-md px-2.5 py-2 text-left text-sm ${group.id === activeGroup?.id ? 'bg-sky-100 font-medium text-sky-800 dark:bg-sky-950 dark:text-sky-200' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'}`}
                      onClick={() => setActiveGroupId(group.id)}
                      onMouseEnter={() => setActiveGroupId(group.id)}
                    >
                      <span className="min-w-0 flex-1 truncate">{group.label}</span>
                      <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] tabular-nums text-slate-600 dark:bg-slate-800 dark:text-slate-300">{group.products.length}</span>
                      <ChevronRight size={13} className={group.id === activeGroup?.id ? 'text-sky-600' : 'text-transparent'} />
                    </button>
                  ))}
                </nav>

                <div role="listbox" aria-label={ariaLabel} className="max-h-72 overflow-y-auto">
                  {activeGroup?.products.map(renderProduct)}
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
