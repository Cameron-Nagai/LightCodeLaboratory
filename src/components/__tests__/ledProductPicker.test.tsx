import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createSeedLibraries } from '../../data/seedLibraries';
import { groupLedProducts, LedProductPicker } from '../runs/LedProductPicker';

describe('groupLedProducts', () => {
  it('places every seeded LED into exactly one clean category without losing products', () => {
    const leds = createSeedLibraries().leds;
    const groups = groupLedProducts(leds);
    expect(groups.map((group) => group.label)).toEqual([
      '5V Single-Wire Strips',
      '5V Clocked SPI Strips',
      '12V Strips & Dual-Data',
      '24V / 48V Strips',
      'Nodes & Pixel Strings',
      'Matrix Panels & Fixtures',
    ]);
    const groupedIds = groups.flatMap((group) => group.products.map((led) => led.id));
    expect(groupedIds).toHaveLength(leds.length);
    expect(new Set(groupedIds).size).toBe(leds.length);
    expect(new Set(groupedIds)).toEqual(new Set(leds.map((led) => led.id)));
  });

  it('shows custom LEDs first only when present', () => {
    const leds = createSeedLibraries().leds;
    expect(groupLedProducts(leds).some((group) => group.label === 'Custom LEDs')).toBe(false);
    const custom = { ...leds[0], id: 'custom-led', isCustom: true };
    expect(groupLedProducts([custom, ...leds])[0]).toMatchObject({ label: 'Custom LEDs' });
  });
});

describe('LedProductPicker', () => {
  it('renders the selected LED with compact voltage, chip, and protocol details', () => {
    const leds = createSeedLibraries().leds;
    const selected = leds.find((led) => led.id === 'led-hd107s-5v-60-spi-strip')!;
    const markup = renderToStaticMarkup(<LedProductPicker id="test-led-picker" ariaLabel="LED product" leds={leds} value={selected.id} onChange={() => undefined} />);
    expect(markup).toContain('id="test-led-picker"');
    expect(markup).toContain('aria-haspopup="listbox"');
    expect(markup).toContain(selected.name);
    expect(markup).toContain('>5V</span>');
    expect(markup).toContain('>HD107S</span>');
    expect(markup).toContain('>SPI</span>');
  });
});
