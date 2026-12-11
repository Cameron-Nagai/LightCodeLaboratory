import type { ControllerProduct, DistroProduct, LedProduct, Libraries, PowerSupplyProduct, Project, ReceiverProduct, Run } from '../../types/models';
import { DEFAULT_ASSUMPTIONS } from '../constants';

export function ledProduct(overrides: Partial<LedProduct> = {}): LedProduct {
  return {
    id: 'led-1',
    name: 'Test RGB Strip',
    type: 'strip',
    chip: 'WS2812B',
    voltage: 5,
    protocol: 'single_wire',
    dataRateKhz: 800,
    colorOrder: 'GRB',
    channelsPerPixel: 3,
    unitMode: 'per_meter',
    pixelsPerUnit: 60,
    cutLengthMeters: 1 / 60,
    reelLengthMeters: 5,
    maxWattsPerUnit: 18,
    stripResistanceOhmsPerMeter: 0.02,
    maxRunLengthBeforeInjectionMeters: 5,
    pricePerReelOrUnit: 50,
    supplierLink: 'https://example.com/led',
    verified: false,
    isCustom: false,
    ...overrides,
  };
}

export function controllerProduct(overrides: Partial<ControllerProduct> = {}): ControllerProduct {
  return {
    id: 'controller-1',
    name: 'Test Controller',
    ports: 4,
    maxPixelsPerPort: 500,
    maxPixelsTotal: 2000,
    protocolsSupported: ['Art-Net', 'sACN'],
    outputVoltages: [5, 12, 24],
    price: 200,
    supplierLink: 'https://example.com/controller',
    verified: false,
    isCustom: false,
    ...overrides,
  };
}

export function psuProduct(overrides: Partial<PowerSupplyProduct> = {}): PowerSupplyProduct {
  return {
    id: 'psu-100-5',
    name: 'Mean Well LRS-100-5',
    manufacturer: 'Mean Well',
    series: 'LRS',
    modelNumber: 'LRS-100-5',
    voltage: 5,
    wattage: 100,
    efficiency: 0.88,
    ipRating: 'IP20',
    price: 20,
    supplierLink: 'https://example.com/psu',
    verified: false,
    isCustom: false,
    ...overrides,
  };
}

export function distroProduct(overrides: Partial<DistroProduct> = {}): DistroProduct {
  return {
    id: 'distro-1',
    name: 'Test Distro',
    supportedVoltages: [5, 12, 24],
    continuousAmps: 50,
    inputCount: 3,
    inputMaxAmps: 20,
    outputCount: 12,
    outputMaxAmps: 10,
    price: 35,
    supplierLink: 'https://example.com/distro',
    verified: false,
    isCustom: false,
    ...overrides,
  };
}

export function testRun(overrides: Partial<Run> = {}): Run {
  return {
    id: 'run-1',
    projectId: 'project-1',
    name: 'Run 1',
    ledProductId: 'led-1',
    inputMode: 'length',
    lengthMeters: 5,
    pixelCount: 300,
    brightnessCapPercent: 100,
    wattageMode: 'product_default',
    feedPosition: 'start',
    feedWireLengthMeters: 2,
    ...overrides,
  };
}

export function testProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'project-1',
    schemaVersion: 1,
    name: 'Test Project',
    client: 'Client',
    siteNotes: '',
    mainsVoltage: 120,
    breakerRatingAmps: 15,
    currency: 'USD',
    markupPercent: 20,
    laborHours: 2,
    laborRate: 75,
    taxPercent: 8,
    assumptions: { ...DEFAULT_ASSUMPTIONS },
    controllers: [
      {
        id: 'controller-instance-1',
        controllerLibraryId: 'controller-1',
        label: 'Controller A',
        protocol: 'Art-Net',
        ipAddress: '192.168.1.50',
        startUniverse: 0,
      },
    ],
    psus: [],
    distros: [],
    runs: [testRun()],
    bomOverrides: {},
    customBomLines: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

export function receiverProduct(overrides: Partial<ReceiverProduct> = {}): ReceiverProduct {
  return {
    id: 'receiver-1',
    name: 'Test Receiver',
    outputs: 2,
    maxPixelsPerOutput: 1020,
    price: 150,
    supplierLink: 'https://example.com/receiver',
    verified: false,
    isCustom: false,
    ...overrides,
  };
}

export function testLibraries(overrides: Partial<Libraries> = {}): Libraries {
  return {
    leds: [ledProduct()],
    controllers: [controllerProduct()],
    powerSupplies: [psuProduct()],
    distros: [distroProduct()],
    receivers: [],
    accessories: [],
    ...overrides,
  };
}
