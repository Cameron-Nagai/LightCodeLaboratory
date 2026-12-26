import type { CalculationAssumptions, WireGauge, WireStandard } from '../types/models';

export interface WireSpec {
  awg: WireGauge;
  ohmsPer1000Ft?: number;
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

// IEC 60228 class 5 plain flexible copper: maximum DC ohms/km at 20 C.
// The last column is a planning allowance, NOT an IEC ampacity rating.
// Actual current limits depend on insulation, bundling and installation.
export const METRIC_WIRE_SPECS: WireSpec[] = [
  [0.5, 39, 3],
  [0.75, 26, 6],
  [1, 19.5, 10],
  [1.5, 13.3, 13],
  [2.5, 7.98, 16],
  [4, 4.95, 20],
  [6, 3.30, 25],
  [10, 1.91, 40],
  [16, 1.21, 50],
  [25, 0.780, 63],
  [35, 0.554, 80],
  [50, 0.386, 100],
].map(([mm2, ohmsPerKm, ampacityAmps]) => ({
  awg: `mm2:${mm2}` as const, mm2, ohmsPerMeter: ohmsPerKm / 1000, ampacityAmps,
}));

export function wireTable(standard?: WireStandard) {
  return standard === 'metric' ? METRIC_WIRE_SPECS : WIRE_SPECS;
}

const specs = new Map([...WIRE_SPECS, ...METRIC_WIRE_SPECS].map(spec => [spec.awg, spec]));
export function wireSpec(gauge?: WireGauge) {
  return gauge === undefined ? undefined : specs.get(gauge);
}

export function parseWireGauge(value: string): WireGauge | undefined {
  if (!value) return undefined;
  if (value.startsWith('mm2:')) return METRIC_WIRE_SPECS.find(spec => spec.awg === value)?.awg;
  return Number(value) || undefined;
}

export const STANDARD_FUSE_RATINGS = [1, 2, 3, 5, 7.5, 10, 15, 20, 25, 30, 40, 50];

export interface PixelWattagePreset {
  /** Physical LEDs included in the strip rating; defaults to one. */
  ledsPerPixel?: number;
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
  'ws2811-12v-3led-strip': { id: 'ws2811-12v-3led-strip', label: 'WS2811 12V 3-LED/px Strip', ledsPerPixel: 3, wattsPerPixel: 0.72, milliampsPerPixel: 60, voltage: 12 },
  'ws2815-12v-std': { id: 'ws2815-12v-std', label: 'WS2815 12V Dual-Data Strip', wattsPerPixel: 0.3, milliampsPerPixel: 25, voltage: 12 },
  'gs8208-12v-std': { id: 'gs8208-12v-std', label: 'GS8208 12V Dual-Data Strip', wattsPerPixel: 0.24, milliampsPerPixel: 20, voltage: 12 },
  'ucs2904-24v-rgbw': { id: 'ucs2904-24v-rgbw', label: 'UCS2904 / TM1814 24V RGBW 6-LED/px', ledsPerPixel: 6, wattsPerPixel: 1.44, milliampsPerPixel: 60, voltage: 24 },
  'apa102-5v-std': { id: 'apa102-5v-std', label: 'APA102 5V SPI RGB', wattsPerPixel: 0.3, milliampsPerPixel: 60, voltage: 5 },
  'seed-pixel-5v': { id: 'seed-pixel-5v', label: '5V Seed / Pebble Pixel', wattsPerPixel: 0.15, milliampsPerPixel: 30, voltage: 5 },
  'seed-pixel-12v': { id: 'seed-pixel-12v', label: '12V Seed / Pebble Pixel', wattsPerPixel: 0.24, milliampsPerPixel: 20, voltage: 12 },
  'sk6812-5v-rgb': { id: 'sk6812-5v-rgb', label: 'SK6812 5V RGB', wattsPerPixel: 0.3, milliampsPerPixel: 60, voltage: 5 },
  'ws2813-5v-std': { id: 'ws2813-5v-std', label: 'WS2813 5V Dual-Data RGB', wattsPerPixel: 0.27, milliampsPerPixel: 54, voltage: 5 },
  'ws2816-5v-std': { id: 'ws2816-5v-std', label: 'WS2816 5V 16-Bit RGB', wattsPerPixel: 0.25, milliampsPerPixel: 50, voltage: 5 },
  'lc8823-5v-std': { id: 'lc8823-5v-std', label: 'LC8823 5V SPI RGB', wattsPerPixel: 0.255, milliampsPerPixel: 51, voltage: 5 },
  'ws2815-12v-rgbw': { id: 'ws2815-12v-rgbw', label: 'WS2815B 12V RGBW', wattsPerPixel: 0.24, milliampsPerPixel: 20, voltage: 12 },
  'sk9822-5v-std': { id: 'sk9822-5v-std', label: 'SK9822 5V SPI RGB', wattsPerPixel: 0.3, milliampsPerPixel: 60, voltage: 5 },
  'hd107s-5v-std': { id: 'hd107s-5v-std', label: 'HD107S 5V High-Speed SPI RGB', wattsPerPixel: 0.27, milliampsPerPixel: 54, voltage: 5 },
  'cs8812-12v-std': { id: 'cs8812-12v-std', label: 'CS8812 12V Dual-Data RGB', wattsPerPixel: 0.21, milliampsPerPixel: 17.5, voltage: 12 },
  'lc8808b-12v-std': { id: 'lc8808b-12v-std', label: 'LC8808B 12V Dual-Data RGB', wattsPerPixel: 0.18, milliampsPerPixel: 15, voltage: 12 },
  'ns8808-12v-std': { id: 'ns8808-12v-std', label: 'NS8808 12V Dual-Data RGB', wattsPerPixel: 0.143, milliampsPerPixel: 11.9, voltage: 12 },
  'apa102c-5v-std': { id: 'apa102c-5v-std', label: 'APA102C/APA107 5V SPI RGB', wattsPerPixel: 0.33, milliampsPerPixel: 66, voltage: 5 },
  'ws2851-12v-std': { id: 'ws2851-12v-std', label: 'WS2851 12V RGB', wattsPerPixel: 0.24, milliampsPerPixel: 20, voltage: 12 },
  'sk6809-12v-std': { id: 'sk6809-12v-std', label: 'SK6809 12V RGB', wattsPerPixel: 0.3, milliampsPerPixel: 25, voltage: 12 },
  'sk6813-hv-12v-std': { id: 'sk6813-hv-12v-std', label: 'SK6813 HV 12V Dual-Data RGB', wattsPerPixel: 0.18, milliampsPerPixel: 15, voltage: 12 },
  'pl9823-5v-thruhole': { id: 'pl9823-5v-thruhole', label: 'PL9823 5V Thru-Hole RGB', wattsPerPixel: 0.28, milliampsPerPixel: 56, voltage: 5 },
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
  dataLineWarningLengthMeters: 3.6576,
  dataLineMaxLengthMeters: 4.8768,
  injectionMode: 'auto_voltage_drop',
  autoInjectionEnabled: false,
  commonInjectionPixels5V: 50,
  commonInjectionPixels12V: 100,
  commonInjectionPixels24V: 200,
  preferredPsuSeries: 'any',
  preferredPsuIpRating: 'any',
};
