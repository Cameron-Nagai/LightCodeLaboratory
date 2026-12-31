import { z } from 'zod';
import { METRIC_WIRE_SPECS } from '../engine/constants';
import type { WireGauge } from './models';
import { lightingModuleSchema, maxLightingPorts } from './lighting';
import { diagramDetails, type DcGroundNodeId } from './models';

const voltageSchema = z.union([z.literal(5), z.literal(12), z.literal(24), z.literal(48)]);
const metricGauge = z.custom<Exclude<WireGauge, number>>(value => typeof value === 'string' && METRIC_WIRE_SPECS.some(s => s.awg === value));
const wireGauge = z.union([z.number().int(), metricGauge]);
const stripCopperOzSchema = z.union([z.literal(4), z.literal(3), z.literal(2), z.literal(1)]);
const protocolTypeSchema = z.enum(['Art-Net', 'sACN', 'DDP', 'E1.31', 'WLED']);
const artNetIndexingSchema = z.enum(['zero_based', 'one_based']);
const injectionModeSchema = z.enum(['auto_voltage_drop', 'common_rule', 'custom_interval', 'manual']);
const meanWellSeriesSchema = z.enum(['LRS', 'HLG', 'ELG', 'RSP', 'SE', 'Custom']);
const dcGroundTopologySchema = z.enum(['none', 'bridge_psu', 'bridge_distro', 'busbar_psu', 'busbar_distro']);
const dcGroundNodeIdSchema = z.string().regex(/^(?:psu|group|dedicated|distro|stepDown):.+$/)
  .transform((id): DcGroundNodeId => id as DcGroundNodeId);
const groundHandleSchema = z.string().regex(/^gnd(?:-in|:[1-9]\d*)?$/);
const ipRatingSchema = z.enum(['IP20', 'IP65', 'IP66', 'IP67']);
const autoSupplyBindingSchema = z.object({ groupId: z.string().min(1), voltage: voltageSchema });

export const calculationAssumptionsSchema = z.object({
  wireStandard: z.enum(['awg', 'metric']).optional(),
  channelsPerUniverse: z.union([z.literal(512), z.literal(510)]),
  artNetUniverseIndexing: artNetIndexingSchema,
  defaultStartUniverse: z.number().int().nonnegative(),
  psuMaxLoadFactor: z.number().positive(),
  psuEfficiency: z.number().positive(),
  breakerMaxLoadFactor: z.number().positive(),
  fuseMultiplier: z.number().positive(),
  wireSlackFactor: z.number().nonnegative(),
  voltageDropLimitPercent: z.number().positive(),
  voltageDropLimit5V: z.number().positive(),
  feedDropBudgetRatio: z.number().positive(),
  minFpsWarning: z.number().positive(),
  dataLineWarningLengthMeters: z.number().nonnegative().optional(),
  dataLineMaxLengthMeters: z.number().nonnegative().optional(),
  injectionMode: injectionModeSchema,
  autoInjectionEnabled: z.boolean().optional(),
  newStripInjectionMode: injectionModeSchema.optional(),
  commonInjectionPixels5V: z.number().positive(),
  commonInjectionPixels12V: z.number().positive(),
  commonInjectionPixels24V: z.number().positive(),
  customInjectionIntervalPixels: z.number().positive().optional(),
  customInjectionIntervalMeters: z.number().positive().optional(),
  autoPsuScope: z.enum(['global', 'perRun', 'series']).optional(),
  autoPsuSeries: z.union([meanWellSeriesSchema, z.literal('any')]).optional(),
  autoPsuEnabled: z.boolean().optional(),
  autoDistroEnabled: z.boolean().optional(),
  distroInputMaxVoltageDropPercent: z.number().positive().lt(100).optional(),
  autoStepDown: z.object({
    enabled: z.boolean(),
    inputVoltage: z.union([z.literal(12), z.literal(24), z.literal(48)]),
    outputVoltage: z.union([z.literal(5), z.literal(12), z.literal(24)]),
    maxVoltageDropPercent: z.number().positive().lt(100).optional(),
    inputMaxVoltageDropPercent: z.number().positive().lt(100).optional(),
    shareControllers: z.boolean(),
    ratedOutputWatts: z.number().finite().positive(),
    efficiencyPercent: z.number().positive().max(100),
  }).refine(settings => settings.outputVoltage < settings.inputVoltage).optional(),
  preferredDistroId: z.string().min(1).optional(),
  preferredPsuId: z.string().optional(),
  autoControllerEnabled: z.boolean().optional(),
  autoControllerScope: z.enum(['auto', 'global', 'perRun']).optional(),
  autoControllerPortMode: z.enum(['daisyChain', 'onePerOutput']).optional(),
  autoControllerExpandedMode: z.boolean().optional(),
  autoMainsEnabled: z.boolean().optional(),
  autoMainsVoltage: z.union([z.literal(120), z.literal(240)]).optional(),
  autoMainsBreakerAmps: z.union([z.literal(15), z.literal(20)]).optional(),
  preferredControllerId: z.string().optional(),
  preferredReceiverBySender: z.record(z.string().min(1)).optional(),
  preferredPsuSeries: z.union([meanWellSeriesSchema, z.literal('any')]).optional(),
  preferredPsuIpRating: z.union([ipRatingSchema, z.literal('any')]).optional(),
});

const libraryItemBase = {
  id: z.string().min(1),
  name: z.string().min(1),
  supplierLink: z.string(),
  notes: z.string().optional(),
  verified: z.boolean().default(false),
  isCustom: z.boolean(),
};

export const ledProductSchema = z.object({
  ...libraryItemBase,
  type: z.enum(['strip', 'pixel_string', 'bullet_node', 'fixture', 'matrix_panel']),
  chip: z.enum(['WS2811', 'WS2812B', 'SK6812', 'WS2815', 'APA102', 'TM1814', 'UCS2904', 'GS8208', 'APA102C', 'APA104', 'APA105', 'APA106', 'APA107', 'APA109', 'CS8812', 'HD107S', 'HD108', 'LC2823', 'LC8808B', 'LC8823', 'NS107S', 'NS108', 'NS108E', 'NS8808', 'PL9823', 'SK6809', 'SK6813', 'SK6818', 'SK6822', 'SK9822', 'SK9826', 'WS2813', 'WS2816', 'WS2851', 'custom']),
  voltage: voltageSchema,
  protocol: z.enum(['single_wire', 'spi']),
  dataRateKhz: z.number().positive(),
  colorOrder: z.enum(['RGB', 'GRB', 'BRG', 'BGR', 'RGBW', 'GRBW', 'WRGB', 'BGRW']),
  channelsPerPixel: z.union([z.literal(3), z.literal(4)]),
  unitMode: z.enum(['per_meter', 'per_unit']),
  pixelsPerUnit: z.number().positive(),
  ledsPerPixel: z.number().positive().default(1),
  cutLengthMeters: z.number().positive(),
  reelLengthMeters: z.number().nonnegative(),
  maxWattsPerUnit: z.number().nonnegative(),
  maxWattsPerPixel: z.number().finite().nonnegative().optional(),
  wattagePresetId: z.string().optional(),
  stripCopperOz: stripCopperOzSchema.or(z.literal('custom')).optional(),
  stripResistanceOhmsPerMeter: z.number().nonnegative(),
  maxRunLengthBeforeInjectionMeters: z.number().positive(),
  pricePerReelOrUnit: z.number().nonnegative(),
});

export const controllerProductSchema = z.object({
  ...libraryItemBase,
  manufacturer: z.string().optional(),
  ports: z.number().int().positive(),
  maxPixelsPerPort: z.number().int().positive(),
  maxRgbwPixelsPerPort: z.number().int().positive().optional(),
  maxPixelsTotal: z.number().int().positive(),
  protocolsSupported: z.array(protocolTypeSchema),
  outputVoltages: z.array(voltageSchema),
  price: z.number().nonnegative(),
  longRange: z.object({
    maxReceivers: z.number().int().positive(),
    receiverProductIds: z.array(z.string()),
    expandedReceiverProductIds: z.array(z.string()).optional(),
    differentialPairsPerPort: z.union([z.literal(2), z.literal(4)]).optional(),
    chainSlotsPerPort: z.number().int().positive().optional(),
    chainPorts: z.number().int().positive().optional(),
    localOutputs: z.number().int().nonnegative().optional(),
  }).optional(),
  supportsExpandedMode: z.boolean().optional(),
  pixelPower: z.object({
    outputs: z.number().int().nonnegative(),
    maxAmpsPerOutput: z.number().positive().optional(),
    maxAmps: z.number().positive().optional(),
    bank: z.object({ outputs: z.number().int().positive(), maxAmps: z.number().positive() }).optional(),
    builtInSupply: z.array(z.object({
      voltage: voltageSchema,
      maxWattsPerOutput: z.number().positive(),
      maxWatts: z.number().positive(),
    })).optional(),
  }).optional(),
  acInput: z.object({
    estimatedWatts: z.number().positive().optional(),
    maxVa: z.number().positive().optional(),
  }).transform(({ estimatedWatts, maxVa }) => estimatedWatts || maxVa ? { estimatedWatts: estimatedWatts ?? maxVa } : {}).optional(),
  clocklessOnly: z.boolean().optional(),
}).transform(controller => {
  if (!controller.isCustom && controller.acInput?.estimatedWatts === 50 && controller.notes?.includes('transmitter logic (about 50VA)')) {
    return { ...controller, notes: controller.notes.replace('transmitter logic (about 50VA)', 'transmitter logic (50 W planning estimate)') };
  }
  return controller;
});

export const receiverProductSchema = z.object({
  ...libraryItemBase,
  outputs: z.number().int().positive(),
  pixelGroundPorts: z.number().int().nonnegative().optional(),
  maxPixelsPerOutput: z.number().int().positive(),
  maxRgbwPixelsPerOutput: z.number().int().positive().optional(),
  chainSlots: z.number().int().positive().optional(),
  price: z.number().nonnegative(),
});

export const powerSupplyProductSchema = z.object({
  ...libraryItemBase,
  manufacturer: z.string(),
  series: meanWellSeriesSchema,
  modelNumber: z.string(),
  voltage: voltageSchema,
  wattage: z.number().positive(),
  efficiency: z.number().positive(),
  ipRating: ipRatingSchema,
  price: z.number().nonnegative(),
});

export const distroProductSchema = z.object({
  ...libraryItemBase,
  supportedVoltages: z.array(voltageSchema).min(1),
  continuousAmps: z.number().positive(),
  inputCount: z.number().int().positive(),
  inputMaxAmps: z.number().positive(),
  outputCount: z.number().int().positive(),
  outputMaxAmps: z.number().positive(),
  price: z.number().nonnegative(),
});

export const accessoryProductSchema = z.object({
  ...libraryItemBase,
  category: z.enum(['wire', 'connector', 'fuse', 'fuse_holder', 'enclosure', 'mounting_clip', 'other']),
  spec: z.string(),
  awg: wireGauge.optional(),
  unit: z.enum(['ft', 'm', 'each']),
  price: z.number().nonnegative(),
  quantityRule: z.enum(['per_run', 'per_injection', 'per_controller', 'per_psu', 'per_meter', 'per_wire_length', 'manual']),
  quantityMultiplier: z.number().nonnegative(),
});

const distroGroundsSchema = z.record(z.string().regex(/^[1-9]\d*$/), z.object({
  distroId: z.string().min(1), output: z.number().int().positive().optional(),
}));

export const projectReceiverSchema = z.object({
  id: z.string().min(1),
  label: z.string(),
  receiverProductId: z.string().min(1),
  senderPort: z.number().int().positive().optional(),
  powerStepDownId: z.string().optional(),
  powerPsuInstanceId: z.string().optional(),
  powerDistroInstanceId: z.string().optional(),
  psuOutput: z.number().int().positive().max(10000).optional(),
  distroOutput: z.number().int().positive().optional(),
  distroGrounds: distroGroundsSchema.optional(),
});

export const projectControllerSchema = z.object({
  ethernetEnabled: z.boolean().optional(),
  ethernetInput: z.object({ source: z.string().min(1), output: z.number().int().min(1).max(maxLightingPorts) }).optional(),
  id: z.string().min(1),
  controllerLibraryId: z.string().min(1),
  label: z.string(),
  protocol: protocolTypeSchema,
  ipAddress: z.string(),
  startUniverse: z.number().int().nonnegative(),
  multicast: z.boolean().optional(),
  sacnPriority: z.number().min(0).max(200).optional(),
  artNetIndexingOverride: artNetIndexingSchema.optional(),
  powerPsuInstanceId: z.string().optional(),
  powerDistroInstanceId: z.string().optional(),
  powerDisconnected: z.boolean().optional(),
  autoSupply: autoSupplyBindingSchema.optional(),
  distroOutput: z.number().int().positive().optional(),
  psuOutput: z.number().int().positive().max(10000).optional(),
  signalGround: z.string().min(1).nullable().optional(),
  distroGrounds: distroGroundsSchema.optional(),
  internalSupplyVoltage: voltageSchema.optional(),
  expandedMode: z.boolean().optional(),
  f16v4BoardMode: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5), z.literal(6), z.literal(7), z.literal(8), z.literal(9)]).optional(),
  receivers: z.array(projectReceiverSchema).optional(),
});

export const projectPsuSchema = z.object({
  id: z.string().min(1),
  psuProductId: z.string().min(1),
  label: z.string(),
  notes: z.string().optional(),
  outputCount: z.number().int().positive().max(10000).optional(),
});

export const projectStepDownSchema = z.object({
  id: z.string().min(1),
  label: z.string(),
  inputVoltage: z.union([z.literal(12), z.literal(24), z.literal(48)]).optional(),
  outputVoltage: z.union([z.literal(5), z.literal(12), z.literal(24)]).optional(),
  ratedOutputWatts: z.number().finite().positive(),
  efficiencyPercent: z.number().finite().min(1).max(100),
  psuInstanceId: z.string().min(1).optional(),
  psuOutput: z.number().int().positive().max(10000).optional(),
});

export const projectDistroSchema = z.object({
  busBar: z.object({
    terminals: z.number().int().min(2).max(129),
    maxVoltage: z.number().finite().positive(),
    continuousAmps: z.number().finite().positive(),
    terminalAmps: z.number().finite().positive(),
    ratedWatts: z.number().finite().positive().optional(),
    returnPsuId: z.string().min(1).optional(),
    returnSource: z.string().regex(/^(?:group|dedicated|distro):.+$/).optional(),
    returns: z.record(z.string().regex(/^[1-9]\d*$/), z.string().min(1)).optional(),
  }).optional(),
  id: z.string().min(1),
  distroLibraryId: z.string().min(1),
  label: z.string(),
  psuInstanceId: z.string().optional(),
  psuOutput: z.number().int().positive().max(10000).optional(),
  psuProductId: z.string().optional(),
  autoSupply: autoSupplyBindingSchema.optional(),
  controllerInstanceId: z.string().optional(),
  notes: z.string().optional(),
});

export const runSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  name: z.string(),
  group: z.string().optional(),
  ledProductId: z.string().min(1),
  ledTypeOverride: z.enum(['strip', 'pixel_string', 'bullet_node', 'fixture', 'matrix_panel']).optional(),
  voltageOverride: voltageSchema.optional(),
  pixelsPerMeterOverride: z.number().positive().optional(),
  ledsPerPixelOverride: z.number().positive().optional(),
  stripCopperOzOverride: stripCopperOzSchema.or(z.object({ loopOhmsPerMeter: z.number().finite().nonnegative() })).optional(),
  inputMode: z.enum(['length', 'pixels']),
  lengthMeters: z.number().nonnegative(),
  pixelCount: z.number().int().nonnegative(),
  brightnessCapPercent: z.number().min(0),
  wattageMode: z.enum(['product_default', 'preset', 'custom', 'custom_led', 'custom_meter', 'custom_amps']),
  customAmpsPerPixel: z.number().finite().positive().optional(),
  customWattsPerMeter: z.number().finite().positive().optional(),
  customWattsPerLed: z.number().positive().optional(),
  wattagePresetId: z.string().optional(),
  customWattsPerPixel: z.number().positive().optional(),
  feedPosition: z.enum(['start', 'end', 'center', 'both']),
  feedWireLengthMeters: z.number().nonnegative(),
  dataWireLengthMeters: z.number().nonnegative().optional(),
  injectionLengthsMeters: z.record(z.number().finite().nonnegative()).optional(),
  injectionGaugesAwg: z.record(wireGauge).optional(),
  feedWireGaugeAwg: wireGauge.optional(),
  manualInjectionPositionsMeters: z.array(z.number().finite().positive()).optional(),
  injectionOutputs: z.record(z.object({
    source: z.string().regex(/^(?:psu|distro|group):.+$/),
    output: z.number().int().positive().max(10000),
  })).optional(),
  injectionModeOverride: injectionModeSchema.optional(),
  customInjectionIntervalPixels: z.number().positive().optional(),
  customInjectionIntervalMeters: z.number().positive().optional(),
  controllerInstanceId: z.string().optional(),
  controllerPort: z.number().int().positive().optional(),
  dataDirect: z.boolean().optional(),
  dataDisconnected: z.boolean().optional(),
  powerDisconnected: z.boolean().optional(),
  powerInputAtInjection: z.boolean().optional(),
  powerFromRunId: z.string().optional(),
  powerReceiverId: z.string().optional(),
  receiverPowerOutput: z.number().int().positive().optional(),
  powerControllerId: z.string().optional(),
  controllerPowerOutput: z.number().int().positive().optional(),
  pixelSignalGround: z.union([
    z.object({ controllerId: z.string().min(1), receiverId: z.never().optional(), port: z.number().int().positive() }),
    z.object({ receiverId: z.string().min(1), controllerId: z.never().optional(), port: z.number().int().positive() }),
  ]).optional(),
  powerStepDownId: z.string().min(1).optional(),
  dataFromRunId: z.string().optional(),
  distroOutput: z.number().int().positive().optional(),
  psuOutput: z.number().int().positive().max(10000).optional(),
  omittedInjectionPixels: z.array(z.number().int().nonnegative()).optional(),
  psuGroupId: z.string().optional(),
  preferredPsuId: z.string().optional(),
  preferredControllerId: z.string().optional(),
  psuInstanceId: z.string().optional(),
  distroInstanceId: z.string().optional(),
  notes: z.string().optional(),
});

export const bomLineOverrideSchema = z.object({
  quantity: z.number().nonnegative().optional(),
  unitPrice: z.number().nonnegative().optional(),
  quantityFeet: z.number().nonnegative().optional(),
  pricePerFoot: z.number().nonnegative().optional(),
  notes: z.string().optional(),
  supplierLink: z.string().optional(),
  hidden: z.boolean().optional(),
});

export const customBomLineSchema = z.object({
  id: z.string().min(1),
  item: z.string(),
  spec: z.string(),
  quantity: z.number().nonnegative(),
  unitPrice: z.number().nonnegative(),
  supplierLink: z.string().optional(),
  notes: z.string().optional(),
});

export const acMainSchema = z.object({
  id: z.string().min(1),
  autoGenerated: z.boolean().optional(),
  name: z.string(),
  voltage: z.union([z.literal(120), z.literal(240)]),
  breakerRatingAmps: z.union([z.literal(15), z.literal(20)]),
});

export const acMainsSchema = z.array(acMainSchema).min(1).refine((mains) => new Set(mains.map((main) => main.id)).size === mains.length, {
  message: 'AC mains ids must be unique',
});

export const projectSchema = z.object({
  isExample: z.boolean().optional(),
  lightingModules: z.array(lightingModuleSchema).optional(),
  diagramRouting: z.enum(['classic', 'orthogonal', 'rounded']).optional(),
  diagramLayout: z.enum(['classic', 'circuit', 'controller']).optional(),
  diagramPositions: z.record(z.object({ x: z.number().finite(), y: z.number().finite() })).optional(),
  diagramLabels: z.record(z.string()).optional(),
  cableGauges: z.record(z.union([z.number().int().positive(), metricGauge])).optional(),
  cableLengthsMeters: z.record(z.number().finite().nonnegative()).optional(),
  hiddenDiagramDetails: z.array(z.enum(diagramDetails)).optional(),
  autoConnectDroppedRuns: z.boolean().optional(),
  optimizeAutoPower: z.boolean().optional(),
  autoAssignDistroEnabled: z.boolean().optional(),
  autoAssignDistroId: z.string().min(1).optional(),
  autoSupplyPins: z.record(z.string(), z.record(z.string(), z.number().int().positive().max(10000))).optional(),
  autoOutputPins: z.record(z.string(), z.record(z.string(), z.number().int().positive().max(10000))).optional(),
  autoFeedSources: z.record(z.string(), z.string()).optional(),
  powerOverride: z.object({
    groups: z.array(z.object({
      groupId: z.string(), productId: z.string().optional(), voltage: voltageSchema.optional(),
      module: z.object({ groupId: z.string(), index: z.number().int().positive(), total: z.number().int().positive() }).optional(),
      runIds: z.array(z.string()), fedDistroIds: z.array(z.string()), poweredControllerIds: z.array(z.string()),
    })),
    boards: z.array(z.object({ distro: projectDistroSchema, runIds: z.array(z.string()), fromDistroId: z.string().optional() })),
    controllerFeeds: z.array(z.object({ controllerId: z.string(), distroId: z.string() })),
    mains: z.record(z.string(), z.string()),
  }).optional(),
  autoSupplyModels: z.record(z.string(), z.string()).optional(),
  autoPsuOverrides: z.record(z.string(), z.string()).optional(),
  disconnectedMains: z.array(z.string()).optional(),
  acMains: acMainsSchema.optional(),
  mainsAssignments: z.record(z.string(), z.string()).optional(),
  dcReturns: z.record(z.string().min(1).nullable()).optional(),
  id: z.string().min(1),
  schemaVersion: z.number().int().positive(),
  userId: z.string().optional(),
  orgId: z.string().optional(),
  name: z.string(),
  client: z.string(),
  siteNotes: z.string(),
  preparedBy: z.string().optional(),
  proposalScope: z.string().optional(),
  includeCustomerSignature: z.boolean().optional(),
  crewInstructions: z.string().optional(),
  mainsVoltage: z.union([z.literal(120), z.literal(240)]),
  breakerRatingAmps: z.union([z.literal(15), z.literal(20)]),
  currency: z.enum(['USD', 'CAD', 'EUR', 'GBP']),
  markupPercent: z.number().nonnegative(),
  laborHours: z.number().nonnegative(),
  laborRate: z.number().nonnegative(),
  laborCostRate: z.number().finite().nonnegative().optional(),
  taxPercent: z.number().nonnegative(),
  depositPercent: z.number().nonnegative().optional(),
  assumptions: calculationAssumptionsSchema,
  dcGroundTopology: dcGroundTopologySchema.optional(),
  dcGroundBonds: z.array(z.tuple([dcGroundNodeIdSchema, dcGroundNodeIdSchema])).optional(),
  groundLinks: z.array(z.object({
    source: z.string().min(1), sourceHandle: groundHandleSchema,
    target: z.string().min(1), targetHandle: groundHandleSchema,
  })).optional(),
  bomIncludedCategories: z.array(accessoryProductSchema.shape.category).optional(),
  ledPricingMode: z.enum(['reel', 'foot']).optional(),
  controllers: z.array(projectControllerSchema),
  psus: z.array(projectPsuSchema).default([]),
  distros: z.array(projectDistroSchema).default([]),
  stepDowns: z.array(projectStepDownSchema).optional(),
  runs: z.array(runSchema),
  lastConfiguredRunId: z.string().optional(),
  bomLineOrder: z.array(z.string()).optional(),
  bomOverrides: z.record(z.string(), bomLineOverrideSchema),
  customBomLines: z.array(customBomLineSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const librariesSchema = z.object({
  leds: z.array(ledProductSchema),
  controllers: z.array(controllerProductSchema),
  powerSupplies: z.array(powerSupplyProductSchema),
  distros: z.array(distroProductSchema).default([]),
  receivers: z.array(receiverProductSchema).default([]),
  accessories: z.array(accessoryProductSchema),
});

export const backupLibrariesSchema = librariesSchema.extend({
  distros: z.array(distroProductSchema),
  receivers: z.array(receiverProductSchema),
});

export const projectBackupSchema = projectSchema.extend({
  schemaVersion: z.literal(1),
  backup: z.object({
    version: z.literal(1),
    unitSystem: z.enum(['imperial', 'metric']),
    libraries: backupLibrariesSchema,
  }).optional(),
});
