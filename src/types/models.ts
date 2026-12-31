import type { LightingModule } from './lighting';

export type Voltage = 5 | 12 | 24 | 48;
export type CurrencyCode = 'USD' | 'CAD' | 'EUR' | 'GBP';
export type UnitSystem = 'imperial' | 'metric';
export type WireStandard = 'awg' | 'metric';
// Keep existing numeric gauges unambiguously AWG, even when a project changes standard.
export type WireGauge = number | `mm2:${number}`;
export type ProtocolType = 'Art-Net' | 'sACN' | 'DDP' | 'E1.31' | 'WLED';
export type LedType = 'strip' | 'pixel_string' | 'bullet_node' | 'fixture' | 'matrix_panel';
export type StripCopperOz = 4 | 3 | 2 | 1;
export type ChipType =
  | 'WS2811'
  | 'WS2812B'
  | 'SK6812'
  | 'WS2815'
  | 'APA102'
  | 'TM1814'
  | 'UCS2904'
  | 'GS8208'
  | 'APA102C'
  | 'APA104'
  | 'APA105'
  | 'APA106'
  | 'APA107'
  | 'APA109'
  | 'CS8812'
  | 'HD107S'
  | 'HD108'
  | 'LC2823'
  | 'LC8808B'
  | 'LC8823'
  | 'NS107S'
  | 'NS108'
  | 'NS108E'
  | 'NS8808'
  | 'PL9823'
  | 'SK6809'
  | 'SK6813'
  | 'SK6818'
  | 'SK6822'
  | 'SK9822'
  | 'SK9826'
  | 'WS2813'
  | 'WS2816'
  | 'WS2851'
  | 'custom';
export type ColorOrder = 'RGB' | 'GRB' | 'BRG' | 'BGR' | 'RGBW' | 'GRBW' | 'WRGB' | 'BGRW';
export type FeedPosition = 'start' | 'end' | 'center' | 'both';
export type ArtNetIndexing = 'zero_based' | 'one_based';
export type AutoControllerPortMode = 'daisyChain' | 'onePerOutput';
export type WattageMode = 'product_default' | 'preset' | 'custom' | 'custom_led' | 'custom_meter' | 'custom_amps';
export type InjectionMode = 'auto_voltage_drop' | 'common_rule' | 'custom_interval' | 'manual';
export type MeanWellSeries = 'LRS' | 'HLG' | 'ELG' | 'RSP' | 'SE' | 'Custom';
export type DcGroundTopology = 'none' | 'bridge_psu' | 'bridge_distro' | 'busbar_psu' | 'busbar_distro';
export type BomOptionalCategory = AccessoryProduct['category'];

export interface CalculationAssumptions {
  wireStandard?: WireStandard;
  channelsPerUniverse: 512 | 510;
  artNetUniverseIndexing: ArtNetIndexing;
  defaultStartUniverse: number;
  psuMaxLoadFactor: number;
  psuEfficiency: number;
  breakerMaxLoadFactor: number;
  fuseMultiplier: number;
  wireSlackFactor: number;
  voltageDropLimitPercent: number;
  voltageDropLimit5V: number;
  feedDropBudgetRatio: number;
  minFpsWarning: number;
  dataLineWarningLengthMeters?: number;
  dataLineMaxLengthMeters?: number;
  injectionMode: InjectionMode;
  /** Only applies at creation. An unset mode leaves the strip linked to the project default. */
  autoInjectionEnabled?: boolean;
  newStripInjectionMode?: InjectionMode;
  commonInjectionPixels5V: number;
  commonInjectionPixels12V: number;
  commonInjectionPixels24V: number;
  customInjectionIntervalPixels?: number;
  customInjectionIntervalMeters?: number;
  /** Automatic PSU grouping scope: one preferred model project-wide vs per-run preferences. Undefined infers per-run when legacy preferences exist. */
  autoPsuScope?: 'global' | 'perRun' | 'series';
  autoPsuSeries?: MeanWellSeries | 'any';
  autoPsuEnabled?: boolean;
  /** Plan distribution boards for automatically powered LED runs; undefined leaves legacy projects unchanged. */
  autoDistroEnabled?: boolean;
  /** PSU-to-distro feed only. Unset uses the general limit for the supply voltage. */
  distroInputMaxVoltageDropPercent?: number;
  autoStepDown?: {
    enabled: boolean;
    inputVoltage: 12 | 24 | 48;
    outputVoltage: 5 | 12 | 24;
    maxVoltageDropPercent?: number;
    inputMaxVoltageDropPercent?: number;
    shareControllers: boolean;
    ratedOutputWatts: number;
    efficiencyPercent: number;
  };
  preferredDistroId?: string;
  /** Project-wide preferred PSU product id used in global scope. */
  preferredPsuId?: string;
  /** Automatic controller port assignment master switch. Undefined = on (legacy projects unchanged). */
  autoControllerEnabled?: boolean;
  /** Automatic controller assignment scope: unconstrained auto vs project-wide vs per-run preferred model. Undefined = auto. */
  autoControllerScope?: 'auto' | 'global' | 'perRun';
  /** How automatically chosen data ports are allocated. Undefined = daisy chain when possible. */
  autoControllerPortMode?: AutoControllerPortMode;
  /** Create auto-populated controller instances in expanded mode when the model supports it. */
  autoControllerExpandedMode?: boolean;
  /** Automatically add AC mains circuits when supplies exceed the continuous capacity of configured circuits. Undefined = off (legacy projects unchanged). */
  autoMainsEnabled?: boolean;
  /** Preferred voltage for automatically added AC mains circuits; undefined follows the project mains voltage. */
  autoMainsVoltage?: 120 | 240;
  /** Preferred breaker rating for automatically added AC mains circuits; undefined follows the project breaker rating. */
  autoMainsBreakerAmps?: 15 | 20;
  /** Project-wide preferred controller library product id used in global scope. */
  preferredControllerId?: string;
  /** Receiver model for automatic additions to each preferred long-range sender model. */
  preferredReceiverBySender?: Record<string, string>;
  preferredPsuSeries?: MeanWellSeries | 'any';
  preferredPsuIpRating?: 'IP20' | 'IP65' | 'IP66' | 'IP67' | 'any';
}

export interface LedProduct {
  id: string;
  name: string;
  type: LedType;
  chip: ChipType;
  voltage: Voltage;
  protocol: 'single_wire' | 'spi';
  dataRateKhz: number;
  colorOrder: ColorOrder;
  channelsPerPixel: 3 | 4;
  unitMode: 'per_meter' | 'per_unit';
  pixelsPerUnit: number;
  ledsPerPixel?: number;
  cutLengthMeters: number;
  reelLengthMeters: number;
  maxWattsPerUnit: number;
  maxWattsPerPixel?: number;
  wattagePresetId?: string;
  /** Copper presets determine loop resistance. Custom and legacy products keep their numeric rating. */
  stripCopperOz?: StripCopperOz | 'custom';
  stripResistanceOhmsPerMeter: number;
  maxRunLengthBeforeInjectionMeters: number;
  pricePerReelOrUnit: number;
  supplierLink: string;
  notes?: string;
  verified: boolean;
  isCustom: boolean;
}

export interface ControllerLongRangeSpec {
  /** Number of transmitter outputs (RJ45 runs) available to drive receivers. For chain-capable senders this is the total board capacity across all chains (chainPorts × chainSlotsPerPort). */
  maxReceivers: number;
  /** Receiver library product ids compatible with this transmitter. */
  receiverProductIds: string[];
  /** Receiver library product ids compatible while expanded mode is active; defaults to receiverProductIds when omitted. */
  expandedReceiverProductIds?: string[];
  /** Differential pairs wired per RJ45 output: 4 uses all 8 pins, 2 uses 4 of 8. Determines the per-RJ45 output stride. */
  differentialPairsPerPort?: 2 | 4;
  /**
   * Chain-capable sender (Falcon-style differential): receiver boards daisy-chain on each
   * RJ45 port and share that port's pixel budget. The number is the maximum chain slots per
   * port (v4/v5 generation: 6); each board consumes its product's chainSlots. Undefined or 1
   * means one receiver per port (PixLite-style point-to-point).
   */
  chainSlotsPerPort?: number;
  /** Number of chain-capable RJ45 ports. Defaults to maxReceivers (one receiver per port). */
  chainPorts?: number;
  /** Direct fused local pixel outputs preceding the receiver-chain logical address space on hybrid controllers (F16v5: 16 local ports + 4 chain ports; F48v5: 4 embedded-receiver ports + 12 chains). */
  localOutputs?: number;
}

export interface ControllerPixelPowerSpec {
  outputs: number;
  maxAmpsPerOutput?: number;
  maxAmps?: number;
  bank?: { outputs: number; maxAmps: number };
  builtInSupply?: { voltage: Voltage; maxWattsPerOutput: number; maxWatts: number }[];
}

export interface ControllerProduct {
  id: string;
  name: string;
  /** Brand/manufacturer used for grouping in pickers; optional for backward compatibility with older backups. */
  manufacturer?: string;
  ports: number;
  maxPixelsPerPort: number;
  /** Normal-mode four-channel limit, when different from the RGB rating. */
  maxRgbwPixelsPerPort?: number;
  maxPixelsTotal: number;
  protocolsSupported: ProtocolType[];
  outputVoltages: Voltage[];
  price: number;
  supplierLink: string;
  notes?: string;
  /** Present when the controller is a long-range transmitter requiring receivers near the fixtures. */
  longRange?: ControllerLongRangeSpec;
  /** True when the hardware supports an expanded mode that doubles data outputs at half the max pixels per output; physical power outputs do not increase. */
  supportsExpandedMode?: boolean;
  /** Physical powered pixel-output capabilities, independent of expanded data-output count. */
  pixelPower?: ControllerPixelPowerSpec;
  /** AC mains input (supported project 120/240 V); not a DC load. */
  acInput?: { estimatedWatts?: number };
  /** Hardware outputs clockless/3-wire data only; clocked SPI pixels are not supported. */
  clocklessOnly?: boolean;
  verified: boolean;
  isCustom: boolean;
}

export interface ReceiverProduct {
  id: string;
  name: string;
  outputs: number;
  /** Numbered grounds on the local pixel plugs, not the board's DC input or expanded data lines. */
  pixelGroundPorts?: number;
  maxPixelsPerOutput: number;
  /** Receiver ceiling; the transmitter's active mode can impose a lower limit. */
  maxRgbwPixelsPerOutput?: number;
  price: number;
  supplierLink: string;
  notes?: string;
  /** Chain slots consumed when daisy-chained on a Falcon-style differential port (SRx1=1, SRx2=2, SRx4=4). Default 1 — point-to-point receivers always occupy a whole port. */
  chainSlots?: number;
  verified: boolean;
  isCustom: boolean;
}

export interface PowerSupplyProduct {
  id: string;
  name: string;
  manufacturer: string;
  series: MeanWellSeries;
  modelNumber: string;
  voltage: Voltage;
  wattage: number;
  efficiency: number;
  ipRating: 'IP20' | 'IP65' | 'IP66' | 'IP67';
  price: number;
  supplierLink: string;
  notes?: string;
  verified: boolean;
  isCustom: boolean;
}

export interface DistroProduct {
  id: string;
  name: string;
  supportedVoltages: Voltage[];
  /** Continuous whole-board current rating. */
  continuousAmps: number;
  /** Number of input terminals intended to be fed in parallel from one power supply. */
  inputCount: number;
  /** Maximum current allowed through each input terminal. */
  inputMaxAmps: number;
  outputCount: number;
  /** Maximum current allowed through each output terminal. */
  outputMaxAmps: number;
  price: number;
  supplierLink: string;
  notes?: string;
  verified: boolean;
  isCustom: boolean;
}

export interface AccessoryProduct {
  id: string;
  name: string;
  category: 'wire' | 'connector' | 'fuse' | 'fuse_holder' | 'enclosure' | 'mounting_clip' | 'other';
  spec: string;
  awg?: WireGauge;
  unit: 'ft' | 'm' | 'each';
  price: number;
  quantityRule: 'per_run' | 'per_injection' | 'per_controller' | 'per_psu' | 'per_meter' | 'per_wire_length' | 'manual';
  quantityMultiplier: number;
  supplierLink: string;
  notes?: string;
  verified: boolean;
  isCustom: boolean;
}

export interface AutoSupplyBinding {
  groupId: string;
  voltage: Voltage;
}

/** Physical pixel GND port to a distro's common negative or a numbered output negative. */
type DistroGrounds = Record<string, { distroId: string; output?: number }>;

export interface ProjectReceiver {
  id: string;
  label: string;
  receiverProductId: string;
  /** 1-based RJ45 output on the owning sender; undefined means the board is not connected. */
  senderPort?: number;
  /** Optional explicit local DC input for the receiver board (data never arrives powered over RJ45). */
  powerStepDownId?: string;
  powerPsuInstanceId?: string;
  powerDistroInstanceId?: string;
  /** 1-based pin on the feeding PSU instance / fused output on the feeding distro. */
  psuOutput?: number;
  distroOutput?: number;
  distroGrounds?: DistroGrounds;
}

/** Falcon F16v4 firmware Board Configuration values (manual Table 4-1). */
export type FalconF16v4BoardMode = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

export interface ProjectController {
  /** Optional Ethernet interface, separate from differential receiver jacks. */
  ethernetEnabled?: boolean;
  ethernetInput?: { source: string; output: number };
  id: string;
  controllerLibraryId: string;
  label: string;
  protocol: ProtocolType;
  ipAddress: string;
  startUniverse: number;
  multicast?: boolean;
  sacnPriority?: number;
  artNetIndexingOverride?: ArtNetIndexing;
  powerPsuInstanceId?: string;
  powerDistroInstanceId?: string;
  powerDisconnected?: boolean;
  /** Factory-selected built-in 5V/12V supply version on plug-and-play controllers; not an adjustable regulator. */
  internalSupplyVoltage?: Voltage;
  autoSupply?: AutoSupplyBinding;
  distroOutput?: number;
  psuOutput?: number;
  /** Independent signal ground: undefined disabled, null terminal enabled but unbonded, else bonded to the given editor node id. */
  signalGround?: string | null;
  distroGrounds?: DistroGrounds;
  /** Doubles data outputs at half the per-port pixel capacity; only effective on models with supportsExpandedMode. */
  expandedMode?: boolean;
  /** Installed F16v4 expansion boards and enabled receiver ports, not a PixLite data mode. */
  f16v4BoardMode?: FalconF16v4BoardMode;
  /** Receiver boards owned by this long-range sender; undefined on legacy projects that have not been initialized. */
  receivers?: ProjectReceiver[];
}

export interface ProjectPsu {
  id: string;
  psuProductId: string;
  label: string;
  notes?: string;
  outputCount?: number;
}

export interface ProjectStepDown {
  id: string;
  label: string;
  inputVoltage?: 12 | 24 | 48;
  outputVoltage?: 5 | 12 | 24;
  ratedOutputWatts: number;
  efficiencyPercent: number;
  psuInstanceId?: string;
  psuOutput?: number;
}

export interface ProjectDistro {
  busBar?: {
    terminals: number;
    maxVoltage: number;
    continuousAmps: number;
    terminalAmps: number;
    ratedWatts?: number;
    returnPsuId?: string;
    /** Diagram node ID when the upstream negative is not a project PSU. */
    returnSource?: string;
    /** Negative terminal number to a load input key or a local pixel GND reference. */
    returns?: Record<string, string>;
  };
  id: string;
  distroLibraryId: string;
  label: string;
  /** Project PSU instance feeding this distribution board; takes precedence over psuProductId. Dig-style boards accept exactly one PSU. */
  psuInstanceId?: string;
  psuOutput?: number;
  /** Library power supply feeding this distribution board directly, without a project PSU instance. */
  psuProductId?: string;
  /** Explicit automatic supply-group binding; used only when no direct PSU/product is assigned. */
  autoSupply?: AutoSupplyBinding;
  /** Optional controller physically associated with this distro/stack. */
  controllerInstanceId?: string;
  notes?: string;
}

export interface Run {
  id: string;
  projectId: string;
  name: string;
  group?: string;
  ledProductId: string;
  ledTypeOverride?: LedType;
  voltageOverride?: Voltage;
  pixelsPerMeterOverride?: number;
  ledsPerPixelOverride?: number;
  stripCopperOzOverride?: StripCopperOz | { loopOhmsPerMeter: number };
  inputMode: 'length' | 'pixels';
  lengthMeters: number;
  pixelCount: number;
  brightnessCapPercent: number;
  wattageMode: WattageMode;
  wattagePresetId?: string;
  customWattsPerPixel?: number;
  customWattsPerLed?: number;
  customWattsPerMeter?: number;
  customAmpsPerPixel?: number;
  feedPosition: FeedPosition;
  feedWireLengthMeters: number;
  dataWireLengthMeters?: number;
  injectionLengthsMeters?: Record<string, number>;
  /** Keyed by injection point. Absent on legacy runs whose manual gauge applies to all leads. */
  injectionGaugesAwg?: Record<string, WireGauge>;
  feedWireGaugeAwg?: WireGauge;
  /** User-placed power taps, measured from the physical start of the strip. */
  manualInjectionPositionsMeters?: number[];
  /** Persisted source/pin wiring for injection taps, keyed by stringified injection point key. */
  injectionOutputs?: Record<string, { source: string; output: number }>;
  injectionModeOverride?: InjectionMode;
  customInjectionIntervalPixels?: number;
  customInjectionIntervalMeters?: number;
  controllerInstanceId?: string;
  controllerPort?: number;
  /** Drawn cable straight from a controller/receiver pin, not an implicit daisy-chain extension. */
  dataDirect?: boolean;
  dataDisconnected?: boolean;
  powerDisconnected?: boolean;
  /** Primary DC feed physically enters through the end injection point instead of the top input. */
  powerInputAtInjection?: boolean;
  powerFromRunId?: string;
  /** Explicit power feed from a receiver board's physical power output (P1…). */
  powerReceiverId?: string;
  receiverPowerOutput?: number;
  /** Explicit power feed from a controller board's physical fused output (PWR n). */
  powerControllerId?: string;
  /** Explicit feed from a manual or automatically planned step-down converter. */
  powerStepDownId?: string;
  controllerPowerOutput?: number;
  /** Local signal reference, independent of pixel power and the receiver's sender assignment. */
  pixelSignalGround?: { controllerId: string; receiverId?: never; port: number }
    | { receiverId: string; controllerId?: never; port: number };
  dataFromRunId?: string;
  distroOutput?: number;
  psuOutput?: number;
  omittedInjectionPixels?: number[];
  psuGroupId?: string;
  preferredPsuId?: string;
  /** Per-run preferred controller library product id used in per-run auto-controller scope. Model preference only — not a wiring assignment. */
  preferredControllerId?: string;
  /** Project PSU instance feeding this run directly. Mutually exclusive with distroInstanceId. */
  psuInstanceId?: string;
  /** Power distribution board instance feeding this run's primary and injection power. */
  distroInstanceId?: string;
  notes?: string;
}

export interface BomLineOverride {
  quantity?: number;
  unitPrice?: number;
  quantityFeet?: number;
  pricePerFoot?: number;
  notes?: string;
  supplierLink?: string;
  hidden?: boolean;
}

export interface CustomBomLine {
  id: string;
  item: string;
  spec: string;
  quantity: number;
  unitPrice: number;
  supplierLink?: string;
  notes?: string;
}

export const diagramDetails = [
  'length', 'gauge', 'ports', 'model', 'protocol', 'capacity', 'pixelType', 'pixels',
  'stripLength', 'voltage', 'watts', 'amps', 'fuse', 'load',
] as const;
export type DiagramDetail = typeof diagramDetails[number];

export interface AcMain {
  id: string;
  autoGenerated?: boolean;
  name: string;
  voltage: 120 | 240;
  breakerRatingAmps: 15 | 20;
}

/** Persisted DC-negative terminals; ids match the diagram hardware ids. */
export type DcGroundNodeId = `${'psu' | 'group' | 'dedicated' | 'distro' | 'stepDown'}:${string}`;
export type DcGroundPair = [DcGroundNodeId, DcGroundNodeId];
export interface GroundLink {
  source: string;
  sourceHandle: string;
  target: string;
  targetHandle: string;
}

export interface Project {
  isExample?: boolean;
  lightingModules?: LightingModule[];
  id: string;
  diagramRouting?: 'classic' | 'orthogonal' | 'rounded';
  diagramLayout?: 'classic' | 'circuit' | 'controller';
  schemaVersion: number;
  userId?: string;
  orgId?: string;
  name: string;
  client: string;
  siteNotes: string;
  preparedBy?: string;
  proposalScope?: string;
  includeCustomerSignature?: boolean;
  crewInstructions?: string;
  mainsVoltage: 120 | 240;
  breakerRatingAmps: 15 | 20;
  currency: CurrencyCode;
  markupPercent: number;
  laborHours: number;
  laborRate: number;
  /** Direct expense per hour, separate from the customer's bill rate. */
  laborCostRate?: number;
  taxPercent: number;
  depositPercent?: number;
  assumptions: CalculationAssumptions;
  dcGroundTopology?: DcGroundTopology;
  /** Extra DC-negative bonds between two power devices, separate from their load returns. */
  dcGroundBonds?: DcGroundPair[];
  /** Terminal-specific ground jumpers, independent of load returns and positive feeds. */
  groundLinks?: GroundLink[];
  diagramPositions?: Record<string, { x: number; y: number }>;
  /** Custom names for virtual diagram nodes, keyed by the same IDs as positions. */
  diagramLabels?: Record<string, string>;
  cableGauges?: Record<string, WireGauge>;
  cableLengthsMeters?: Record<string, number>;
  hiddenDiagramDetails?: DiagramDetail[];
  autoConnectDroppedRuns?: boolean;
  optimizeAutoPower?: boolean;
  autoAssignDistroEnabled?: boolean;
  /** Saved project board to use for new runs without a fixed DC source. */
  autoAssignDistroId?: string;
  autoSupplyPins?: Record<string, Record<string, number>>;
  /** Physical output choices on generated hardware, independent of automatic load grouping. */
  autoOutputPins?: Record<string, Record<string, number>>;
  autoFeedSources?: Record<string, string>;
  /** Frozen topology only; electrical loads and warnings are always computed live. */
  powerOverride?: {
    groups: {
      groupId: string; productId?: string; voltage?: Voltage;
      module?: { groupId: string; index: number; total: number };
      runIds: string[]; fedDistroIds: string[]; poweredControllerIds: string[];
    }[];
    boards: { distro: ProjectDistro; runIds: string[]; fromDistroId?: string }[];
    controllerFeeds: { controllerId: string; distroId: string }[];
    mains: Record<string, string>;
  };
  /** Negative return overrides keyed by [target node id, injection pixel]; absent paired, null disconnected, else alternate source node id. Diagram-only. */
  dcReturns?: Record<string, string | null>;
  autoSupplyModels?: Record<string, string>;
  /** Exact library model per generated diagram PSU, independent of allocation preferences. */
  autoPsuOverrides?: Record<string, string>;
  disconnectedMains?: string[];
  acMains?: AcMain[];
  /** Supply key to AC main id; absent means automatic assignment. */
  mainsAssignments?: Record<string, string>;
  bomIncludedCategories?: BomOptionalCategory[];
  ledPricingMode?: 'reel' | 'foot';
  controllers: ProjectController[];
  psus: ProjectPsu[];
  distros: ProjectDistro[];
  stepDowns?: ProjectStepDown[];
  runs: Run[];
  /** Last run whose configuration was edited; template for newly dropped runs. */
  lastConfiguredRunId?: string;
  /** BOM line IDs in display and export order, independent of the wiring order. */
  bomLineOrder?: string[];
  bomOverrides: Record<string, BomLineOverride>;
  customBomLines: CustomBomLine[];
  createdAt: string;
  updatedAt: string;
}

export interface Libraries {
  leds: LedProduct[];
  controllers: ControllerProduct[];
  powerSupplies: PowerSupplyProduct[];
  distros: DistroProduct[];
  receivers: ReceiverProduct[];
  accessories: AccessoryProduct[];
}

export interface ValidationIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  suggestedFix?: string;
  explanation?: string;
  runId?: string;
  controllerId?: string;
  psuId?: string;
  distroId?: string;
  stepDownId?: string;
  port?: number;
}
