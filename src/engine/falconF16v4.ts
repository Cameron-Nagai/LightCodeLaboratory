import type { ControllerProduct, FalconF16v4BoardMode, ProjectController } from '../types/models';

export const FALCON_F16V4_ID = 'ctrl-falcon-f16v4';

type ExpansionKind = 'local' | 'differential';

interface FalconF16v4Layout {
  mode: FalconF16v4BoardMode;
  label: string;
  expansions: readonly ExpansionKind[];
  /** First numbered pixel port on RCVR1 when the onboard jacks carry independent data. */
  onboardReceiverStart?: 17 | 33;
  mirroredOnboard?: true;
  /** Number of configurable firmware ports, before SmartReceiver A-F sub-ports. */
  pixelPorts: 16 | 24 | 32 | 40 | 48;
  maxPixelsPerPort: 1024 | 704;
}

// F16v4 manual, Table 4-1 and Appendix A:
// https://docs.google.com/document/d/1449zGk1HEiQjcu6e98ebWnFBMFKUiXaFzis9QGAnfsk/edit
export const F16V4_LAYOUTS: readonly FalconF16v4Layout[] = [
  { mode: 0, label: '16 local only', expansions: [], pixelPorts: 16, maxPixelsPerPort: 1024 },
  { mode: 1, label: '16 local + 2 onboard chains', expansions: [], onboardReceiverStart: 17, pixelPorts: 24, maxPixelsPerPort: 1024 },
  { mode: 2, label: '32 local (1 local expansion)', expansions: ['local'], pixelPorts: 32, maxPixelsPerPort: 1024 },
  { mode: 3, label: '32 local + 2 onboard chains', expansions: ['local'], onboardReceiverStart: 33, pixelPorts: 40, maxPixelsPerPort: 704 },
  { mode: 4, label: '16 local + 4 expansion chains', expansions: ['differential'], pixelPorts: 32, maxPixelsPerPort: 1024 },
  { mode: 5, label: '16 local + 4 expansion chains + 2 onboard chains', expansions: ['differential'], onboardReceiverStart: 33, pixelPorts: 40, maxPixelsPerPort: 704 },
  { mode: 6, label: '48 local (2 local expansions)', expansions: ['local', 'local'], mirroredOnboard: true, pixelPorts: 48, maxPixelsPerPort: 704 },
  { mode: 7, label: '32 local + 4 chains (local, then differential)', expansions: ['local', 'differential'], pixelPorts: 48, maxPixelsPerPort: 704 },
  { mode: 8, label: '32 local + 4 chains (differential, then local)', expansions: ['differential', 'local'], mirroredOnboard: true, pixelPorts: 48, maxPixelsPerPort: 704 },
  { mode: 9, label: '16 local + 8 chains (2 differential expansions)', expansions: ['differential', 'differential'], pixelPorts: 48, maxPixelsPerPort: 704 },
];

export const F16V4_EXPANSION_PARTS = {
  local: {
    id: 'falcon-f16v4-expansion-local',
    name: 'Falcon F16V4 16-Port Expansion Board',
    spec: '16 local fused pixel outputs; ribbon cable included',
    price: 55,
    supplierLink: 'https://pixelcontroller.com/store/short-range-expansion/74-f16v4-expansion-board.html',
    notes: 'Pixel loads require a separate DC feed to the expansion board.',
  },
  differential: {
    id: 'falcon-f16v4-expansion-differential',
    name: 'Falcon F16V4 Differential Expansion Board',
    spec: '4 SmartReceiver RJ45 chains; ribbon cable included',
    price: 45,
    supplierLink: 'https://pixelcontroller.com/store/main/73-f16v4differentialexpansion.html',
    notes: 'Requires separate compatible SmartReceivers at the loads.',
  },
} satisfies Record<ExpansionKind, { id: string; name: string; spec: string; price: number; supplierLink: string; notes: string }>;

export function falconF16v4Layout(product: ControllerProduct | undefined, instance?: ProjectController): FalconF16v4Layout | undefined {
  if (product?.id !== FALCON_F16V4_ID || !product.longRange) return undefined;
  // Existing projects already expose the two onboard jacks; keep those assignments.
  return F16V4_LAYOUTS[instance?.f16v4BoardMode ?? 1] ?? F16V4_LAYOUTS[1];
}

export function falconF16v4LocalPorts(layout: FalconF16v4Layout): number[] {
  const block = (start: number) => Array.from({ length: 16 }, (_, index) => start + index);
  return [...block(1), ...layout.expansions.flatMap((kind, index) => kind === 'local' ? block(17 + 16 * index) : [])];
}

export interface FalconF16v4ChainPort {
  /** Stable saved senderPort: RCVR1-2 are 1-2; expansion headers 1 and 2 use 3-6 and 7-10. */
  port: number;
  label: string;
  shortLabel: string;
  firstPixelPort: number;
}

export function falconF16v4ChainPorts(layout: FalconF16v4Layout): FalconF16v4ChainPort[] {
  const onboard = layout.onboardReceiverStart;
  const jacks = onboard === undefined ? [] : Array.from({ length: 2 }, (_, index) => ({
    port: 1 + index,
    label: `Onboard RCVR${index + 1}`,
    shortLabel: `RCVR${index + 1}`,
    firstPixelPort: onboard + 4 * index,
  }));
  return [...jacks, ...layout.expansions.flatMap((kind, header) => kind !== 'differential' ? [] :
    Array.from({ length: 4 }, (_, jack) => ({
      port: 3 + 4 * header + jack,
      label: `Expansion ${header + 1} RJ45 ${jack + 1}`,
      shortLabel: `EXP${header + 1}-${jack + 1}`,
      firstPixelPort: 17 + 16 * header + 4 * jack,
    })))];
}
