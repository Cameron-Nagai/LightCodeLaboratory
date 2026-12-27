import { describe, expect, it } from 'vitest';
import { calculateBom, estimateProfit, type BomPlanInput } from '../bom';
import { calculateRunLoad, type RunLoad } from '../load';
import { calculateDistroPlans, type PsuGroupPlan, type RunPowerPlan } from '../powerPlan';
import { controllerProduct, distroProduct, ledProduct, psuProduct, receiverProduct, testLibraries, testProject, testRun } from './helpers';
import type { AccessoryProduct } from '../../types/models';

function accessory(overrides: Partial<AccessoryProduct>): AccessoryProduct {
  return {
    id: 'accessory-1',
    name: 'Accessory',
    category: 'other',
    spec: 'spec',
    unit: 'each',
    price: 1,
    quantityRule: 'manual',
    quantityMultiplier: 1,
    supplierLink: '',
    verified: false,
    isCustom: false,
    ...overrides,
  };
}

function fixture() {
  const led = ledProduct();
  const psu = psuProduct();
  const controller = controllerProduct();
  const wire = accessory({ id: 'wire-18', name: '18AWG copper wire', category: 'wire', awg: 18, unit: 'm', price: 2 });
  const fuse = accessory({ id: 'fuse', name: 'ATO fuse', category: 'fuse', price: 0.5 });
  const connector = accessory({ id: 'connector', name: '3-pin connector', category: 'connector', price: 1, quantityRule: 'per_run', quantityMultiplier: 2 });
  const libraries = testLibraries({ leds: [led], controllers: [controller], powerSupplies: [psu], accessories: [wire, fuse, connector] });
  const run = testRun({ lengthMeters: 6, pixelCount: 360, feedWireLengthMeters: 10 });
  const project = { ...testProject({ depositPercent: 50, ledPricingMode: 'reel' }), runs: [run] };
  const load: RunLoad = calculateRunLoad(run, led);
  const power: RunPowerPlan = {
    runId: run.id,
    voltage: 5,
    watts: 90,
    amps: 18,
    voltageDrop: { feedDropVolts: 0, stripDropVolts: 0, totalDropVolts: 0, dropPercent: 0, limitVolts: 0.5, exceedsLimit: false },
    recommendedWire: { awg: 18, feedDropVolts: 0, ampacityAmps: 10, exceedsMaxGauge: false },
    fuse: { recommendedAmps: 5, exactRequiredAmps: 5, exceedsWireAmpacity: false },
    injection: { modeUsed: 'common_rule', injectionCount: 1, intervalMeters: 3, intervalPixels: 180, positionsMeters: [3], pixelPositions: [180], pointKeys: [180], feedDropExceedsBudget: false },
  };
  const psuGroup: PsuGroupPlan = {
    groupId: 'voltage:5',
    voltage: 5,
    runIds: [run.id],
    poweredControllerIds: [],
    fedDistroIds: [],
    groupWatts: 90,
    mixedVoltage: false,
    powerSupply: psu,
    count: 2,
    loadPercent: 45,
    overloaded: false,
  };
  const plan: BomPlanInput = {
    runLoads: [load],
    runPowerPlans: [power],
    psuGroups: [psuGroup],
    distroPlans: [],
    psuInstancePlans: [],
    controllerPlan: {
      requiredPorts: 1,
      requiredPixels: 360,
      largestRunPixels: 360,
      projectControllerCost: 200,
      receiverPlans: [],
      receiverCost: 0,
      unassignedRunIds: [],
      overloadedPorts: 0,
    },
  };
  return { project, libraries, plan };
}

describe('calculateBom', () => {
  function withOptionalCategories(project: ReturnType<typeof testProject>, categories: Array<'wire' | 'fuse' | 'connector' | 'enclosure'>) {
    return { ...project, bomIncludedCategories: categories };
  }

  it('includes core items by default while omitting optional wire, fuse, and accessory lines', () => {
    const { project, libraries, plan } = fixture();
    const bom = calculateBom(project, libraries, plan);
    expect(bom.lines.some((line) => line.id === 'led:run-1')).toBe(true);
    expect(bom.lines.some((line) => line.id === 'psu:psu-100-5')).toBe(true);
    expect(bom.lines.some((line) => line.id === 'controller:controller-1')).toBe(true);
    expect(bom.lines.some((line) => line.category === 'wire')).toBe(false);
    expect(bom.lines.some((line) => line.category === 'fuse')).toBe(false);
    expect(bom.lines.some((line) => line.category === 'accessory')).toBe(false);
  });

  it('uses the individual injection length instead of duplicating the main feed length', () => {
    const { project, libraries, plan } = fixture();
    project.runs[0].injectionLengthsMeters = { 180: 2, 300: 99 };
    const bom = calculateBom(withOptionalCategories(project, ['wire']), libraries, plan);
    // Only the injection at pixel 180 is present: (10 + 2) m with 10% slack.
    expect(bom.lines.find(line => line.id === 'wire:18')?.quantity).toBe(14);
  });

  it('rounds per-meter LED purchases up to whole reels', () => {
    const { project, libraries, plan } = fixture();
    const bom = calculateBom(project, libraries, plan);
    expect(bom.lines.find((line) => line.id === 'led:run-1')).toMatchObject({ quantity: 2, unit: 'reel', extendedPrice: 100 });
  });

  it('includes PSU, controller, wire, fuse, and rule-based accessory lines', () => {
    const { project, libraries, plan } = fixture();
    const bom = calculateBom(withOptionalCategories(project, ['wire', 'fuse', 'connector']), libraries, plan);
    expect(bom.lines.find((line) => line.id === 'psu:psu-100-5')).toMatchObject({ quantity: 2, extendedPrice: 40 });
    expect(bom.lines.find((line) => line.id === 'controller:controller-1')).toMatchObject({ quantity: 1, extendedPrice: 200 });
    expect(bom.lines.find((line) => line.id === 'wire:18')).toMatchObject({ quantity: 22, unit: 'm', extendedPrice: 44 });
    expect(bom.lines.find((line) => line.id === 'fuse:5')).toMatchObject({ quantity: 2, extendedPrice: 1 });
    expect(bom.lines.find((line) => line.id === 'accessory:connector')).toMatchObject({ quantity: 2, extendedPrice: 2 });
  });

  it('computes markup, labor, tax, grand total, and deposit in order', () => {
    const { project, libraries, plan } = fixture();
    const bom = calculateBom(withOptionalCategories(project, ['wire', 'fuse', 'connector']), libraries, plan);
    expect(bom.summary.partsSubtotal).toBeCloseTo(387);
    expect(bom.summary.markupAmount).toBeCloseTo(77.4);
    expect(bom.summary.laborCost).toBeCloseTo(150);
    expect(bom.summary.taxableSubtotal).toBeCloseTo(614.4);
    expect(bom.summary.taxAmount).toBeCloseTo(49.152);
    expect(bom.summary.grandTotal).toBeCloseTo(663.552);
    expect(bom.summary.depositAmount).toBeCloseTo(331.776);
  });

  it('keeps the quote independent of direct labor and bases margin on pre-tax sales', () => {
    const { project, libraries, plan } = fixture();
    const { summary } = calculateBom(project, libraries, plan);
    expect(estimateProfit(project, summary).grossProfit).toBeCloseTo(summary.markupAmount);

    const costed = { ...project, laborCostRate: 40 };
    expect(calculateBom(costed, libraries, plan).summary).toEqual(summary);
    const profit = estimateProfit(costed, summary);
    expect(profit.laborExpense).toBe(80);
    expect(profit.directCost).toBeCloseTo(summary.partsSubtotal + 80);
    expect(profit.grossProfit).toBeCloseTo(summary.markupAmount + 70);
    expect(profit.margin).toBeCloseTo((summary.markupAmount + 70) / summary.taxableSubtotal * 100);
    expect(estimateProfit({ ...project, laborCostRate: 0 }, summary).laborExpense).toBe(0);
  });

  it('reports losses without inventing a margin on a zero-revenue job', () => {
    const { libraries, plan } = fixture();
    const project = testProject({ controllers: [], runs: [], laborRate: 0, laborCostRate: 35 });
    const { summary } = calculateBom(project, libraries, { ...plan, psuGroups: [] });
    expect(estimateProfit(project, summary)).toMatchObject({ grossProfit: -70, margin: undefined });
  });

  it('includes long-range receiver lines from the controller plan', () => {
    const { project, libraries, plan } = fixture();
    const receiver = receiverProduct({ id: 'r2', outputs: 2, maxPixelsPerOutput: 1020, price: 149 });
    const withReceivers = testLibraries({ ...libraries, receivers: [receiver] });
    const bom = calculateBom(project, withReceivers, {
      ...plan,
      controllerPlan: {
        ...plan.controllerPlan,
        receiverPlans: [{
          controllerId: 'controller-instance-1',
          selections: [{ receiver, quantity: 2, cost: 298 }],
          totalCost: 298,
          receiversUsed: 2,
          maxReceivers: 8,
          portsCovered: 1,
          uncoveredPorts: [],
          valid: true,
        }],
        receiverCost: 298,
      },
    });
    expect(bom.lines.find((line) => line.id === 'receiver:r2')).toMatchObject({ category: 'controller', quantity: 2, unitPrice: 149, extendedPrice: 298 });
  });

  it('includes distro boards and counts their feeding power supplies', () => {
    const { project, libraries, plan } = fixture();
    const distro = distroProduct({ price: 35 });
    const withDistros = testLibraries({ ...libraries, distros: [distro] });
    const distroProject = {
      ...project,
      distros: [{ id: 'distro-instance-1', distroLibraryId: distro.id, label: 'Distro A', psuProductId: 'psu-100-5' }],
    };
    const distroPlans = calculateDistroPlans(plan.runPowerPlans, distroProject, withDistros);
    const bom = calculateBom(distroProject, withDistros, { ...plan, distroPlans });
    expect(bom.lines.find((line) => line.id === 'distro:distro-1')).toMatchObject({ category: 'distro', quantity: 1, unitPrice: 35, extendedPrice: 35 });
    expect(bom.lines.find((line) => line.id === 'psu:psu-100-5')).toMatchObject({ quantity: 3, extendedPrice: 60 });
  });

  it('counts PSU instances once and does not double-count instance-fed distros', () => {
    const { project, libraries, plan } = fixture();
    const distro = distroProduct();
    const withDistros = testLibraries({ ...libraries, distros: [distro] });
    const distroProject = {
      ...project,
      psus: [{ id: 'inst-1', psuProductId: 'psu-100-5', label: 'Main Supply' }],
      distros: [{ id: 'distro-instance-1', distroLibraryId: distro.id, label: 'Distro A', psuInstanceId: 'inst-1' }],
    };
    const distroPlans = calculateDistroPlans(plan.runPowerPlans, distroProject, withDistros);
    const psuInstancePlans = [{
      psu: distroProject.psus[0],
      product: libraries.powerSupplies[0],
      directRunIds: [],
      poweredControllerIds: [],
      fedDistroIds: ['distro-instance-1'],
      fedStepDownIds: [],
      stepDownRunIds: [],
      directWatts: 0,
      distroWatts: 90,
      totalWatts: 90,
      totalAmps: 18,
      voltage: 5 as const,
      mixedVoltage: false,
      voltageMismatch: false,
      loadPercent: 90,
      overloaded: true,
    }];
    const bom = calculateBom(distroProject, withDistros, { ...plan, distroPlans, psuInstancePlans });
    // 2 from the auto-sized group + 1 instance; the instance-fed distro adds nothing.
    expect(bom.lines.find((line) => line.id === 'psu:psu-100-5')).toMatchObject({ quantity: 3, extendedPrice: 60 });
    expect(bom.lines.find((line) => line.id === 'distro:distro-1')).toMatchObject({ quantity: 1 });
  });

  it('includes only the selected optional accessory category', () => {
    const { project, libraries, plan } = fixture();
    const enclosure = accessory({ id: 'enclosure-1', name: 'PVC enclosure', category: 'enclosure', price: 12, quantityRule: 'per_controller' });
    const mount = accessory({ id: 'mount-1', name: 'Mounting clip', category: 'mounting_clip', price: 0.25, quantityRule: 'per_meter' });
    const withAccessories = testLibraries({ ...libraries, accessories: [...libraries.accessories, enclosure, mount] });
    const bom = calculateBom({ ...project, bomIncludedCategories: ['enclosure'] }, withAccessories, plan);
    expect(bom.lines.find((line) => line.id === 'accessory:enclosure-1')).toMatchObject({ quantity: 1, extendedPrice: 12 });
    expect(bom.lines.some((line) => line.id === 'accessory:mount-1')).toBe(false);
    expect(bom.lines.some((line) => line.id === 'accessory:connector')).toBe(false);
    expect(bom.lines.some((line) => line.category === 'wire')).toBe(false);
    expect(bom.lines.some((line) => line.category === 'fuse')).toBe(false);
  });

  it('appends custom BOM lines', () => {
    const { project, libraries, plan } = fixture();
    const withCustom = {
      ...project,
      customBomLines: [{ id: 'misc', item: 'Weatherproofing', spec: 'silicone', quantity: 3, unitPrice: 4 }],
    };
    const bom = calculateBom(withCustom, libraries, plan);
    expect(bom.lines.find((line) => line.id === 'custom:misc')).toMatchObject({ category: 'custom', quantity: 3, unitPrice: 4, extendedPrice: 12 });
  });

  it('orders generated and custom lines by ID without changing overrides, totals or the design', () => {
    const { project, libraries, plan } = fixture();
    const job = {
      ...withOptionalCategories(project, ['wire', 'fuse', 'connector']),
      customBomLines: [{ id: 'kit', item: 'Mount kit', spec: '', quantity: 1, unitPrice: 7.25 }],
      bomOverrides: { 'led:run-1': { hidden: true }, 'wire:18': { quantity: 19, notes: 'Stock' } },
    };
    const defaults = calculateBom(job, libraries, plan);
    const bomLineOrder = ['wire:18', 'psu:removed', 'custom:kit', 'led:run-1', 'controller:controller-1'];
    const ordered = calculateBom({ ...job, bomLineOrder }, libraries, plan);
    expect(ordered.lines.map(item => item.id)).toEqual([
      'wire:18', 'custom:kit', 'led:run-1', 'controller:controller-1', 'psu:psu-100-5', 'fuse:5', 'accessory:connector',
    ]);
    expect(ordered.lines[0]).toMatchObject({ quantity: 19, notes: 'Stock' });
    expect(ordered.lines[2].hidden).toBe(true);
    expect(ordered.summary).toEqual(defaults.summary);
    expect(calculateBom({ ...job, bomLineOrder: undefined }, libraries, plan)).toEqual(defaults);
  });

  it('prices reeled LEDs per actual foot when the pricing mode is unspecified', () => {
    const { project, libraries, plan } = fixture();
    const unspecified = { ...project, ledPricingMode: undefined };
    const bom = calculateBom(unspecified, libraries, plan);
    const led = bom.lines.find((line) => line.id === 'led:run-1');
    expect(led?.unit).toBe('ft');
    expect(led?.quantity).toBeCloseTo(19.68503937, 5);
    expect(led?.unitPrice).toBeCloseTo(3.048, 3);
    expect(led?.extendedPrice).toBeCloseTo(60, 5);
    const reelBom = calculateBom(project, libraries, plan);
    expect(bom.summary.partsSubtotal).toBeCloseTo(reelBom.summary.partsSubtotal - 40, 5);
  });

  it('keeps reel-unit overrides separate from foot-unit overrides', () => {
    const { project, libraries, plan } = fixture();
    // Foot mode: unitPrice acts as the reel price basis, quantity is ignored.
    const foot = calculateBom({ ...project, ledPricingMode: undefined, bomOverrides: { 'led:run-1': { quantity: 3, unitPrice: 40 } } }, libraries, plan);
    expect(foot.lines.find((line) => line.id === 'led:run-1')?.extendedPrice).toBeCloseTo(48, 5);
    // Foot-specific overrides win on foot lines.
    const footCustom = calculateBom({ ...project, ledPricingMode: undefined, bomOverrides: { 'led:run-1': { quantity: 3, unitPrice: 40, quantityFeet: 7.5, pricePerFoot: 2.25 } } }, libraries, plan);
    expect(footCustom.lines.find((line) => line.id === 'led:run-1')).toMatchObject({ quantity: 7.5, unitPrice: 2.25 });
    expect(footCustom.lines.find((line) => line.id === 'led:run-1')?.extendedPrice).toBeCloseTo(16.875, 5);
    // The same overrides apply normally in explicit reel mode.
    const reel = calculateBom({ ...project, bomOverrides: { 'led:run-1': { quantity: 3, unitPrice: 40, quantityFeet: 7.5, pricePerFoot: 2.25 } } }, libraries, plan);
    expect(reel.lines.find((line) => line.id === 'led:run-1')).toMatchObject({ quantity: 3, unitPrice: 40, extendedPrice: 120 });
  });

  it('leaves per-unit and unreelled LED pricing unchanged in foot mode', () => {
    const { project, libraries, plan } = fixture();
    const perUnitLed = { ...libraries.leds[0], unitMode: 'per_unit' as const, pricePerReelOrUnit: 12 };
    const perUnitBom = calculateBom({ ...project, ledPricingMode: undefined }, testLibraries({ ...libraries, leds: [perUnitLed] }), plan);
    expect(perUnitBom.lines.find((line) => line.id === 'led:run-1')).toMatchObject({ unit: 'unit', unitPrice: 12 });
    const unreelled = { ...libraries.leds[0], reelLengthMeters: 0 };
    const unreelledBom = calculateBom({ ...project, ledPricingMode: undefined }, testLibraries({ ...libraries, leds: [unreelled] }), plan);
    expect(unreelledBom.lines.find((line) => line.id === 'led:run-1')).toMatchObject({ unit: 'm', quantity: 6, unitPrice: 50 });
  });

  it('applies quantity and price overrides and excludes hidden lines from subtotal', () => {
    const { project, libraries, plan } = fixture();
    const overridden = {
      ...withOptionalCategories(project, ['wire', 'fuse', 'connector']),
      bomOverrides: {
        'led:run-1': { quantity: 3, unitPrice: 40 },
        'wire:18': { hidden: true },
      },
    };
    const bom = calculateBom(overridden, libraries, plan);
    expect(bom.lines.find((line) => line.id === 'led:run-1')).toMatchObject({ quantity: 3, unitPrice: 40, extendedPrice: 120 });
    expect(bom.lines.find((line) => line.id === 'wire:18')?.hidden).toBe(true);
    const visibleTotal = bom.lines.filter((line) => !line.hidden).reduce((sum, line) => sum + line.extendedPrice, 0);
    expect(bom.summary.partsSubtotal).toBeCloseTo(visibleTotal);
  });
});
