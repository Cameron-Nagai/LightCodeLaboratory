import type { AccessoryProduct, ControllerProduct, DistroProduct, LedProduct, Libraries, PowerSupplyProduct, ReceiverProduct } from '../types/models';

type SeedInput<T> = Omit<T, 'verified' | 'isCustom'>;

const led = (item: SeedInput<LedProduct>): LedProduct => ({ ...item, verified: false, isCustom: false });
const controller = (item: SeedInput<ControllerProduct>): ControllerProduct => ({ ...item, verified: false, isCustom: false });
const psu = (item: SeedInput<PowerSupplyProduct>): PowerSupplyProduct => ({ ...item, verified: false, isCustom: false });
const distro = (item: SeedInput<DistroProduct>): DistroProduct => ({ ...item, verified: false, isCustom: false });
const accessory = (item: SeedInput<AccessoryProduct>): AccessoryProduct => ({ ...item, verified: false, isCustom: false });

/** Seed library values are practical estimates and must be verified against manufacturer datasheets. */
export const SEED_LED_PRODUCTS: LedProduct[] = [
  led({
    id: 'led-ws2812b-5v-60-ip65-strip',
    name: 'WS2812B 5V 60/m IP65 Strip',
    type: 'strip', chip: 'WS2812B', voltage: 5, protocol: 'single_wire', dataRateKhz: 800,
    colorOrder: 'GRB', channelsPerPixel: 3, unitMode: 'per_meter', pixelsPerUnit: 60, ledsPerPixel: 1,
    cutLengthMeters: 1 / 60, reelLengthMeters: 5, maxWattsPerUnit: 18, wattagePresetId: 'ws2812b-5v-std',
    stripResistanceOhmsPerMeter: 0.02, maxRunLengthBeforeInjectionMeters: 2.5,
    pricePerReelOrUnit: 28, supplierLink: 'https://www.aliexpress.com/wholesale?SearchText=WS2812B+60+IP65+5m',
    notes: 'Verify against datasheet',
  }),
  led({
    id: 'led-sk6812-rgbw-5v-60-ip65-strip',
    name: 'SK6812 RGBW 5V 60/m IP65 Strip',
    type: 'strip', chip: 'SK6812', voltage: 5, protocol: 'single_wire', dataRateKhz: 800,
    colorOrder: 'GRBW', channelsPerPixel: 4, unitMode: 'per_meter', pixelsPerUnit: 60, ledsPerPixel: 1,
    cutLengthMeters: 1 / 60, reelLengthMeters: 5, maxWattsPerUnit: 24, wattagePresetId: 'sk6812-5v-rgbw',
    stripResistanceOhmsPerMeter: 0.02, maxRunLengthBeforeInjectionMeters: 2,
    pricePerReelOrUnit: 38, supplierLink: 'https://www.aliexpress.com/wholesale?SearchText=SK6812+RGBW+60+IP65',
    notes: 'Verify against datasheet',
  }),
  led({
    id: 'led-ws2811-12v-bullet-resistor-50',
    name: 'WS2811 12V Bullet Nodes — Resistor (50ct)',
    type: 'bullet_node', chip: 'WS2811', voltage: 12, protocol: 'single_wire', dataRateKhz: 800,
    colorOrder: 'RGB', channelsPerPixel: 3, unitMode: 'per_unit', pixelsPerUnit: 50, ledsPerPixel: 1,
    cutLengthMeters: 0.1016, reelLengthMeters: 0, maxWattsPerUnit: 30, wattagePresetId: 'ws2811-12v-bullet-res',
    stripResistanceOhmsPerMeter: 0.015, maxRunLengthBeforeInjectionMeters: 5,
    pricePerReelOrUnit: 15, supplierLink: 'https://www.aliexpress.com/wholesale?SearchText=WS2811+12v+bullet+pixels+50',
    notes: '4 inch nominal spacing; verify resistor type and wire gauge against datasheet',
  }),
  led({
    id: 'led-ws2811-12v-bullet-regulated-50',
    name: 'WS2811 12V Regulated Bullet Nodes (50ct)',
    type: 'bullet_node', chip: 'WS2811', voltage: 12, protocol: 'single_wire', dataRateKhz: 800,
    colorOrder: 'RGB', channelsPerPixel: 3, unitMode: 'per_unit', pixelsPerUnit: 50, ledsPerPixel: 1,
    cutLengthMeters: 0.1016, reelLengthMeters: 0, maxWattsPerUnit: 15, wattagePresetId: 'ws2811-12v-bullet-reg',
    stripResistanceOhmsPerMeter: 0.015, maxRunLengthBeforeInjectionMeters: 6,
    pricePerReelOrUnit: 19, supplierLink: 'https://www.aliexpress.com/wholesale?SearchText=WS2811+regulated+pixel+nodes',
    notes: 'Verify against datasheet',
  }),
  led({
    id: 'led-ws2811-12v-60led-20px-strip',
    name: 'WS2811 12V 60 LED/m Strip (20 px/m, 3 LEDs/px)',
    type: 'strip', chip: 'WS2811', voltage: 12, protocol: 'single_wire', dataRateKhz: 800,
    colorOrder: 'BRG', channelsPerPixel: 3, unitMode: 'per_meter', pixelsPerUnit: 20, ledsPerPixel: 3,
    cutLengthMeters: 0.05, reelLengthMeters: 5, maxWattsPerUnit: 14.4, wattagePresetId: 'ws2811-12v-3led-strip',
    stripResistanceOhmsPerMeter: 0.018, maxRunLengthBeforeInjectionMeters: 5,
    pricePerReelOrUnit: 24, supplierLink: 'https://www.aliexpress.com/wholesale?SearchText=WS2811+12v+60led+strip',
    notes: 'Verify against datasheet',
  }),
  led({
    id: 'led-ws2815-12v-60-dual-data-strip',
    name: 'WS2815 12V 60/m Dual-Data Strip',
    type: 'strip', chip: 'WS2815', voltage: 12, protocol: 'single_wire', dataRateKhz: 800,
    colorOrder: 'GRB', channelsPerPixel: 3, unitMode: 'per_meter', pixelsPerUnit: 60, ledsPerPixel: 1,
    cutLengthMeters: 1 / 60, reelLengthMeters: 5, maxWattsPerUnit: 18, wattagePresetId: 'ws2815-12v-std',
    stripResistanceOhmsPerMeter: 0.02, maxRunLengthBeforeInjectionMeters: 5,
    pricePerReelOrUnit: 35, supplierLink: 'https://www.aliexpress.com/wholesale?SearchText=WS2815+60+strip',
    notes: 'Dual data/backup data input; verify wiring against datasheet',
  }),
  led({
    id: 'led-gs8208-12v-60-dual-data-strip',
    name: 'GS8208 12V 60/m Dual-Data Strip',
    type: 'strip', chip: 'GS8208', voltage: 12, protocol: 'single_wire', dataRateKhz: 800,
    colorOrder: 'RGB', channelsPerPixel: 3, unitMode: 'per_meter', pixelsPerUnit: 60, ledsPerPixel: 1,
    cutLengthMeters: 1 / 60, reelLengthMeters: 5, maxWattsPerUnit: 14.4, wattagePresetId: 'gs8208-12v-std',
    stripResistanceOhmsPerMeter: 0.02, maxRunLengthBeforeInjectionMeters: 5,
    pricePerReelOrUnit: 38, supplierLink: 'https://www.aliexpress.com/wholesale?SearchText=GS8208+12v+60+strip',
    notes: 'Individually addressable at 12V with redundant data input; verify color order, wiring, and power against datasheet',
  }),
  led({
    id: 'led-ucs2904-24v-rgbw-architectural-strip',
    name: 'UCS2904 24V RGBW Architectural Strip (60 LED/m, 10 px/m)',
    type: 'strip', chip: 'UCS2904', voltage: 24, protocol: 'single_wire', dataRateKhz: 800,
    colorOrder: 'RGBW', channelsPerPixel: 4, unitMode: 'per_meter', pixelsPerUnit: 10, ledsPerPixel: 6,
    cutLengthMeters: 0.1, reelLengthMeters: 5, maxWattsPerUnit: 14.4, wattagePresetId: 'ucs2904-24v-rgbw',
    stripResistanceOhmsPerMeter: 0.018, maxRunLengthBeforeInjectionMeters: 10,
    pricePerReelOrUnit: 65, supplierLink: 'https://www.aliexpress.com/wholesale?SearchText=UCS2904+24v+RGBW+strip',
    notes: 'Permanent architectural use; verify IP rating and mounting requirements',
  }),
  led({
    id: 'led-apa102-5v-60-spi-strip',
    name: 'APA102 5V 60/m SPI High-FPS Strip',
    type: 'strip', chip: 'APA102', voltage: 5, protocol: 'spi', dataRateKhz: 2000,
    colorOrder: 'BRG', channelsPerPixel: 3, unitMode: 'per_meter', pixelsPerUnit: 60, ledsPerPixel: 1,
    cutLengthMeters: 1 / 60, reelLengthMeters: 5, maxWattsPerUnit: 18, wattagePresetId: 'apa102-5v-std',
    stripResistanceOhmsPerMeter: 0.02, maxRunLengthBeforeInjectionMeters: 2.5,
    pricePerReelOrUnit: 48, supplierLink: 'https://www.aliexpress.com/wholesale?SearchText=APA102+60+strip',
    notes: 'Requires clock and data; verify color order against datasheet',
  }),
  led({
    id: 'led-seed-pixel-12v-100ct',
    name: '12V Seed / Pebble Pixel String (100ct, 10cm spacing)',
    type: 'pixel_string', chip: 'WS2811', voltage: 12, protocol: 'single_wire', dataRateKhz: 800,
    colorOrder: 'RGB', channelsPerPixel: 3, unitMode: 'per_unit', pixelsPerUnit: 100, ledsPerPixel: 1,
    cutLengthMeters: 0.1, reelLengthMeters: 0, maxWattsPerUnit: 24, wattagePresetId: 'seed-pixel-12v',
    stripResistanceOhmsPerMeter: 0.012, maxRunLengthBeforeInjectionMeters: 10,
    pricePerReelOrUnit: 32, supplierLink: 'https://www.aliexpress.com/wholesale?SearchText=12v+seed+pebble+pixels',
    notes: 'Verify against datasheet',
  }),
  led({
    id: 'led-ws2812b-5v-16x16-matrix',
    name: '16×16 WS2812B 5V Matrix Panel',
    type: 'matrix_panel', chip: 'WS2812B', voltage: 5, protocol: 'single_wire', dataRateKhz: 800,
    colorOrder: 'GRB', channelsPerPixel: 3, unitMode: 'per_unit', pixelsPerUnit: 256, ledsPerPixel: 1,
    cutLengthMeters: 0.01, reelLengthMeters: 0, maxWattsPerUnit: 76.8, wattagePresetId: 'ws2812b-5v-std',
    stripResistanceOhmsPerMeter: 0.01, maxRunLengthBeforeInjectionMeters: 1,
    pricePerReelOrUnit: 28, supplierLink: 'https://www.aliexpress.com/wholesale?SearchText=16x16+WS2812B+matrix',
    notes: 'Rigid or flexible panel variants differ; verify power buses and dimensions',
  }),
  led({
    id: 'led-roofline-puck-24v-rgbw-1m',
    name: '24V RGBW Permanent Roofline Puck Track (1m unit)',
    type: 'fixture', chip: 'UCS2904', voltage: 24, protocol: 'single_wire', dataRateKhz: 800,
    colorOrder: 'RGBW', channelsPerPixel: 4, unitMode: 'per_unit', pixelsPerUnit: 10, ledsPerPixel: 1,
    cutLengthMeters: 1, reelLengthMeters: 0, maxWattsPerUnit: 14.4, wattagePresetId: 'ucs2904-24v-rgbw',
    stripResistanceOhmsPerMeter: 0.012, maxRunLengthBeforeInjectionMeters: 15,
    pricePerReelOrUnit: 42, supplierLink: 'https://www.aliexpress.com/wholesale?SearchText=24v+RGBW+permanent+roofline+puck',
    notes: '1m track/puck unit; verify spacing, IP rating, and expansion hardware',
  }),
];

export const SEED_CONTROLLERS: ControllerProduct[] = [
  controller({ id: 'ctrl-generic-wled-esp32-2port', name: 'Generic WLED ESP32 (2-Port)', ports: 2, maxPixelsPerPort: 800, maxPixelsTotal: 1600, protocolsSupported: ['WLED', 'DDP', 'E1.31', 'Art-Net'], outputVoltages: [5, 12, 24], price: 25, supplierLink: 'https://kno.wled.ge/', notes: 'Verify against datasheet' }),
  controller({ id: 'ctrl-quinled-dig-quad', name: 'QuinLED Dig-Quad (WLED ESP32 4-Port)', ports: 4, maxPixelsPerPort: 800, maxPixelsTotal: 3000, protocolsSupported: ['WLED', 'DDP', 'E1.31', 'Art-Net', 'sACN'], outputVoltages: [5, 12, 24], price: 55, supplierLink: 'https://quinled.info/quinled-dig-quad/', notes: 'Verify against datasheet' }),
  controller({ id: 'ctrl-falcon-f16v5', name: 'Falcon F16V5', ports: 16, maxPixelsPerPort: 1024, maxPixelsTotal: 16384, protocolsSupported: ['E1.31', 'sACN', 'Art-Net', 'DDP'], outputVoltages: [5, 12, 24], price: 275, supplierLink: 'https://www.pixelcontroller.com/', notes: 'Verify against datasheet' }),
  controller({ id: 'ctrl-advatek-pixlite-16-mkii', name: 'Advatek PixLite 16 MkII', ports: 16, maxPixelsPerPort: 1020, maxPixelsTotal: 16320, protocolsSupported: ['Art-Net', 'sACN', 'E1.31'], outputVoltages: [5, 12, 24], price: 260, supplierLink: 'https://www.advateklights.com/', notes: 'Verify against datasheet' }),
  controller({ id: 'ctrl-advatek-pixlite-4-rugged', name: 'Advatek PixLite 4 Rugged', ports: 4, maxPixelsPerPort: 1020, maxPixelsTotal: 4080, protocolsSupported: ['Art-Net', 'sACN', 'E1.31'], outputVoltages: [5, 12, 24], price: 145, supplierLink: 'https://www.advateklights.com/', notes: 'Verify against datasheet' }),
  controller({ id: 'ctrl-kulp-k32a-b', name: 'Kulp K32A-B (BeagleBone)', ports: 32, maxPixelsPerPort: 800, maxPixelsTotal: 25600, protocolsSupported: ['DDP', 'E1.31', 'sACN', 'Art-Net'], outputVoltages: [5, 12, 24], price: 240, supplierLink: 'https://kulplights.com/', notes: 'Verify against datasheet' }),
  controller({ id: 'ctrl-advatek-pixlite-a4-s-mk3', name: 'Advatek PixLite A4-S Mk3', ports: 4, maxPixelsPerPort: 1020, maxPixelsTotal: 4080, protocolsSupported: ['Art-Net', 'sACN'], outputVoltages: [5, 12, 24], price: 649, supplierLink: 'https://www.advateklighting.com/products/a4-s-mk3', notes: '24 universes; powered pixel outputs with smart electronic fusing; 5-24V DC input; verify against datasheet' }),
  controller({ id: 'ctrl-advatek-pixlite-e4-s-mk3', name: 'Advatek PixLite E4-S Mk3', ports: 4, maxPixelsPerPort: 1020, maxPixelsTotal: 4080, protocolsSupported: ['Art-Net', 'sACN'], outputVoltages: [5, 12, 24], price: 449, supplierLink: 'https://www.advateklighting.com/products/e4-s-mk3', notes: '24 universes; non-powered outputs — pixel power not routed through controller; verify against datasheet' }),
  controller({ id: 'ctrl-advatek-pixlite-e16-s-mk3', name: 'Advatek PixLite E16-S Mk3', ports: 16, maxPixelsPerPort: 1020, maxPixelsTotal: 16320, protocolsSupported: ['Art-Net', 'sACN'], outputVoltages: [5, 12, 24], price: 1099, supplierLink: 'https://www.advateklighting.com/products/e16-s-mk3', notes: '96 universes; non-powered outputs — pixel power not routed through controller; verify against datasheet' }),
  controller({ id: 'ctrl-advatek-pixlite-t8-s-mk3', name: 'Advatek PixLite T8-S Mk3 (Long Range)', ports: 16, maxPixelsPerPort: 1020, maxPixelsTotal: 16320, protocolsSupported: ['Art-Net', 'sACN'], outputVoltages: [5, 12, 24], price: 1150, supplierLink: 'https://www.advateklighting.com/products/t8-s-mk3', longRange: { maxReceivers: 8, receiverProductIds: ['rcvr-advatek-pixlite-r1f-s', 'rcvr-advatek-pixlite-r2f-s', 'rcvr-advatek-pixlite-r4d-s'] }, notes: '96 universes; long-range transmitter: 8 RJ45 outputs feed up to 8 R2/R4 receivers (up to 300m away) driving up to 16 pixel runs / 16,320 RGB pixels total; receivers required and powered locally; verify against datasheet' }),
  controller({ id: 'ctrl-advatek-pixlite-t16x-s-mk3', name: 'Advatek PixLite T16X-S Mk3 (Long Range)', ports: 16, maxPixelsPerPort: 1020, maxPixelsTotal: 16320, protocolsSupported: ['Art-Net', 'sACN'], outputVoltages: [5, 12, 24], price: 1249, supplierLink: 'https://www.advateklighting.com/products/t16x-s-mk3', longRange: { maxReceivers: 16, receiverProductIds: ['rcvr-advatek-pixlite-r1f-s', 'rcvr-advatek-pixlite-r2f-s'] }, notes: '96 universes; long-range transmitter: 16 RJ45 outputs feed up to 16 R1/R2 receivers (up to 300m away); receivers required and powered locally; verify against datasheet' }),
];

const receiver = (item: SeedInput<ReceiverProduct>): ReceiverProduct => ({ ...item, verified: false, isCustom: false });

export const SEED_RECEIVERS: ReceiverProduct[] = [
  receiver({ id: 'rcvr-advatek-pixlite-r1f-s', name: 'Advatek PixLite R1F-S Receiver', outputs: 1, maxPixelsPerOutput: 1020, price: 99, supplierLink: 'https://www.advateklighting.com/products/r1f-s', notes: 'Slimline single-output receiver; 5-48V input; pairs with T8-S/T16X-S Mk3 transmitters; verify against datasheet' }),
  receiver({ id: 'rcvr-advatek-pixlite-r2f-s', name: 'Advatek PixLite R2F-S Receiver', outputs: 2, maxPixelsPerOutput: 1020, price: 149, supplierLink: 'https://www.advateklighting.com/products/r2f-s', notes: 'Two-output receiver; pairs with T8-S/T16X-S Mk3 transmitters; verify against datasheet' }),
  receiver({ id: 'rcvr-advatek-pixlite-r4d-s', name: 'Advatek PixLite R4D-S Receiver', outputs: 4, maxPixelsPerOutput: 510, price: 175, supplierLink: 'https://www.advateklighting.com/products/r4d-s', notes: 'Four-output differential receiver, 510 RGB pixels per output; compatible with T8-S Mk3 only (requires full-width transmitter output); verify against datasheet' }),
];

const meanWell = (series: PowerSupplyProduct['series'], modelNumber: string, voltage: PowerSupplyProduct['voltage'], wattage: number, efficiency: number, ipRating: PowerSupplyProduct['ipRating'], price: number): PowerSupplyProduct => psu({
  id: `psu-${modelNumber.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
  name: `Mean Well ${modelNumber}`,
  manufacturer: 'Mean Well', series, modelNumber, voltage, wattage, efficiency, ipRating, price,
  supplierLink: `https://www.meanwell.com/productPdf.aspx?i=${encodeURIComponent(modelNumber)}`,
  notes: 'Verify against datasheet',
});

const emitever = (modelNumber: string, voltage: PowerSupplyProduct['voltage'], wattage: number, ipRating: PowerSupplyProduct['ipRating'], price: number): PowerSupplyProduct => psu({
  id: `psu-${modelNumber.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
  name: `EMITEVER ${modelNumber}`,
  manufacturer: 'EMITEVER', series: 'Custom', modelNumber, voltage, wattage,
  efficiency: 0.88, ipRating, price,
  supplierLink: 'https://emitever.com/pages/resourcedownloads',
  notes: '110-277V AC universal input; UL/cUL listed, Type HL, wet location; 5-in-1 dimmable (Triac/0-10V/1-10V/potentiometer/10V PWM) but usable non-dimmed; efficiency up to 92% @ 277V, 88% typical @ 120V shown; verify wattage-specific specs and price against datasheet',
});

export const SEED_POWER_SUPPLIES: PowerSupplyProduct[] = [
  meanWell('LRS', 'LRS-100-5', 5, 90, 0.82, 'IP20', 22),
  meanWell('LRS', 'LRS-200-5', 5, 200, 0.87, 'IP20', 32),
  meanWell('LRS', 'LRS-350-5', 5, 300, 0.835, 'IP20', 38),
  meanWell('LRS', 'LRS-100-12', 12, 102, 0.86, 'IP20', 22),
  meanWell('LRS', 'LRS-200-12', 12, 204, 0.875, 'IP20', 32),
  meanWell('LRS', 'LRS-350-12', 12, 348, 0.85, 'IP20', 38),
  meanWell('LRS', 'LRS-150-24', 24, 156, 0.89, 'IP20', 26),
  meanWell('LRS', 'LRS-350-24', 24, 350.4, 0.88, 'IP20', 38),
  meanWell('HLG', 'HLG-120H-12', 12, 120, 0.92, 'IP67', 65),
  meanWell('HLG', 'HLG-240H-12', 12, 192, 0.90, 'IP67', 95),
  meanWell('HLG', 'HLG-320H-12', 12, 264, 0.91, 'IP67', 125),
  meanWell('HLG', 'HLG-600H-12', 12, 480, 0.92, 'IP67', 210),
  meanWell('HLG', 'HLG-120H-24', 24, 120, 0.93, 'IP67', 65),
  meanWell('HLG', 'HLG-240H-24', 24, 240, 0.925, 'IP67', 95),
  meanWell('HLG', 'HLG-320H-24', 24, 320, 0.94, 'IP67', 125),
  meanWell('HLG', 'HLG-480H-24', 24, 480, 0.94, 'IP67', 185),
  meanWell('HLG', 'HLG-600H-24', 24, 600, 0.95, 'IP67', 215),
  meanWell('ELG', 'ELG-150-12', 12, 120, 0.88, 'IP67', 48),
  meanWell('ELG', 'ELG-240-24', 24, 240, 0.92, 'IP67', 68),
  meanWell('RSP', 'RSP-320-5', 5, 300, 0.83, 'IP20', 58),
  meanWell('RSP', 'RSP-500-12', 12, 500, 0.88, 'IP20', 98),
  meanWell('SE', 'SE-600-12', 12, 600, 0.83, 'IP20', 105),
  meanWell('SE', 'SE-600-24', 24, 600, 0.87, 'IP20', 105),
  psu({
    id: 'psu-led-drj-300-12',
    name: 'American Lighting LED-DRJ-300-12',
    manufacturer: 'American Lighting', series: 'Custom', modelNumber: 'LED-DRJ-300-12',
    voltage: 12, wattage: 300, efficiency: 0.88, ipRating: 'IP66', price: 187,
    supplierLink: 'https://americanlighting.com/led-drj-300',
    notes: '100-277V AC universal input; cULus listed for wet locations, 25A @ 12V, 30W minimum load; verify against datasheet',
  }),
  emitever('PWR-G24V-080-66-U-D-J', 24, 80, 'IP66', 60),
  emitever('PWR-G24V-200-66-U-D-J', 24, 200, 'IP66', 110),
  emitever('PWR-G24V-500-66-U-D-J', 24, 500, 'IP66', 250),
  emitever('PWR-G24V-600-66-U-D-J', 24, 600, 'IP66', 300),
  emitever('PWR-G48V-288-66-U-D-J', 48, 288, 'IP67', 210),
  emitever('PWR-G48V-384-66-U-D-J', 48, 384, 'IP67', 270),
];

export const SEED_DISTROS: DistroProduct[] = [
  distro({
    id: 'distro-quinled-dig-octa-power-5',
    name: 'QuinLED Dig-Octa Power-5',
    supportedVoltages: [5, 12, 24],
    continuousAmps: 50,
    inputCount: 3,
    inputMaxAmps: 20,
    outputCount: 12,
    outputMaxAmps: 10,
    price: 32.5,
    supplierLink: 'https://dig-octa.info/power-5.html',
    notes: '50A continuous board rating; 12 fused pluggable outputs; wire all three 20A input terminals to exactly one PSU; max 25A input fuse and 10A output fuse; verify against manufacturer documentation',
  }),
  distro({
    id: 'distro-quinled-dig-octa-power-7',
    name: 'QuinLED Dig-Octa Power-7',
    supportedVoltages: [5, 12, 24],
    continuousAmps: 50,
    inputCount: 3,
    inputMaxAmps: 20,
    outputCount: 16,
    outputMaxAmps: 10,
    price: 34.99,
    supplierLink: 'https://dig-octa.info/power-7.html',
    notes: '50A continuous board rating; 16 fused screw-terminal outputs; wire all three 20A input terminals to exactly one PSU; adjacent output pairs can be doubled up to 20A with manufacturer-approved fork crimps; verify against manufacturer documentation',
  }),
];

const wireAccessory = (awg: number, price: number): AccessoryProduct => accessory({
  id: `acc-wire-${awg}awg`, name: `${awg} AWG Stranded Copper Wire`, category: 'wire', spec: `${awg} AWG stranded copper, red/black zip or speaker wire`, awg, unit: 'ft', price, quantityRule: 'per_wire_length', quantityMultiplier: 1, supplierLink: 'https://www.monoprice.com/', notes: 'Verify against datasheet',
});

export const SEED_ACCESSORIES: AccessoryProduct[] = [
  wireAccessory(22, 0.18), wireAccessory(20, 0.24), wireAccessory(18, 0.32), wireAccessory(16, 0.45),
  wireAccessory(14, 0.65), wireAccessory(12, 0.9), wireAccessory(10, 1.35), wireAccessory(8, 2.1),
  accessory({ id: 'acc-xconnect-pigtail-pair', name: 'Waterproof 3-pin xConnect / JST Pigtail Pair', category: 'connector', spec: '13.5mm xConnect-compatible male/female pair, 18 AWG leads', unit: 'each', price: 2.5, quantityRule: 'per_run', quantityMultiplier: 1, supplierLink: 'https://www.raywu.com/', notes: 'Verify connector standard; xConnect and JST are not interchangeable' }),
  accessory({ id: 'acc-injection-tap-splice', name: 'Power Injection T-Tap / Waterproof Splice', category: 'connector', spec: 'Waterproof 2-conductor power injection splice or T-tap', unit: 'each', price: 1.25, quantityRule: 'per_injection', quantityMultiplier: 1, supplierLink: 'https://www.raywu.com/', notes: 'Verify against datasheet' }),
  accessory({ id: 'acc-ato-blade-fuse', name: 'ATC/ATO Blade Fuse', category: 'fuse', spec: 'Automotive ATC/ATO blade fuse; final rating selected by calculation', unit: 'each', price: 0.5, quantityRule: 'manual', quantityMultiplier: 1, supplierLink: 'https://www.bussmann.com/', notes: 'Verify voltage and interrupt rating' }),
  accessory({ id: 'acc-inline-ato-fuse-holder', name: 'Inline ATC Fuse Holder', category: 'fuse_holder', spec: 'Inline ATC/ATO fuse holder, 12 AWG leads', unit: 'each', price: 2.25, quantityRule: 'per_run', quantityMultiplier: 1, supplierLink: 'https://www.bussmann.com/', notes: 'One per run feed; add extras for power injections as required' }),
  accessory({ id: 'acc-nema-enclosure', name: 'Weatherproof NEMA Enclosure', category: 'enclosure', spec: 'Medium gasketed polycarbonate enclosure for controller and small PSU', unit: 'each', price: 45, quantityRule: 'per_controller', quantityMultiplier: 1, supplierLink: 'https://www.polycase.com/', notes: 'Verify internal dimensions and thermal derating' }),
  accessory({ id: 'acc-mounting-channel-clips', name: 'Mounting Clips / Aluminum Channel Clips', category: 'mounting_clip', spec: 'Strip/channel mounting clip or screw-in clip', unit: 'each', price: 0.35, quantityRule: 'per_meter', quantityMultiplier: 3, supplierLink: 'https://www.aliexpress.com/', notes: 'Three clips per metre nominal spacing' }),
];

export const SEED_LIBRARIES: Libraries = {
  leds: SEED_LED_PRODUCTS,
  controllers: SEED_CONTROLLERS,
  powerSupplies: SEED_POWER_SUPPLIES,
  distros: SEED_DISTROS,
  receivers: SEED_RECEIVERS,
  accessories: SEED_ACCESSORIES,
};

export function createSeedLibraries(): Libraries {
  return structuredClone(SEED_LIBRARIES);
}
