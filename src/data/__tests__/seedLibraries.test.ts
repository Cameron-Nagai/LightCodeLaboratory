import { describe, expect, it } from 'vitest';
import { calculateProjectPlan } from '../../engine';
import { PIXEL_WATTAGE_PRESETS } from '../../engine/constants';
import { librariesSchema, projectSchema } from '../../types/schemas';
import { createExampleProject } from '../exampleProject';
import { createSeedLibraries, SEED_ACCESSORIES, SEED_CONTROLLERS, SEED_DISTROS, SEED_LED_PRODUCTS, SEED_POWER_SUPPLIES, SEED_RECEIVERS } from '../seedLibraries';

describe('seed libraries', () => {
  it('matches strip presets to the catalog group size and full-white W/m at catalog precision', () => {
    for (const strip of SEED_LED_PRODUCTS.filter((led) => led.type === 'strip')) {
      const preset = PIXEL_WATTAGE_PRESETS[strip.wattagePresetId!];
      expect(preset, strip.name).toBeDefined();
      expect(preset.ledsPerPixel ?? 1, strip.name).toBe(strip.ledsPerPixel);
      expect(preset.voltage, strip.name).toBe(strip.voltage);
      expect(preset.wattsPerPixel * strip.pixelsPerUnit, strip.name).toBeCloseTo(strip.maxWattsPerUnit, 1);
    }
  });

  it('provides the required product coverage and marks every item unverified/non-custom', () => {
    expect(SEED_LED_PRODUCTS.length).toBeGreaterThanOrEqual(10);
    expect(SEED_CONTROLLERS.length).toBeGreaterThanOrEqual(6);
    expect(SEED_POWER_SUPPLIES.length).toBeGreaterThanOrEqual(23);
    expect(SEED_ACCESSORIES.length).toBeGreaterThanOrEqual(14);
    expect(SEED_RECEIVERS.length).toBeGreaterThanOrEqual(3);
    for (const item of [...SEED_LED_PRODUCTS, ...SEED_CONTROLLERS, ...SEED_POWER_SUPPLIES, ...SEED_RECEIVERS, ...SEED_ACCESSORIES]) {
      expect(item.verified).toBe(false);
      expect(item.isCustom).toBe(false);
    }
  });

  it('covers LED types, voltages, protocols, RGB/RGBW, and SPI', () => {
    expect(new Set(SEED_LED_PRODUCTS.map((led) => led.type))).toEqual(new Set(['strip', 'pixel_string', 'bullet_node', 'fixture', 'matrix_panel']));
    expect(new Set(SEED_LED_PRODUCTS.map((led) => led.voltage))).toEqual(new Set([5, 12, 24]));
    expect(SEED_LED_PRODUCTS.some((led) => led.protocol === 'spi')).toBe(true);
    expect(SEED_LED_PRODUCTS.some((led) => led.channelsPerPixel === 4)).toBe(true);
  });

  it('uses the datasheet-verified BGR color order for APA102', () => {
    expect(SEED_LED_PRODUCTS.find((led) => led.id === 'led-apa102-5v-60-spi-strip')?.colorOrder).toBe('BGR');
  });

  it('includes the missing comparison-spreadsheet pixel chips with key datasheet specs', () => {
    const expectations: Record<string, Partial<(typeof SEED_LED_PRODUCTS)[number]>> = {
      'led-sk6812-rgb-5v-60-strip': { chip: 'SK6812', colorOrder: 'GRB', channelsPerPixel: 3, maxWattsPerUnit: 18 },
      'led-sk6812-wwa-5v-60-strip': { chip: 'SK6812', colorOrder: 'RGB', channelsPerPixel: 3, maxWattsPerUnit: 18 },
      'led-ws2813-5v-60-dual-data-strip': { chip: 'WS2813', colorOrder: 'GRB', maxWattsPerUnit: 16.2 },
      'led-ws2815-rgbw-12v-60-dual-data-strip': { chip: 'WS2815', colorOrder: 'GRBW', channelsPerPixel: 4, voltage: 12 },
      'led-ws2816-5v-60-16bit-strip': { chip: 'WS2816', maxWattsPerUnit: 15, dataRateKhz: 800 },
      'led-sk9822-5v-60-spi-strip': { chip: 'SK9822', protocol: 'spi', colorOrder: 'BGR' },
      'led-hd107s-5v-60-spi-strip': { chip: 'HD107S', protocol: 'spi', colorOrder: 'BGR', maxWattsPerUnit: 16.2 },
      'led-hd108-5v-60-16bit-spi-strip': { chip: 'HD108', protocol: 'spi', colorOrder: 'RGB' },
      'led-cs8812-12v-60-dual-data-strip': { chip: 'CS8812', voltage: 12, maxWattsPerUnit: 12.6 },
      'led-apa106-5v-thruhole-50': { chip: 'APA106', type: 'pixel_string', pixelsPerUnit: 50, maxWattsPerUnit: 15 },
      'led-pl9823-5v-thruhole-50': { chip: 'PL9823', type: 'pixel_string', pixelsPerUnit: 50, maxWattsPerUnit: 14 },
    };
    for (const [id, expected] of Object.entries(expectations)) {
      const product = SEED_LED_PRODUCTS.find((led) => led.id === id);
      expect(product, id).toBeDefined();
      expect(product).toMatchObject(expected);
    }
    expect(librariesSchema.safeParse({ ...createSeedLibraries(), leds: SEED_LED_PRODUCTS.filter((led) => expectations[led.id]) }).success).toBe(true);
  });

  it('includes a GS8208 inventory item with a matching wattage preset', () => {
    const product = SEED_LED_PRODUCTS.find((led) => led.id === 'led-gs8208-12v-60-dual-data-strip');
    expect(product).toMatchObject({
      chip: 'GS8208',
      voltage: 12,
      protocol: 'single_wire',
      dataRateKhz: 800,
      channelsPerPixel: 3,
      wattagePresetId: 'gs8208-12v-std',
    });
    expect(PIXEL_WATTAGE_PRESETS['gs8208-12v-std'].wattsPerPixel).toBeCloseTo(0.24);
  });

  it('includes authentic Mean Well LRS, HLG, ELG, RSP, and SE models', () => {
    const names = new Set(SEED_POWER_SUPPLIES.map((psu) => psu.modelNumber));
    for (const model of ['LRS-350-5', 'LRS-350-12', 'LRS-350-24', 'HLG-600H-12', 'HLG-600H-24', 'ELG-150-12', 'ELG-240-24', 'RSP-320-5', 'RSP-500-12', 'SE-600-12', 'SE-600-24']) {
      expect(names.has(model)).toBe(true);
    }
    expect(SEED_POWER_SUPPLIES.filter((psu) => psu.series !== 'Custom').every((psu) => psu.manufacturer === 'Mean Well')).toBe(true);
  });

  it('includes the full Advatek PixLite Mk3 controller lineup', () => {
    const mk3 = SEED_CONTROLLERS.filter((ctrl) => ctrl.name.includes('Mk3'));
    expect(mk3.map((ctrl) => ctrl.id).sort()).toEqual([
      'ctrl-advatek-pixlite-a4-s-mk3',
      'ctrl-advatek-pixlite-e16-s-mk3',
      'ctrl-advatek-pixlite-e4-s-mk3',
      'ctrl-advatek-pixlite-t16x-s-mk3',
      'ctrl-advatek-pixlite-t8-s-mk3',
    ]);
    for (const ctrl of mk3) {
      expect(ctrl.maxPixelsPerPort).toBe(1020);
      expect(ctrl.protocolsSupported).toContain('Art-Net');
      expect(ctrl.protocolsSupported).toContain('sACN');
    }
    expect(mk3.find((ctrl) => ctrl.id === 'ctrl-advatek-pixlite-e16-s-mk3')).toMatchObject({ ports: 16, maxPixelsTotal: 16320 });
    expect(mk3.find((ctrl) => ctrl.id === 'ctrl-advatek-pixlite-a4-s-mk3')).toMatchObject({ ports: 4, maxPixelsTotal: 4080 });
  });

  it('retains the distinct controller and receiver RGBW ratings when loading the catalog', () => {
    const saved = librariesSchema.parse(createSeedLibraries());
    const controllers = saved.controllers.filter(item => item.manufacturer === 'Advatek');
    const receivers = saved.receivers.filter(item => item.id.startsWith('rcvr-advatek-'));
    expect(controllers).toHaveLength(10);
    expect(receivers).toHaveLength(5);
    for (const controller of controllers) {
      expect(controller.maxRgbwPixelsPerPort, controller.name).toBe(controller.id === 'ctrl-advatek-pixlite-4-rugged' ? 512 : 768);
    }
    for (const receiver of receivers) {
      expect(receiver.maxRgbwPixelsPerOutput, receiver.name).toBe(receiver.id === 'rcvr-advatek-pixlite-r4d-s' ? 384 : 768);
    }
  });

  it('links long-range transmitters to compatible seeded receivers', () => {
    const receiverIds = new Set(SEED_RECEIVERS.map((receiver) => receiver.id));
    const transmitters = SEED_CONTROLLERS.filter((ctrl) => ctrl.longRange);
    expect(transmitters.map((ctrl) => ctrl.id).sort()).toEqual([
      'ctrl-advatek-pixlite-t16x-s-mk3',
      'ctrl-advatek-pixlite-t8-s-mk3',
      'ctrl-falcon-f16v4',
      'ctrl-falcon-f16v5',
      'ctrl-falcon-f48v4-ns',
      'ctrl-falcon-f48v5',
      'ctrl-sheet-advatek-pixlite-16-long-range-mk2',
      'ctrl-sheet-experience-lights-genius-long-range-pixel-controller',
      'ctrl-sheet-falcon-f48',
    ]);
    for (const transmitter of transmitters) {
      expect(transmitter.longRange!.receiverProductIds.length).toBeGreaterThan(0);
      for (const id of transmitter.longRange!.receiverProductIds) expect(receiverIds.has(id)).toBe(true);
    }
    // R4D-S requires a full-width output: T8-S only, not T16X-S.
    const t16x = transmitters.find((ctrl) => ctrl.id === 'ctrl-advatek-pixlite-t16x-s-mk3');
    expect(t16x!.longRange!.receiverProductIds).not.toContain('rcvr-advatek-pixlite-r4d-s');
    expect(SEED_RECEIVERS.find((receiver) => receiver.id === 'rcvr-advatek-pixlite-r4d-s')).toMatchObject({ outputs: 4, maxPixelsPerOutput: 510 });
  });

  it('includes the American Lighting LED-DRJ-300-12 inventory item', () => {
    const product = SEED_POWER_SUPPLIES.find((psu) => psu.id === 'psu-led-drj-300-12');
    expect(product).toMatchObject({
      manufacturer: 'American Lighting',
      series: 'Custom',
      modelNumber: 'LED-DRJ-300-12',
      voltage: 12,
      wattage: 300,
      ipRating: 'IP66',
    });
  });

  it('includes the EMITEVER PWR-G24V 24V driver lineup in 80/200/500/600W models', () => {
    const models = SEED_POWER_SUPPLIES.filter((psu) => psu.manufacturer === 'EMITEVER' && psu.voltage === 24);
    expect(models.map((psu) => psu.wattage).sort((a, b) => a - b)).toEqual([80, 200, 500, 600]);
    for (const model of models) {
      expect(model).toMatchObject({ series: 'Custom', voltage: 24, ipRating: 'IP66' });
      expect(model.modelNumber).toMatch(/^PWR-G24V-\d+-66-U-D-J$/);
    }
  });

  it('includes the EMITEVER PWR-G48V 48V driver lineup in 288/384W models', () => {
    const models = SEED_POWER_SUPPLIES.filter((psu) => psu.manufacturer === 'EMITEVER' && psu.voltage === 48);
    expect(models.map((psu) => psu.wattage).sort((a, b) => a - b)).toEqual([288, 384]);
    for (const model of models) {
      expect(model).toMatchObject({ series: 'Custom', voltage: 48, ipRating: 'IP67' });
      expect(model.modelNumber).toMatch(/^PWR-G48V-\d+-66-U-D-J$/);
    }
    expect(SEED_POWER_SUPPLIES.some((psu) => psu.id === 'psu-pwr-g48v-384-66-u-d-j')).toBe(true);
  });

  it('includes the QuinLED Dig-Octa Power-5 and Power-7 distribution boards with manufacturer ratings', () => {
    const power5 = SEED_DISTROS.find((distro) => distro.id === 'distro-quinled-dig-octa-power-5');
    const power7 = SEED_DISTROS.find((distro) => distro.id === 'distro-quinled-dig-octa-power-7');
    expect(power5).toMatchObject({
      supportedVoltages: [5, 12, 24],
      continuousAmps: 50,
      inputCount: 3,
      inputMaxAmps: 20,
      outputCount: 12,
      outputMaxAmps: 10,
    });
    expect(power7).toMatchObject({
      supportedVoltages: [5, 12, 24],
      continuousAmps: 50,
      inputCount: 3,
      inputMaxAmps: 20,
      outputCount: 16,
      outputMaxAmps: 10,
    });
    for (const distro of SEED_DISTROS) {
      expect(distro.verified).toBe(false);
      expect(distro.isCustom).toBe(false);
    }
  });


  it('records the audited data topology and physical power capabilities for all sixteen audited controllers', () => {
    const expectations: Record<string, {
      ports: number; maxPixelsPerPort: number; maxPixelsTotal: number; powerOutputs: number;
      maxAmpsPerOutput?: number; maxAmps?: number; bank?: { outputs: number; maxAmps: number };
      acWatts?: number; builtInSupply?: unknown; clocklessOnly?: boolean; expandedPorts?: number;
    }> = {
      'ctrl-falcon-f16v5': { ports: 16, maxPixelsPerPort: 1024, maxPixelsTotal: 32768, powerOutputs: 16, maxAmpsPerOutput: 5, maxAmps: 60, bank: { outputs: 8, maxAmps: 30 } },
      'ctrl-falcon-f16v4': { ports: 16, maxPixelsPerPort: 1024, maxPixelsTotal: 32768, powerOutputs: 16, maxAmpsPerOutput: 5, maxAmps: 60, bank: { outputs: 8, maxAmps: 30 } },
      'ctrl-falcon-f48v5': { ports: 48, maxPixelsPerPort: 704, maxPixelsTotal: 32768, powerOutputs: 4, maxAmpsPerOutput: 5, clocklessOnly: true },
      'ctrl-falcon-f48v4-ns': { ports: 48, maxPixelsPerPort: 704, maxPixelsTotal: 32768, powerOutputs: 4, maxAmpsPerOutput: 5, clocklessOnly: true },
      'ctrl-advatek-pixlite-16-mkii': { ports: 16, maxPixelsPerPort: 1020, maxPixelsTotal: 16320, powerOutputs: 16, maxAmpsPerOutput: 4, maxAmps: 64, bank: { outputs: 8, maxAmps: 32 }, expandedPorts: 32 },
      'ctrl-advatek-pixlite-4-rugged': { ports: 4, maxPixelsPerPort: 680, maxPixelsTotal: 2720, powerOutputs: 4, maxAmpsPerOutput: 5, maxAmps: 30, expandedPorts: 8 },
      'ctrl-advatek-pixlite-a4-s-mk3': { ports: 4, maxPixelsPerPort: 1020, maxPixelsTotal: 4080, powerOutputs: 4, maxAmpsPerOutput: 7, maxAmps: 28, expandedPorts: 8 },
      'ctrl-advatek-pixlite-e4-s-mk3': { ports: 4, maxPixelsPerPort: 1020, maxPixelsTotal: 4080, powerOutputs: 0, expandedPorts: 8 },
      'ctrl-advatek-pixlite-e16-s-mk3': { ports: 16, maxPixelsPerPort: 1020, maxPixelsTotal: 16320, powerOutputs: 0, expandedPorts: 32 },
      'ctrl-advatek-pixlite-t8-s-mk3': { ports: 16, maxPixelsPerPort: 1020, maxPixelsTotal: 16320, powerOutputs: 0, acWatts: 50, expandedPorts: 32 },
      'ctrl-advatek-pixlite-t16x-s-mk3': { ports: 16, maxPixelsPerPort: 1020, maxPixelsTotal: 16320, powerOutputs: 0, acWatts: 50, expandedPorts: 32 },
      'ctrl-sheet-falcon-f4v3': { ports: 4, maxPixelsPerPort: 1024, maxPixelsTotal: 4096, powerOutputs: 4, maxAmpsPerOutput: 5 },
      'ctrl-sheet-falcon-f48': { ports: 48, maxPixelsPerPort: 1022, maxPixelsTotal: 16384, powerOutputs: 0, clocklessOnly: true },
      'ctrl-sheet-advatek-pixlite-4-mk2': { ports: 4, maxPixelsPerPort: 1020, maxPixelsTotal: 4080, powerOutputs: 4, maxAmpsPerOutput: 5, maxAmps: 30, expandedPorts: 8 },
      'ctrl-sheet-advatek-pixlite-16-long-range-mk2': { ports: 16, maxPixelsPerPort: 1020, maxPixelsTotal: 16320, powerOutputs: 0, expandedPorts: 32 },
      'ctrl-sheet-advatek-pixlite-16-plug-and-play-mk2': { ports: 16, maxPixelsPerPort: 1020, maxPixelsTotal: 16320, powerOutputs: 16, builtInSupply: [
        { voltage: 5, maxWattsPerOutput: 18.75, maxWatts: 300 },
        { voltage: 12, maxWattsPerOutput: 20, maxWatts: 320.4 },
      ], expandedPorts: 32 },
    };
    expect(SEED_CONTROLLERS.filter((ctrl) => ctrl.pixelPower !== undefined).map((ctrl) => ctrl.id).sort()).toEqual(Object.keys(expectations).sort());
    for (const [id, expected] of Object.entries(expectations)) {
      const ctrl = SEED_CONTROLLERS.find((candidate) => candidate.id === id);
      expect(ctrl, id).toBeDefined();
      expect(ctrl).toMatchObject({
        ports: expected.ports,
        maxPixelsPerPort: expected.maxPixelsPerPort,
        maxPixelsTotal: expected.maxPixelsTotal,
      });
      if (expected.clocklessOnly) expect(ctrl?.clocklessOnly).toBe(true);
      expect(ctrl?.pixelPower?.outputs).toBe(expected.powerOutputs);
      expect(ctrl?.pixelPower?.maxAmpsPerOutput).toBe(expected.maxAmpsPerOutput);
      expect(ctrl?.pixelPower?.maxAmps).toBe(expected.maxAmps);
      expect(ctrl?.pixelPower?.bank).toEqual(expected.bank);
      expect(ctrl?.acInput?.estimatedWatts).toBe(expected.acWatts);
      if (expected.builtInSupply) expect(ctrl?.pixelPower?.builtInSupply).toEqual(expected.builtInSupply);
      if (expected.expandedPorts) {
        expect(ctrl?.supportsExpandedMode).toBe(true);
        expect(ctrl!.ports * 2).toBe(expected.expandedPorts);
        if (ctrl?.pixelPower?.outputs) expect(ctrl.notes).toContain('physical power outputs');
      }
    }
    // The headline Rugged correction: expanded mode is 8×340 DATA, not 8 powered outputs.
    const rugged = SEED_CONTROLLERS.find((ctrl) => ctrl.id === 'ctrl-advatek-pixlite-4-rugged')!;
    expect(rugged.maxPixelsPerPort / 2).toBe(340);
    expect(rugged.pixelPower).toEqual({ outputs: 4, maxAmpsPerOutput: 5, maxAmps: 30 });
  });

  it('passes Zod library validation', () => {
    expect(librariesSchema.safeParse(createSeedLibraries()).success).toBe(true);
  });
});

describe('createExampleProject', () => {
  it('creates a schema-valid roofline project with three manually assigned runs', () => {
    const project = createExampleProject();
    expect(projectSchema.safeParse(project).success).toBe(true);
    expect(project.name).toBe('House Roofline Holiday & Permanent Install');
    expect(project.runs).toHaveLength(3);
    expect(project.runs.every((run) => run.controllerInstanceId === project.controllers[0].id)).toBe(true);
    expect(project.runs.map((run) => run.name)).toEqual(['Lower Eave — Front', 'Upper Gable — Peak', 'Garage Arch & Columns']);
  });

  it('can be calculated by the engine', () => {
    const project = createExampleProject();
    const plan = calculateProjectPlan(project, createSeedLibraries());
    expect(plan.runLoads.map((load) => load.pixels)).toEqual([120, 150, 360]);
    expect(plan.dataPlan.unassignedRunIds).toEqual([]);
    expect(plan.powerPlan.distroPlans).toHaveLength(1);
    expect(plan.powerPlan.distroPlans[0].runIds).toHaveLength(3);
    expect(plan.powerPlan.distroPlans[0].powerSupply?.id).toBe('psu-lrs-350-12');
    expect(plan.powerPlan.psuInstancePlans).toHaveLength(1);
    expect(plan.powerPlan.psuInstancePlans[0].fedDistroIds).toEqual([project.distros[0].id]);
    expect(plan.powerPlan.psuInstancePlans[0].totalWatts).toBeCloseTo(plan.powerPlan.distroPlans[0].totalWatts, 5);
    expect(plan.powerPlan.psuInstancePlans[0].overloaded).toBe(false);
    // The instance-fed distro must not double-count its supply in the BOM.
    const psuLine = plan.bom.lines.find((line) => line.id === 'psu:psu-lrs-350-12');
    expect(psuLine?.quantity).toBe(1);
    expect(plan.validationIssues.filter((issue) => issue.code.startsWith('distro') || issue.code === 'missing-distro-psu')).toEqual([]);
    expect(plan.bom.lines.length).toBeGreaterThan(0);
    expect(plan.bom.lines.some((line) => line.category === 'distro')).toBe(true);
  });
});
