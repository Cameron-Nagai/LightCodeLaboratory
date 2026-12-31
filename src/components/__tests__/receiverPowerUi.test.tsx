import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createSeedLibraries } from '../../data/seedLibraries';
import { calculateProjectPlan } from '../../engine';
import { DEFAULT_ASSUMPTIONS } from '../../engine/constants';
import { createAppStore } from '../../store/useAppStore';
import type { Libraries, Project, Run } from '../../types/models';
import type { StorageRepository, UiPrefs } from '../../data/repository';
import { ReceiverSettings } from '../controllers/ReceiverSettings';
import { ReceiverPowerPicker } from '../power/ReceiverPowerPicker';
import { PowerPlanView } from '../views/PowerPlanView';
import { WiringDiagramSvg } from '../diagram/WiringDiagramSvg';

const libraries = createSeedLibraries();
const T8 = 'ctrl-advatek-pixlite-t8-s-mk3';
const R4D = 'rcvr-advatek-pixlite-r4d-s';

function fixtureProject(): Project {
  const led = libraries.leds.find((candidate) => candidate.voltage === 12)!;
  const runs: Run[] = [{
    id: 'run-1',
    projectId: 'project-1',
    name: 'Run 1',
    ledProductId: led.id,
    inputMode: 'pixels',
    lengthMeters: 5,
    pixelCount: 100,
    brightnessCapPercent: 100,
    wattageMode: 'product_default',
    feedPosition: 'start',
    feedWireLengthMeters: 1,
    controllerInstanceId: 'ctrl-1',
    controllerPort: 1,
    powerReceiverId: 'board-1',
    receiverPowerOutput: 1,
  }];
  return {
    id: 'project-1',
    schemaVersion: 1,
    name: 'Test',
    client: '',
    siteNotes: '',
    mainsVoltage: 120,
    breakerRatingAmps: 15,
    currency: 'USD',
    markupPercent: 0,
    laborHours: 0,
    laborRate: 0,
    taxPercent: 0,
    assumptions: { ...DEFAULT_ASSUMPTIONS },
    controllers: [{
      id: 'ctrl-1',
      controllerLibraryId: T8,
      label: 'Sender',
      protocol: 'Art-Net',
      ipAddress: '',
      startUniverse: 0,
      expandedMode: true,
      receivers: [{ id: 'board-1', label: 'Receiver 1', receiverProductId: R4D, senderPort: 1, powerPsuInstanceId: 'psu-1' }],
    }],
    psus: [{ id: 'psu-1', psuProductId: 'psu-hlg-240h-12', label: 'PSU 1' }],
    distros: [],
    runs,
    bomOverrides: {},
    customBomLines: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

class MemoryRepository implements StorageRepository {
  projects: Project[];
  libraries: Libraries = createSeedLibraries();
  prefs: UiPrefs = { theme: 'dark', unitSystem: 'imperial' };
  constructor(project?: Project) { this.projects = project ? [project] : []; }
  loadProjects(): Project[] { return structuredClone(this.projects); }
  saveProjects(projects: Project[]): void { this.projects = structuredClone(projects); }
  loadLibraries(): Libraries { return structuredClone(this.libraries); }
  saveLibraries(libraries: Libraries): void { this.libraries = structuredClone(libraries); }
  loadUiPrefs(): UiPrefs { return { ...this.prefs }; }
  saveUiPrefs(prefs: UiPrefs): void { this.prefs = { ...prefs }; }
}

describe('ReceiverSettings DC power section', () => {
  it('renders DC power input selector, ratings, and per-output assignment for powered receivers', () => {
    const project = fixtureProject();
    const store = createAppStore(new MemoryRepository(project));
    const html = renderToStaticMarkup(createElement(ReceiverSettings, {
      project: store.getState().projects[0],
      libraries,
      controller: store.getState().projects[0].controllers[0],
    }));
    expect(html).toContain('DC power in');
    expect(html).toContain('PSU: PSU 1');
    // exact ratings: 6A continuous per output, 24A total, 5/12/24V
    expect(html).toContain('5 / 12 / 24 V');
    expect(html).toContain('6 A per output');
    expect(html).toContain('24 A total');
    expect(html).toContain('7.5 A mini-blade fuse per output (protection only)');
    expect(html).toContain('Rev 1.3 manual');
    // four physical outputs P1…P4 with data mapping
    for (const pin of ['P1', 'P2', 'P3', 'P4']) expect(html).toContain(pin);
    expect(html.match(/GND \d/g)).toEqual(['GND 1', 'GND 2', 'GND 3', 'GND 4']);
    // wired run listed on P1 with a remove control
    expect(html).toContain('Run 1');
    expect(html).toContain('remove');
    // expanded mode R4D outputs are data-only
    expect(html).toContain('data-only');
  });

  it('offers exactly two fused Mk2 isolated power outputs in both data modes', () => {
    const project = fixtureProject();
    const controller = project.controllers[0];
    controller.controllerLibraryId = 'ctrl-sheet-advatek-pixlite-16-long-range-mk2';
    controller.receivers![0].receiverProductId = 'rcvr-advatek-pixlite-mk2-isolated-receiver';
    for (const expandedMode of [false, true]) {
      controller.expandedMode = expandedMode;
      const html = renderToStaticMarkup(<ReceiverSettings project={project} libraries={libraries} controller={controller} />);
      expect(html).toContain('7.5 A per output');
      expect(html).toContain('15 A total');
      expect(html).toContain('0.1 A at 5 V');
      expect(html).toContain(expandedMode ? 'D3–D4' : 'D2');
      expect(html.match(/GND \d/g)).toEqual(['GND 1', 'GND 2']);
      expect(html.match(/Assign strip to Receiver 1 P\d/g)).toHaveLength(2);
      expect(html).not.toContain('Rev undefined');
    }
  });

  it('warns when the board has no local DC input', () => {
    const project = fixtureProject();
    project.controllers[0].receivers![0].powerPsuInstanceId = undefined;
    const store = createAppStore(new MemoryRepository(project));
    const html = renderToStaticMarkup(createElement(ReceiverSettings, {
      project: store.getState().projects[0],
      libraries,
      controller: store.getState().projects[0].controllers[0],
    }));
    expect(html).toContain('No local DC input');
    expect(html).toContain('None — not powered');
  });

  it('does not render a power section for unsupported receivers', () => {
    const project = fixtureProject();
    project.controllers[0].receivers![0].receiverProductId = 'rcvr-experience-lights-genius-16';
    project.runs = project.runs.map((run) => ({ ...run, powerReceiverId: undefined, receiverPowerOutput: undefined }));
    const store = createAppStore(new MemoryRepository(project));
    const html = renderToStaticMarkup(createElement(ReceiverSettings, {
      project: store.getState().projects[0],
      libraries,
      controller: store.getState().projects[0].controllers[0],
    }));
    expect(html).not.toContain('DC power in');
  });
});

describe('ReceiverPowerPicker', () => {
  it('lists every physical output of every powered and unpowered board', () => {
    const project = fixtureProject();
    const run: Run = { ...project.runs[0], id: 'run-x', name: ' loose', powerReceiverId: undefined, receiverPowerOutput: undefined };
    const html = renderToStaticMarkup(createElement(ReceiverPowerPicker, {
      id: 'picker',
      project,
      run,
      onChange: () => undefined,
    }));
    for (const pin of ['P1', 'P2', 'P3', 'P4']) expect(html).toContain(`Receiver 1 — ${pin}`);
  });

  it('reflects the current assignment and offers a none option', () => {
    const project = fixtureProject();
    const html = renderToStaticMarkup(createElement(ReceiverPowerPicker, {
      id: 'picker',
      project,
      run: project.runs[0],
      onChange: () => undefined,
    }));
    expect(html).toContain('None');
    expect(html).not.toContain('(unpowered)');
  });
});

describe('PowerPlanView receiver totals', () => {
  it('shows receiver board totals, connector usage, and capacity', () => {
    const project = fixtureProject();
    const store = createAppStore(new MemoryRepository(project));
    const state = store.getState();
    const plan = calculateProjectPlan(state.projects[0], libraries);
    expect(plan.powerPlan.receiverPlans).toHaveLength(1);
    const html = renderToStaticMarkup(createElement(PowerPlanView, {
      project: state.projects[0],
      libraries,
      plan,
      unitSystem: 'metric',
    } as never));
    expect(html).toContain('Receiver Board Power');
    expect(html).toContain('Receiver 1');
    expect(html).toContain('Local DC input configured');
    expect(html).toContain('P1');
    expect(html).toContain('injection does not reduce');
  });
});

describe('WiringDiagramSvg receiver power routes', () => {
  it('shows two data runs but only one 10 A budget for the partial T8-S pairing, and no runs with expanded mode on', () => {
    const project = fixtureProject();
    const sender = project.controllers[0];
    sender.receivers![0].receiverProductId = 'rcvr-advatek-pixlite-r1f-s';
    const render = () => renderToStaticMarkup(<WiringDiagramSvg project={project} plan={calculateProjectPlan(project, libraries)} libraries={libraries} unitSystem="metric" />);
    sender.expandedMode = false;
    const paired = render();
    expect(paired).toContain('2 runs · 1020 RGB / 768 RGBW');
    expect(paired).toContain('10A total');
    sender.expandedMode = true;
    expect(render()).toContain('No active outputs');
  });

  it('draws power input routes, physical output pins, and run power lines with capacity labels', () => {
    const project = fixtureProject();
    const plan = calculateProjectPlan(project, libraries);
    const html = renderToStaticMarkup(createElement(WiringDiagramSvg, {
      project,
      plan,
      libraries,
      unitSystem: 'metric',
    } as never));
    // power input route into the board
    expect(html).toContain('data-receiver-power="board-1"');
    expect(html).toContain('RCVR PWR');
    // physical power output pin badges P1…P4 and capacity annotation on the card
    expect(html).toContain('PWR IN: PSU 1');
    expect(html).toContain('≤6A/out');
    // receiver-fed run power line labelled by connector
    expect(html).toContain('data-receiver-power-output="board-1:1"');
    expect(html).toContain('Receiver 1 P1');
  });

  it('marks boards without a local DC input', () => {
    const project = fixtureProject();
    project.controllers[0].receivers![0].powerPsuInstanceId = undefined;
    const plan = calculateProjectPlan(project, libraries);
    const html = renderToStaticMarkup(createElement(WiringDiagramSvg, {
      project,
      plan,
      libraries,
      unitSystem: 'metric',
    } as never));
    expect(html).toContain('PWR IN: none');
    expect(html).not.toContain('data-receiver-power="board-1"');
  });
});

describe('PowerPlanView distro assignment labels', () => {
  it('labels receiver output assignments with the actual board label', () => {
    const project = fixtureProject();
    const distroProduct = libraries.distros.find((candidate) => candidate.supportedVoltages.includes(12))!;
    project.distros = [{ id: 'distro-1', distroLibraryId: distroProduct.id, label: 'Distro 1', psuProductId: 'psu-hlg-240h-12' }];
    project.controllers[0].receivers![0].powerPsuInstanceId = undefined;
    project.controllers[0].receivers![0].powerDistroInstanceId = 'distro-1';
    const plan = calculateProjectPlan(project, libraries);
    const html = renderToStaticMarkup(createElement(PowerPlanView, {
      project,
      libraries,
      plan,
      unitSystem: 'metric',
    } as never));
    expect(html).toContain('Receiver &quot;Receiver 1&quot; — board + pixel power');
    expect(html).not.toContain('undefined — receiver');
  });

  it('uses the corrected connector pinout copy in receiver settings', () => {
    const project = fixtureProject();
    const store = createAppStore(new MemoryRepository(project));
    const html = renderToStaticMarkup(createElement(ReceiverSettings, {
      project: store.getState().projects[0],
      libraries,
      controller: store.getState().projects[0].controllers[0],
    }));
    expect(html).toContain('data + DC ± (no clock)');
    expect(html).not.toContain('V+ / data / clock / V−');
    // T8 expanded R2F-S partial-use warning is visible in the board editor
    const r2fProject = fixtureProject();
    r2fProject.controllers[0].receivers![0].receiverProductId = 'rcvr-advatek-pixlite-r2f-s';
    const store2 = createAppStore(new MemoryRepository(r2fProject));
    const html2 = renderToStaticMarkup(createElement(ReceiverSettings, {
      project: store2.getState().projects[0],
      libraries,
      controller: store2.getState().projects[0].controllers[0],
    }));
    expect(html2).toContain('Four data-only strips share two power connectors. Advatek recommends the R4D-S.');
    expect(html2).toContain('12 A total');
    expect(html2).toContain('Rev 1.0 manual');
  });
});
