import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { calculateProjectPlan } from '../../engine';
import { ledProduct, psuProduct, testProject, testLibraries, testRun } from '../../engine/__tests__/helpers';
import { createExampleProject } from '../../data/exampleProject';
import { createSeedLibraries } from '../../data/seedLibraries';
import { PowerPlanView } from '../views/PowerPlanView';
import { buildCableSchedule } from '../power/buildCableSchedule';
import { editorGraph } from '../diagram/editorGraph';
import type { Project } from '../../types/models';
import { projectSchema } from '../../types/schemas';

function renderPowerPlan(project: Project): string {
  const libraries = createSeedLibraries();
  const plan = calculateProjectPlan(project, libraries);
  return renderToStaticMarkup(<PowerPlanView project={project} plan={plan} libraries={libraries} unitSystem="imperial" />);
}

describe('Power Plan cable schedule', () => {
  const libraries = createSeedLibraries();
  const props = (project: Project) => ({ project, libraries, plan: calculateProjectPlan(project, libraries), unitSystem: 'imperial' as const });

  it('recalculates auto feeds with metric sizes but preserves specified cables in either standard', () => {
    const project = createExampleProject();
    const feed = (p: Project) => buildCableSchedule(props(p)).find(r => r.edge.target.startsWith('distro:') && r.type === 'Power')!;
    const id = feed(project).edge.id;
    project.cableLengthsMeters = { [id]: 3 };
    const prior = feed(project);
    project.assumptions.wireStandard = 'metric';
    expect(feed(project).gauge).toMatch(/^mm2:/);
    expect(feed(project).drop).not.toBe(prior.drop);
    expect(renderPowerPlan(project)).toContain('mm²');
    project.cableGauges = { [id]: 'mm2:1.5' };
    const saved = projectSchema.parse(JSON.parse(JSON.stringify(project)));
    expect(feed(saved).drop).toBeCloseTo(feed(saved).amps! * 6 * 0.0133);
    saved.assumptions.wireStandard = 'awg';
    expect(feed(saved).drop).toEqual(feed(project).drop);
    expect(feed(saved).edge.label).toBe('1.5 mm²');
    expect(projectSchema.safeParse({ ...saved, cableGauges: { [id]: 'mm2:1.3' } }).success).toBe(false);
  });

  it('solves mixed manual and automatic wire sizes at an injection point', () => {
    const known = testLibraries({
      leds: [ledProduct({ voltage: 12, stripResistanceOhmsPerMeter: 0.02 })],
      powerSupplies: [psuProduct({ id: 'supply', voltage: 12, wattage: 500 })],
    });
    const run = testRun({ distroInstanceId: 'board', feedWireLengthMeters: 2, feedWireGaugeAwg: 16, injectionGaugesAwg: {},
      injectionModeOverride: 'manual', manualInjectionPositionsMeters: [1], lengthMeters: 2, inputMode: 'length' });
    const project = testProject({ controllers: [], runs: [run], distros: [{ id: 'board', label: 'Board', distroLibraryId: 'distro-1', psuProductId: 'supply' }] });
    project.assumptions.wireStandard = 'metric';
    const solve = () => calculateProjectPlan(project, known).powerPlan.runPowerPlans[0].circuit!;
    expect(solve().input.wire.awg).toBe(16);
    expect(solve().injections['manual:1'].wire.awg).toMatch(/^mm2:/);
    run.injectionGaugesAwg = { 'manual:1': 'mm2:0.75' };
    const tap = solve().injections['manual:1'];
    expect(tap.wire.feedDropVolts).toBeCloseTo(Math.abs(tap.amps) * 4 * 0.026);
    expect(tap.amps).toBeGreaterThan(0);
  });

  it('saves a distro-only limit and applies it to auto sizing and manual warnings without resizing LED feeds', () => {
    const project = createExampleProject();
    const feed = (p: Project) => buildCableSchedule(props(p)).find(r => r.edge.target.startsWith('distro:') && r.type === 'Power')!;
    const id = feed(project).edge.id;
    project.cableLengthsMeters = { [id]: 3.048 };
    const before = props(project).plan.powerPlan.runPowerPlans;
    project.assumptions.distroInputMaxVoltageDropPercent = 3;
    const saved = projectSchema.parse(JSON.parse(JSON.stringify(project)));
    expect(feed(saved)).toMatchObject({ limit: 3, gauge: 10 });
    expect(props(saved).plan.powerPlan.runPowerPlans).toEqual(before);
    saved.cableGauges = { [id]: 12 };
    expect(feed(saved).warning).toMatch(/drop/i);
    delete saved.assumptions.distroInputMaxVoltageDropPercent;
    expect(feed(saved)).toMatchObject({ limit: 5, gauge: 12, warning: undefined });
  });

  it.each(['psu', 'dedicated'])('sizes a %s distro feed and preserves manual overrides', source => {
    const project = createExampleProject();
    const board = project.distros[0];
    if (source === 'dedicated') {
      board.psuProductId = project.psus.find(p => p.id === board.psuInstanceId)!.psuProductId;
      board.psuInstanceId = undefined;
    }
    const row = () => buildCableSchedule(props(project)).find(r => r.edge.target === `distro:${board.id}` && r.type === 'Power')!;
    const { edge } = row();
    expect(edge.source.startsWith(`${source}:`)).toBe(true);
    expect(row().gauge).toBeUndefined();
    project.cableLengthsMeters = { [edge.id]: 3.048 };
    expect(row()).toMatchObject({ gauge: 12, limit: 5, warning: undefined });
    expect(row().drop).toBeCloseTo(0.543, 3);
    expect(renderPowerPlan(project)).toContain('Auto · 12 AWG');
    project.cableLengthsMeters[edge.id] = 4.572;
    expect(row().gauge).toBe(10);
    project.assumptions.voltageDropLimitPercent = 3;
    expect(row().gauge).toBe(8);
    project.cableGauges = { [edge.id]: 14 };
    expect(row()).toMatchObject({ gauge: 14, warning: expect.stringContaining('wire rating') });
    expect(props(project).plan.validationIssues.some(i => i.code === 'distro-input-wire')).toBe(true);
    project.cableGauges = {};
    project.cableLengthsMeters[edge.id] = 30;
    expect(row().gauge).toBeUndefined();
    expect(row().warning).toContain('No listed gauge');
    project.dcReturns = { [edge.data.returnKey!]: null };
    expect(row()).toMatchObject({ warning: 'Open return', amps: undefined, drop: undefined, endVoltage: undefined });
    expect(row().edge.data.inputWire).toBeUndefined();
  });

  it('lists diagram cables once per pair, with actual distro branch loads and independent tap lengths', () => {
    const project = createExampleProject();
    const graph = editorGraph(props(project));
    const tap = graph.edges.find(e => e.data.kind === 'power' && e.data.injectionKey !== undefined)!;
    const run = project.runs.find(r => r.id === tap.data.runFeed)!;
    run.injectionLengthsMeters = { [tap.data.injectionKey!]: 3.048 };
    run.feedWireGaugeAwg = 12;
    const current = props(project);
    const schedule = buildCableSchedule(current);
    const actual = editorGraph(current).edges.filter(e => e.data.pairedSource !== e.source || e.data.kind !== 'negative');
    expect(schedule.map(r => r.edge.id).sort()).toEqual(actual.map(e => e.id).sort());
    const row = schedule.find(r => r.edge.id === tap.id)!;
    const assignment = current.plan.powerPlan.distroPlans[0].outputAssignments.find(a => a.output === tap.data.output)!;
    expect(row.amps).toBeCloseTo(assignment.amps);
    expect(row.drop).toBeCloseTo(assignment.amps * 20 * 1.588 / 1000, 5);
    expect(schedule.find(r => r.run === run && r.type === 'Power')?.length).toBe(run.feedWireLengthMeters);
    expect(schedule.find(r => r.type === 'Data')?.drop).toBeUndefined();
  });

  it('uses the solved terminal voltage, current direction and tap gauge in the schedule and diagram', () => {
    const known = testLibraries({
      leds: [ledProduct({ voltage: 12, stripResistanceOhmsPerMeter: 0.02 })],
      powerSupplies: [psuProduct({ id: 'supply', voltage: 12, wattage: 500 })],
    });
    const runs = [14, 20, 22].map((awg, i) => testRun({
      id: `r${i}`, name: `Ring ${i + 1}`, powerFromRunId: i ? `r${i - 1}` : undefined, distroInstanceId: i ? undefined : 'board',
      inputMode: 'pixels', pixelCount: 153, lengthMeters: 1.524, feedWireLengthMeters: 1.524,
      wattageMode: 'custom', customWattsPerPixel: 40.9 / 153, feedWireGaugeAwg: awg,
      injectionModeOverride: 'manual', manualInjectionPositionsMeters: i === 2 ? [1.524] : undefined,
    }));
    const project = testProject({ controllers: [], runs, distros: [{ id: 'board', label: 'Board', distroLibraryId: 'distro-1', psuProductId: 'supply' }] });
    const diagram = () => ({ project, libraries: known, plan: calculateProjectPlan(project, known), unitSystem: 'imperial' as const });
    const initial = diagram();
    const schedule = buildCableSchedule(initial);
    const jumper = schedule.find(r => r.edge.source === 'run:r1' && r.edge.target === 'run:r2' && r.type === 'Power')!;
    expect(jumper.amps).toBeCloseTo(-0.2288, 3);
    expect(jumper.drop).toBeCloseTo(0.03693, 4);
    expect(jumper.endVoltage).toBeCloseTo(11.354046, 6);
    expect(jumper.endPercent).toBeGreaterThan(jumper.endLimit!);
    expect(jumper.percent).toBeLessThan(jumper.limit!);
    expect(jumper.edge.data.feedWarning).toBe('Low terminal voltage');
    const tap = schedule.find(r => r.type === 'Injection')!;
    expect(tap.amps).toBeCloseTo(3.6372, 3);
    expect(tap.endVoltage).toBeCloseTo(11.412963, 6);
    const markup = renderToStaticMarkup(<PowerPlanView {...initial} />);
    expect(markup).toContain('0.23 A reverse');
    expect(markup).toContain('11.32 V min');
    runs[2].injectionGaugesAwg = { 'manual:1.524': 18 };
    const updated = diagram();
    const edges = editorGraph(updated).edges;
    expect(edges.find(edge => edge.id === tap.edge.id)?.label).toBe('18 AWG');
    expect(edges.find(edge => edge.id === jumper.edge.id)?.label).toBe('22 AWG');
    expect(buildCableSchedule(updated).find(row => row.edge.id === tap.edge.id)?.amps).toBeGreaterThan(tap.amps!);
    project.distros[0].psuProductId = undefined;
    const unavailable = buildCableSchedule(diagram()).find(row => row.edge.id === tap.edge.id)!;
    expect(unavailable).toMatchObject({ amps: undefined, drop: undefined, endVoltage: undefined, warning: 'No supply connected' });
  });

  it('calculates PSU load on each mains feed and omits an open DC return from drop estimates', () => {
    const project = createExampleProject();
    const original = buildCableSchedule(props(project));
    const ac = original.find(r => r.type === 'AC' && r.amps)!;
    const power = original.find(r => r.type === 'Power' && r.run)!;
    project.cableLengthsMeters = { [ac.edge.id]: 3.048 };
    project.cableGauges = { [ac.edge.id]: 14 };
    project.dcReturns = { [power.edge.data.returnKey!]: null };
    const updated = buildCableSchedule(props(project));
    const feed = updated.find(r => r.edge.id === ac.edge.id)!;
    expect(feed.amps).toBeCloseTo(205.2 / project.assumptions.psuEfficiency / 120);
    expect(feed.drop).toBeCloseTo(feed.amps! * 20 * 2.525 / 1000, 5);
    expect(updated.find(r => r.edge.id === power.edge.id)).toMatchObject({ drop: undefined, warning: 'Open return' });
  });
});

describe('PowerPlanView distro section', () => {
  it('renders distro cards with PSU/controller assignment controls and run chips', () => {
    const project = createExampleProject();
    const markup = renderPowerPlan(project);
    expect(markup).toContain('Power Distribution Boards');
    expect(markup).toContain('Garage Power-5');
    expect(markup).toContain('Feeding power supply');
    expect(markup).toContain('Associated controller');
    expect(markup).toContain('LRS-350-12');
    expect(markup).toContain('Dig-Octa Power-5');
    expect(markup).toContain('Dig-Octa Power-7');
    expect(markup).toContain('Board input load');
    // All three example runs are assigned to the distro and shown as chips.
    expect(markup).toContain('Lower Eave — Front');
    expect(markup).toContain('Upper Gable — Peak');
    expect(markup).toContain('Garage Arch &amp; Columns');
    expect(markup).toContain('Fused output allocation');
    expect(markup).toContain('Automatic Distros');
    expect(markup).toContain('Automatic Distros');
  });

  it('renders power supply instance cards with product selector and fed distro chips', () => {
    const project = createExampleProject();
    const markup = renderPowerPlan(project);
    expect(markup).toContain('Power Supplies');
    expect(markup).toContain('Garage LRS-350-12');
    expect(markup).toContain('Power supply product');
    expect(markup).toContain('Assigned strips');
    expect(markup).toContain('Feeds distros');
    expect(markup).toContain('Continuous load');
    // The distro feed selector offers the project instance.
    expect(markup).toMatch(/aria-label="Feeding power supply" aria-haspopup="listbox"[^>]*title="Garage LRS-350-12"/);
  });

  it('renders the power supply empty state when no instances exist', () => {
    const example = createExampleProject();
    const project = { ...example, psus: [], distros: example.distros.map((distro) => ({ ...distro, psuInstanceId: undefined, psuProductId: 'psu-lrs-350-12' })) };
    const markup = renderPowerPlan(project);
    expect(markup).toContain('No power supplies added yet');
    expect(markup).toContain('Add power supply');
  });

  it('does not warn about a missing feed when the distro is fed by a power supply instance', () => {
    const project = createExampleProject();
    const markup = renderPowerPlan(project);
    expect(markup).not.toContain('no power supply feeds this board');
    const unfed = { ...project, distros: project.distros.map((distro) => ({ ...distro, psuInstanceId: undefined, psuProductId: undefined })) };
    expect(renderPowerPlan(unfed)).toContain('no power supply feeds this board');
  });

  it('shows distro output usage against the board capacity', () => {
    const project = createExampleProject();
    const markup = renderPowerPlan(project);
    expect(markup).toContain('Outputs used');
    expect(markup).toContain('/ 12');
  });

  it('renders the empty state with guidance when no distros exist', () => {
    const project = { ...createExampleProject(), distros: [], runs: createExampleProject().runs.map((run) => ({ ...run, distroInstanceId: undefined })) };
    const markup = renderPowerPlan(project);
    expect(markup).toContain('No distribution boards yet');
    expect(markup).toContain('Add distro');
  });

  it('labels distro outputs used for controller power', () => {
    const example = createExampleProject();
    const controller = example.controllers[0];
    const distro = example.distros[0];
    const project = { ...example, controllers: [{ ...controller, powerDistroInstanceId: distro.id }] };
    const markup = renderPowerPlan(project);
    expect(markup).toContain('controller power');
    expect(markup).toContain(controller.label);
  });
});

describe('PowerPlanView voltage-drop breakdown', () => {
  it('renders feed-wire, strip, and total voltage drop in separate labeled columns', () => {
    const project = createExampleProject();
    const libraries = createSeedLibraries();
    const plan = calculateProjectPlan(project, libraries);
    const markup = renderPowerPlan(project);
    const power = plan.powerPlan.runPowerPlans[0];
    const drop = power.voltageDrop;

    expect(markup).toContain('Feed Wire Drop');
    expect(markup).toContain('Strip Drop');
    expect(markup).toContain('Total Voltage Drop');
    expect(markup).toContain(`>${drop.feedDropVolts.toFixed(2)}V (${(drop.feedDropVolts / power.voltage * 100).toFixed(1)}%)<`);
    expect(markup).toContain(`>${drop.stripDropVolts.toFixed(2)}V (${(drop.stripDropVolts / power.voltage * 100).toFixed(1)}%)<`);
    expect(markup).toContain(`>${drop.totalDropVolts.toFixed(2)}V (${drop.dropPercent.toFixed(1)}%)<`);
    expect(markup).not.toContain(`${drop.feedDropVolts.toFixed(2)}V + ${drop.stripDropVolts.toFixed(2)}V`);
  });

  it('separates feed length from wire gauge and renders persistent run edit fields', () => {
    const project = createExampleProject();
    const run = project.runs[0];
    const markup = renderPowerPlan(project);

    expect(markup).toContain('Feed Length');
    expect(markup).toContain('Wire Gauge');
    expect(markup).toContain(`aria-label="${run.name} strip name"`);
    expect(markup).toContain(`id="power-plan-feed-length-${run.id}"`);
    expect(markup).toContain(`aria-label="${run.name} feed wire length"`);
    expect(markup).toContain('value="14.76"');
  });
});

describe('PowerPlanView chain totals', () => {
  it('renders a nonclickable chain subtotal row and the injection recovery note for linked runs', () => {
    const example = createExampleProject();
    const [runA, runB] = example.runs;
    const project: Project = {
      ...example,
      runs: [
        { ...runA, distroInstanceId: undefined, psuInstanceId: undefined },
        { ...runB, distroInstanceId: undefined, psuInstanceId: undefined, powerFromRunId: runA.id },
        ...example.runs.slice(2),
      ],
    };
    const markup = renderPowerPlan(project);
    expect(markup).toContain('Chain total');
    expect(markup).toContain('2 strips');
    expect(markup).toContain('voltage recovery from injection');
    expect(markup).not.toContain('Shared AWG');
    const plain = renderPowerPlan(example);
    expect(plain).not.toContain('Chain total');
  });
});

describe('PowerPlanView common DC grounding', () => {
  it('renders the topology selector and neutral single-supply status', () => {
    const example = createExampleProject();
    const project = { ...example, controllers: example.controllers.map((controller) => ({ ...controller, powerDistroInstanceId: example.distros[0]?.id })) };
    const markup = renderPowerPlan(project);
    expect(markup).toContain('Common DC Grounding');
    expect(markup).toContain('aria-label="Common DC ground topology"');
    expect(markup).toContain('None (no automatic bonds)');
    expect(markup).toContain('Spiderweb Common Ground Bus Bar (from Distros)');
    expect(markup).toContain('share a single supply domain');
  });

  it('shows a warning when a controller spans multiple supplies without grounding', () => {
    const example = createExampleProject();
    const controller = example.controllers[0];
    const psuA = example.psus[0];
    const psuB = { ...psuA, id: 'psu-b-test', label: 'PSU B' };
    const [runA, runB] = example.runs;
    const project: Project = {
      ...example,
      distros: [],
      psus: [psuA, psuB],
      controllers: [{ ...controller, powerPsuInstanceId: psuA.id }],
      runs: [
        { ...runA, distroInstanceId: undefined, psuInstanceId: psuA.id, controllerInstanceId: controller.id, controllerPort: 1 },
        { ...runB, distroInstanceId: undefined, psuInstanceId: psuB.id, controllerInstanceId: controller.id, controllerPort: 2 },
      ],
    };
    const markup = renderPowerPlan(project);
    expect(markup).toContain('spans multiple power supplies without a common DC ground');
    const bonded = renderPowerPlan({ ...project, dcGroundBonds: [[`psu:${psuA.id}`, `psu:${psuB.id}`]] });
    expect(bonded).toContain('Common DC grounding includes 1 manual bond.');
    expect(bonded).not.toContain('spans multiple power supplies without a common DC ground');
  });
});

describe('PowerPlanView automatic distros', () => {
  function autoFixture(patch: Partial<Project> = {}) {
    const example = createExampleProject();
    const project: Project = {
      ...example,
      distros: [],
      runs: example.runs.slice(0, 2).map((run) => ({ ...run, distroInstanceId: undefined, psuInstanceId: undefined, powerFromRunId: undefined })),
      controllers: [],
      assumptions: { ...example.assumptions, autoDistroEnabled: true, preferredDistroId: 'distro-quinled-dig-octa-power-5' },
      ...patch,
    };
    return project;
  }

  it('renders the model selector and planned board cards instead of the empty state', () => {
    const markup = renderPowerPlan(autoFixture());
    expect(markup).toContain('aria-label="Preferred distro"');
    expect(markup).toContain('Automatic distro');
    expect(markup).not.toContain('No distribution boards yet');
  });

  it('explains paused automatic power without hiding saved settings', () => {
    const markup = renderPowerPlan(autoFixture({ assumptions: { ...autoFixture().assumptions, autoPsuEnabled: false } }));
    expect(markup).toContain('Automatic distros need Automatic PSUs. Your distro settings are saved.');
  });
});
