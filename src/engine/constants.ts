import type { CalculationAssumptions } from '../types/models';

export interface WireSpec {
  awg: number;
  ohmsPer1000Ft: number;
  ohmsPerMeter: number;
  ampacityAmps: number;
  mm2: number;
}

const footPerMeter = 3.280839895;
const wire = (
  awg: number,
  ohmsPer1000Ft: number,
  ampacityAmps: number,
  mm2: number,
): WireSpec => ({
  awg,
  ohmsPer1000Ft,
  ohmsPerMeter: ohmsPer1000Ft / (1000 / footPerMeter),
  ampacityAmps,
  mm2,
});

/** NEC Chapter 9 Table 8 uncoated copper DC resistance and conservative low-voltage ampacity guidance. */
export const WIRE_SPECS: WireSpec[] = [
  wire(22, 16.14, 5, 0.33),
  wire(20, 10.15, 7.5, 0.52),
  wire(18, 6.385, 10, 0.82),
  wire(16, 4.016, 13, 1.31),
  wire(14, 2.525, 15, 2.08),
  wire(12, 1.588, 20, 3.31),
  wire(10, 0.999, 30, 5.26),
  wire(8, 0.628, 40, 8.37),
];

export const STANDARD_FUSE_RATINGS = [1, 2, 3, 5, 7.5, 10, 15, 20, 25, 30, 40, 50];

export interface PixelWattagePreset {
  id: string;
  label: string;
  wattsPerPixel: number;
  milliampsPerPixel: number;
  voltage: number;
}

/** Common full-white pixel power estimates; confirm unknown products by measurement before installation. */
export const PIXEL_WATTAGE_PRESETS: Record<string, PixelWattagePreset> = {
  'ws2812b-5v-std': { id: 'ws2812b-5v-std', label: 'WS2812B 5V 5050 RGB', wattsPerPixel: 0.3, milliampsPerPixel: 60, voltage: 5 },
  'sk6812-5v-rgbw': { id: 'sk6812-5v-rgbw', label: 'SK6812 5V RGBW', wattsPerPixel: 0.4, milliampsPerPixel: 80, voltage: 5 },
  'ws2811-12v-bullet-res': { id: 'ws2811-12v-bullet-res', label: 'WS2811 12V Bullet Node Resistor', wattsPerPixel: 0.6, milliampsPerPixel: 50, voltage: 12 },
  'ws2811-12v-bullet-reg': { id: 'ws2811-12v-bullet-reg', label: 'WS2811 12V Bullet Node Regulated', wattsPerPixel: 0.3, milliampsPerPixel: 25, voltage: 12 },
  'ws2811-12v-3led-strip': { id: 'ws2811-12v-3led-strip', label: 'WS2811 12V 3-LED/px Strip', wattsPerPixel: 0.72, milliampsPerPixel: 60, voltage: 12 },
  'ws2815-12v-std': { id: 'ws2815-12v-std', label: 'WS2815 12V Dual-Data Strip', wattsPerPixel: 0.3, milliampsPerPixel: 25, voltage: 12 },
  'gs8208-12v-std': { id: 'gs8208-12v-std', label: 'GS8208 12V Dual-Data Strip', wattsPerPixel: 0.24, milliampsPerPixel: 20, voltage: 12 },
  'ucs2904-24v-rgbw': { id: 'ucs2904-24v-rgbw', label: 'UCS2904 / TM1814 24V RGBW 6-LED/px', wattsPerPixel: 1.44, milliampsPerPixel: 60, voltage: 24 },
  'apa102-5v-std': { id: 'apa102-5v-std', label: 'APA102 5V SPI RGB', wattsPerPixel: 0.3, milliampsPerPixel: 60, voltage: 5 },
  'seed-pixel-5v': { id: 'seed-pixel-5v', label: '5V Seed / Pebble Pixel', wattsPerPixel: 0.15, milliampsPerPixel: 30, voltage: 5 },
  'seed-pixel-12v': { id: 'seed-pixel-12v', label: '12V Seed / Pebble Pixel', wattsPerPixel: 0.24, milliampsPerPixel: 20, voltage: 12 },
};

export const DEFAULT_ASSUMPTIONS: CalculationAssumptions = {
  channelsPerUniverse: 512,
  artNetUniverseIndexing: 'zero_based',
  defaultStartUniverse: 0,
  psuMaxLoadFactor: 0.8,
  psuEfficiency: 0.88,
  breakerMaxLoadFactor: 0.8,
  fuseMultiplier: 1.25,
  wireSlackFactor: 0.1,
  voltageDropLimitPercent: 5,
  voltageDropLimit5V: 0.5,
  feedDropBudgetRatio: 0.5,
  minFpsWarning: 30,
  injectionMode: 'auto_voltage_drop',
  commonInjectionPixels5V: 50,
  commonInjectionPixels12V: 100,
  commonInjectionPixels24V: 200,
  preferredPsuSeries: 'any',
  preferredPsuIpRating: 'any',
};
