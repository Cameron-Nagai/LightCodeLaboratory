import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { autoUpdate, computePosition, flip, hide, offset, shift, size } from '@floating-ui/dom';
import { Check, ChevronDown, ChevronRight, Search } from 'lucide-react';
import type { LedProduct } from '../../types/models';
import { LibraryEditorModal } from '../LibraryEditorModal';
import { PhoneSheet } from '../layout/PhoneSheet';
import { usePhoneLayout } from '../layout/usePhoneLayout';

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

export function LedProductPicker({ leds, ...props }: LedProductPickerProps) {
  const groups = useMemo(() => groupLedProducts(leds).map(group => ({
    ...group, products: group.products.map(led => ({
      id: led.id, name: led.name, detail: specText(led),
      badges: [`${led.voltage}V`, led.chip, led.protocol === 'spi' ? 'SPI' : '1-Wire'],
      keywords: `${led.protocol} ${led.protocol === 'spi' ? 'spi clocked' : '1-wire single wire'} ${led.notes ?? ''}`,
    })),
  })), [leds]);
  return <ProductPicker {...props} groups={groups} kind="led" />;
}

export interface PickerProduct {
  id: string;
  name: string;
  detail: string;
  badges: string[];
  price?: number;
  keywords?: string;
  disabled?: boolean;
}

interface PickerProps extends Omit<LedProductPickerProps, 'leds' | 'onChange'> {
  kind: 'led' | 'psu' | 'controller' | 'distro';
  groups: { id: string; label: string; products: PickerProduct[] }[];
  projectLabel?: string;
  emptyLabel?: string;
  missingLabel?: string;
  productPrefix?: string;
  allowCustom?: boolean;
  onChange: (id: string, label?: string) => void;
}

export function ProductPicker({ groups, kind, projectLabel, id, ariaLabel = 'LED product', value, onChange, disabled,
  className = '', compact = false, emptyLabel, missingLabel, productPrefix = '', allowCustom = true }: PickerProps) {
  const floating = kind !== 'led';
  const phoneMenu = usePhoneLayout();
  const noun = { led: 'LED product', psu: 'power supply', controller: 'controller', distro: 'distribution board' }[kind];
  const plural = kind === 'psu' ? 'power supplies' : `${noun}s`;
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const selectedGroup = groups.find(group => group.products.some(product => product.id === value));
  const selected = selectedGroup?.products.find(product => product.id === value);
  const selectedGroupId = selectedGroup?.id ?? groups[0]?.id ?? '';
  const displayName = selected?.name ?? (value ? missingLabel : emptyLabel) ?? `Select ${noun}`;
  const [activeGroupId, setActiveGroupId] = useState(selectedGroupId);

  useEffect(() => {
    if (open) setActiveGroupId(selectedGroupId);
  }, [open, selectedGroupId]);

  useEffect(() => {
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    if (!open || !trigger || !menu || phoneMenu) return;
    searchRef.current?.focus({ preventScroll: true });
    // The compact Runs pane can be shorter than the menu, so its portal uses the grid's width.
    return autoUpdate(trigger, menu, () => {
      if (compact) menu.style.width = `${trigger.offsetParent?.clientWidth ?? trigger.clientWidth}px`;
      void computePosition(trigger, menu, {
        strategy: compact || floating ? 'fixed' : 'absolute',
        placement: compact ? 'bottom-end' : 'bottom-start',
        middleware: [
          offset(4),
          flip({ padding: 8, crossAxis: false }),
          shift({ padding: 8 }),
          hide(),
          size({
            padding: 8,
            apply({ availableHeight }) {
              menu.style.maxHeight = `${Math.max(0, availableHeight)}px`;
            },
          }),
        ],
      }).then(({ x, y, middlewareData }) => {
        if (menu !== menuRef.current) return;
        if (middlewareData.hide?.referenceHidden) return setOpen(false);
        Object.assign(menu.style, { left: `${x}px`, top: `${y}px`, opacity: '1' });
      });
    });
  }, [open, compact, floating, phoneMenu]);

  useEffect(() => {
    if (!open || phoneMenu) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node) && !menuRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus({ preventScroll: true });
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, phoneMenu]);

  const normalizedQuery = query.trim().toLowerCase();
  const filteredGroups = useMemo(() => {
    if (!normalizedQuery) return groups;
    return groups.map((group) => ({
      ...group,
      products: group.products.filter(product => [group.label, product.name, product.detail, product.keywords].join(' ').toLowerCase().includes(normalizedQuery)),
    })).filter((group) => group.products.length > 0);
  }, [groups, normalizedQuery]);
  const activeGroup = groups.find((group) => group.id === activeGroupId) ?? (phoneMenu ? undefined : groups[0]);
  const visibleGroups = normalizedQuery ? filteredGroups : activeGroup ? [activeGroup] : [];

  function choose(next: string) {
    setOpen(false);
    setQuery('');
    onChange(next);
    triggerRef.current?.focus({ preventScroll: true });
  }

  const renderProduct = (product: PickerProduct) => (
    <button
      key={product.id}
      disabled={product.disabled}
      title={product.detail}
      type="button"
      role="option"
      aria-selected={product.id === value}
      // Keep Search focused until the tap completes so keyboard dismissal cannot move the option.
      onMouseDown={event => { if (phoneMenu) event.preventDefault(); }}
      className={`flex w-full disabled:opacity-50 disabled:cursor-not-allowed items-center gap-2 px-3 py-2 text-left text-sm hover:bg-sky-50 dark:hover:bg-sky-950/40 ${product.id === value ? 'bg-sky-50 text-sky-800 dark:bg-sky-950/50 dark:text-sky-200' : 'text-slate-700 dark:text-slate-200'}`}
      onClick={(event) => {
        event.stopPropagation();
        choose(product.id);
      }}
    >
      <span className="min-w-0 flex-1">
        <span className={`block font-medium ${floating || phoneMenu ? 'break-words' : 'truncate'}`}>{product.name}</span>
        <span className={`mt-0.5 block text-xs text-slate-500 dark:text-slate-400 ${phoneMenu ? 'break-words' : 'truncate'}`}>{product.detail}</span>
      </span>
      {product.price !== undefined && <span className="shrink-0 text-xs tabular-nums">${product.price}</span>}
      {product.id === value && <Check size={15} className="shrink-0 text-sky-600" />}
    </button>
  );

  const actions = open && <>
    {emptyLabel && <button type="button" className="mb-1 flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-sm font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
      onClick={() => choose('')}>{emptyLabel}{!value && <Check size={15} className="text-sky-500" />}</button>}
    {allowCustom && <button type="button" className="mb-2 block w-full rounded-md px-2 py-1.5 text-left text-sm font-medium text-sky-700 hover:bg-sky-50 dark:text-sky-300 dark:hover:bg-slate-800" onClick={event => {
      event.stopPropagation();
      setOpen(false);
      setQuery('');
      setCreating(true);
    }}>+ Add custom {noun}...</button>}
  </>;

  return (
    <div ref={rootRef} className={`${compact ? 'static' : 'relative'} min-w-0 max-w-full ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        id={id}
        aria-label={ariaLabel}
        aria-haspopup={phoneMenu ? 'dialog' : 'listbox'}
        aria-expanded={open}
        disabled={disabled}
        title={compact || floating ? displayName : undefined}
        className={compact
          ? 'flex h-8 w-full min-w-0 items-center gap-1 rounded-md border border-slate-300 bg-white px-2 text-left text-sm font-semibold text-slate-900 outline-none hover:border-sky-400 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100'
          : 'flex w-full items-center gap-2 rounded-md border border-slate-300 bg-white px-2.5 py-2 text-left text-sm text-slate-900 outline-none hover:border-sky-400 focus:border-sky-500 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100'}
        onClick={() => { setQuery(''); setOpen(current => !current); }}
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{displayName}</span>
          {selected && !compact && (
            <span className="mt-1 flex flex-wrap gap-1">
              {selected.badges.map((badge, index) => <span key={index} className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">{badge}</span>)}
            </span>
          )}
        </span>
        {selected?.price !== undefined && <span className="shrink-0 text-xs tabular-nums">${selected.price}</span>}
        <ChevronDown size={16} className={`shrink-0 text-slate-500 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {creating && createPortal(
        <LibraryEditorModal open onClose={() => setCreating(false)} createModel={{
          kind, label: projectLabel, onApply: (model, label) => onChange(productPrefix + model.id, label),
        }} />,
        triggerRef.current?.closest('dialog') ?? document.body,
      )}
      {open && (
        <PickerLayer compact={compact || floating} trigger={triggerRef.current} phoneLabel={phoneMenu ? ariaLabel : undefined} close={() => setOpen(false)}>
        <div ref={menuRef} className={phoneMenu ? 'phone-product-picker' : `left-0 top-0 z-50 flex flex-col overflow-hidden rounded-lg border border-slate-200 bg-white opacity-0 shadow-xl [container-type:inline-size] dark:border-slate-700 dark:bg-slate-900 ${floating ? 'fixed w-[min(42rem,calc(100vw-2rem))] text-slate-900 dark:text-slate-100' : compact ? 'fixed max-w-[min(42rem,calc(100vw-1rem))]' : 'absolute w-[min(42rem,calc(100vw-2rem))] [.diagram-run-editor_&]:w-full'}`}>
          <div className="shrink-0 border-b border-slate-200 p-2 dark:border-slate-800">
            {phoneMenu ? <button type="button" className="order-last px-2 text-sm font-semibold text-sky-700 dark:text-sky-300"
              onClick={() => setOpen(false)}>Cancel</button> : actions}
            <label className="relative block">
              <span className="sr-only">Search {plural}</span>
              <Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                ref={searchRef}
                type={phoneMenu ? 'search' : 'text'}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={phoneMenu ? `Search ${plural}` : kind === 'led' ? 'Search by chip, name, voltage, or SPI...' : `Search ${plural} by name or specs...`}
                className={`w-full rounded-md border border-slate-300 bg-white py-2 pl-8 pr-2 ${phoneMenu ? 'text-base' : 'text-sm'} text-slate-900 outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100`}
              />
            </label>
          </div>

          {normalizedQuery ? (
            <div role="listbox" aria-label={ariaLabel} className="min-h-0 max-h-72 overflow-y-auto overscroll-contain">
              {visibleGroups.map((group) => (
                <div key={group.id}>
                  <div className="sticky top-0 bg-slate-100 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:bg-slate-800 dark:text-slate-400">{group.label}</div>
                  {group.products.map(renderProduct)}
                </div>
              ))}
              {visibleGroups.length === 0 && <div className="px-3 py-8 text-center text-sm text-slate-500">No matching products.</div>}
            </div>
          ) : (
            <>
              <div className={`min-h-0 max-h-72 overflow-y-auto overscroll-contain ${phoneMenu ? '' : '[@container(min-width:30rem)]:hidden'}`}>
                {phoneMenu && actions}
                {groups.map((group) => {
                  const expanded = group.id === activeGroup?.id;
                  return (
                    <div key={group.id} className="border-b border-slate-100 last:border-b-0 dark:border-slate-800">
                      <button type="button" aria-expanded={expanded} className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm font-medium" onClick={event => {
                        const header = event.currentTarget;
                        setActiveGroupId(expanded ? '' : group.id);
                        // Collapsing a long group above this one can move it out of view.
                        if (phoneMenu && !expanded) requestAnimationFrame(() => header.scrollIntoView({ block: 'start' }));
                      }}>
                        <span className="min-w-0 flex-1 truncate">{group.label}</span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] tabular-nums text-slate-600 dark:bg-slate-800 dark:text-slate-300">{group.products.length}</span>
                        <ChevronDown size={14} className={expanded ? 'rotate-180 text-sky-600' : 'text-slate-400'} />
                      </button>
                      {expanded && <div role="listbox" aria-label={group.label}>{group.products.map(renderProduct)}</div>}
                    </div>
                  );
                })}
              </div>

              {!phoneMenu && <div className="hidden min-h-0 max-h-72 grid-cols-[190px_minmax(0,1fr)] grid-rows-[minmax(0,1fr)] [@container(min-width:30rem)]:grid">
                <nav aria-label={`${kind === 'led' ? 'LED' : noun} categories`} className="overflow-y-auto overscroll-contain border-r border-slate-200 p-1.5 dark:border-slate-800">
                  {groups.map((group) => (
                    <button
                      key={group.id}
                      type="button"
                      aria-pressed={group.id === activeGroup?.id}
                      className={`flex w-full items-center gap-1 rounded-md px-2.5 py-2 text-left text-sm ${group.id === activeGroup?.id ? 'bg-sky-100 font-medium text-sky-800 dark:bg-sky-950 dark:text-sky-200' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'}`}
                      onClick={() => setActiveGroupId(group.id)}
                      onMouseEnter={() => setActiveGroupId(group.id)}
                    >
                      <span className="min-w-0 flex-1 break-words">{group.label}</span>
                      <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] tabular-nums text-slate-600 dark:bg-slate-800 dark:text-slate-300">{group.products.length}</span>
                      <ChevronRight size={13} className={group.id === activeGroup?.id ? 'text-sky-600' : 'text-transparent'} />
                    </button>
                  ))}
                </nav>

                <div role="listbox" aria-label={ariaLabel} className="overflow-y-auto overscroll-contain">
                  {activeGroup?.products.map(renderProduct)}
                </div>
              </div>}
            </>
          )}
        </div>
        </PickerLayer>
      )}
    </div>
  );
}

function PickerLayer({ compact, trigger, phoneLabel, close, children }: {
  compact: boolean; trigger: HTMLButtonElement | null; phoneLabel?: string; close: () => void; children: React.ReactNode;
}) {
  if (phoneLabel) return createPortal(
    <PhoneSheet label={phoneLabel} className="phone-product-sheet" close={close}>{children}</PhoneSheet>,
    trigger?.closest('dialog, .phone-workspace') ?? document.body,
  );
  return compact ? createPortal(children, trigger?.closest('dialog') ?? document.body) : children;
}
