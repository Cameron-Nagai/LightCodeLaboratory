import type { Project } from '../types/models';
import { DEFAULT_ASSUMPTIONS } from '../engine/constants';

const exampleName = 'House Roofline Holiday & Permanent Install';
const exampleClient = 'Sample Residential Client';

export function isExampleProject(project: Project) {
  // Older saved examples predate the explicit marker.
  return project.isExample ?? (project.name === exampleName && project.client === exampleClient
    && project.siteNotes.startsWith('Two-story front elevation. Controller location in garage'));
}

/** Creates a realistic editable example rather than a validated installation design. */
export function createExampleProject(): Project {
  const now = new Date().toISOString();
  const projectId = crypto.randomUUID();
  const controllerId = crypto.randomUUID();
  const distroId = crypto.randomUUID();
  const psuId = crypto.randomUUID();
  return {
    id: projectId,
    schemaVersion: 1,
    isExample: true,
    name: exampleName,
    client: exampleClient,
    siteNotes: 'Two-story front elevation. Controller location in garage near 120V receptacle. Measure final cable paths on site; use drip loops and UV-rated outdoor cable. Verify all seeded product data against manufacturer datasheets before ordering.',
    mainsVoltage: 120,
    breakerRatingAmps: 15,
    currency: 'USD',
    markupPercent: 20,
    laborHours: 14,
    laborRate: 85,
    taxPercent: 8.25,
    depositPercent: 50,
    assumptions: { ...DEFAULT_ASSUMPTIONS },
    controllers: [
      {
        id: controllerId,
        controllerLibraryId: 'ctrl-quinled-dig-quad',
        label: 'Garage Dig-Quad',
        protocol: 'WLED',
        ipAddress: '192.168.1.60',
        startUniverse: 1,
        artNetIndexingOverride: 'one_based',
      },
    ],
    psus: [
      {
        id: psuId,
        psuProductId: 'psu-lrs-350-12',
        label: 'Garage LRS-350-12',
        notes: 'Mounted in the garage enclosure next to the controller and distro.',
      },
    ],
    distros: [
      {
        id: distroId,
        distroLibraryId: 'distro-quinled-dig-octa-power-5',
        label: 'Garage Power-5',
        psuInstanceId: psuId,
        controllerInstanceId: controllerId,
        notes: 'Mount next to the Dig-Quad in the garage enclosure; wire all three input terminals to the LRS-350-12.',
      },
    ],
    runs: [
      {
        id: crypto.randomUUID(),
        projectId,
        name: 'Lower Eave — Front',
        group: 'Roofline',
        ledProductId: 'led-ws2811-12v-bullet-resistor-50',
        inputMode: 'pixels',
        lengthMeters: 12,
        pixelCount: 120,
        brightnessCapPercent: 80,
        wattageMode: 'preset',
        wattagePresetId: 'ws2811-12v-bullet-res',
        feedPosition: 'start',
        feedWireLengthMeters: 4.5,
        controllerInstanceId: controllerId,
        controllerPort: 1,
        distroInstanceId: distroId,
        notes: 'Approximately 40 ft; validate actual bulb spacing before final pixel count.',
      },
      {
        id: crypto.randomUUID(),
        projectId,
        name: 'Upper Gable — Peak',
        group: 'Roofline',
        ledProductId: 'led-ws2811-12v-bullet-resistor-50',
        inputMode: 'pixels',
        lengthMeters: 15,
        pixelCount: 150,
        brightnessCapPercent: 80,
        wattageMode: 'preset',
        wattagePresetId: 'ws2811-12v-bullet-res',
        feedPosition: 'start',
        feedWireLengthMeters: 9,
        controllerInstanceId: controllerId,
        controllerPort: 2,
        distroInstanceId: distroId,
        notes: 'Approximately 50 ft; long feed from garage controller.',
      },
      {
        id: crypto.randomUUID(),
        projectId,
        name: 'Garage Arch & Columns',
        group: 'Garage',
        ledProductId: 'led-ws2815-12v-60-dual-data-strip',
        inputMode: 'length',
        lengthMeters: 6,
        pixelCount: 360,
        brightnessCapPercent: 70,
        wattageMode: 'preset',
        wattagePresetId: 'ws2815-12v-std',
        feedPosition: 'center',
        feedWireLengthMeters: 3,
        controllerInstanceId: controllerId,
        controllerPort: 3,
        distroInstanceId: distroId,
        notes: 'Mount in aluminum channel with diffusion where visible.',
      },
    ],
    bomOverrides: {},
    customBomLines: [],
    createdAt: now,
    updatedAt: now,
  };
}
