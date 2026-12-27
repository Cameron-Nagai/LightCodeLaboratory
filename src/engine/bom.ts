import type { AccessoryProduct, Libraries, Project, WireGauge } from '../types/models';
import { formatWireGauge, metersToFeet } from './units';
import { lightingTitles, networkPowerLabel, pwmLoad } from './lighting';
import { barSettings, isBusBar } from './busBar';
import type { ControllerPlan } from './controllerPlan';
import type { StepDownPlan } from './stepDown';
import { F16V4_EXPANSION_PARTS, falconF16v4Layout } from './falconF16v4';
import type { DistroPlan, PsuGroupPlan, PsuInstancePlan, RunPowerPlan } from './powerPlan';
import { resolveEffectiveLedProduct, type RunLoad } from './load';

export interface BomLine {
  id: string;
  category: 'led' | 'power_supply' | 'distro' | 'controller' | 'wire' | 'fuse' | 'accessory' | 'custom';
  item: string;
  spec: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  extendedPrice: number;
  supplierLink?: string;
  notes?: string;
  hidden: boolean;
  sourceId?: string;
}

export interface BomCostSummary {
  partsSubtotal: number;
  markupAmount: number;
  laborCost: number;
  taxableSubtotal: number;
  taxAmount: number;
  grandTotal: number;
  depositAmount: number;
}

export interface BomResult {
  lines: BomLine[];
  summary: BomCostSummary;
}

// The existing labor line is billed to the customer. Until a separate cost
// rate is entered, assume break-even labor rather than treating it as free.
export function estimateProfit(project: Project, summary: BomCostSummary) {
  const costRate = project.laborCostRate ?? project.laborRate;
  const laborExpense = project.laborHours * costRate;
  const directCost = summary.partsSubtotal + laborExpense;
  const grossProfit = summary.taxableSubtotal - directCost;
  const margin = summary.taxableSubtotal > 0 ? grossProfit / summary.taxableSubtotal * 100 : undefined;
  return { costRate, laborExpense, directCost, grossProfit, margin };
}

export interface BomPlanInput {
  stepDownPlans?: StepDownPlan[];
  runLoads: RunLoad[];
  runPowerPlans: RunPowerPlan[];
  psuGroups: PsuGroupPlan[];
  distroPlans: DistroPlan[];
  psuInstancePlans: PsuInstancePlan[];
  controllerPlan: ControllerPlan;
}

function line(id: string, category: BomLine['category'], item: string, spec: string, quantity: number, unit: string, unitPrice: number, supplierLink?: string, notes?: string, sourceId?: string): BomLine {
  return { id, category, item, spec, quantity, unit, unitPrice, extendedPrice: quantity * unitPrice, supplierLink, notes, hidden: false, sourceId };
}

function accessoryQuantity(rule: AccessoryProduct['quantityRule'], multiplier: number, bases: Record<AccessoryProduct['quantityRule'], number>): number {
  return bases[rule] * multiplier;
}

/**
 * Generates the bill of materials. Per-meter LED products with a positive reelLengthMeters
 * are priced per actual foot at the reel price divided by the reel length unless the project
 * explicitly selects whole-reel pricing; discrete products are rounded up to whole
 * units. Wire lengths include the feed plus one lead (defaulting to feed length) per injection
 * point, multiplied by (1 + wireSlackFactor), then rounded up. Overrides are applied
 * by BOM line id; hidden lines remain visible for audit but are excluded from cost.
 */
export function calculateBom(project: Project, libraries: Libraries, plan: BomPlanInput): BomResult {
  const lines: BomLine[] = [];
  for (const module of project.lightingModules ?? []) {
    const id = `lighting:${module.id}`;
    if (module.kind === 'pwmLed') {
      const load = pwmLoad(module);
      lines.push(line(id, 'led', module.label, `PWM, ${module.ledsPerMeter} LEDs/m, ${module.wattsPerLed} W/LED`, load.meters, 'm', 0));
    } else {
      const spec = module.kind === 'showPc'
        ? `Show PC, ${module.artnetOut} Eth (Art-Net)`
        : module.kind === 'networkSwitch'
        ? `Network switch, Eth ${module.artnetIn} in / ${module.artnetOut} out`
        : `${lightingTitles[module.kind]}, DMX ${module.dmxIn} in / ${module.dmxOut} out, Art-Net ${module.artnetIn} in / ${module.artnetOut} out`;
      const power = module.kind === 'decoder' ? `, ${module.pwmOut} PWM, ${module.voltage} V`
        : module.acWatts || module.acVa ? `, ${networkPowerLabel(module)}` : '';
      lines.push(line(id, 'controller', module.label, spec + power, 1, 'each', 0));
    }
  }
  const includedCategories = new Set<AccessoryProduct['category']>(project.bomIncludedCategories ?? []);
  const ledById = new Map(libraries.leds.map((led) => [led.id, led]));
  const loadByRun = new Map(plan.runLoads.map((load) => [load.runId, load]));

  for (const run of project.runs) {
    const baseLed = ledById.get(run.ledProductId);
    const load = loadByRun.get(run.id);
    if (!baseLed || !load) continue;
    const led = resolveEffectiveLedProduct(run, baseLed);
    let quantity: number;
    let unit: string;
    let unitPrice = led.pricePerReelOrUnit;
    if (led.unitMode === 'per_meter') {
      if (led.reelLengthMeters > 0 && project.ledPricingMode !== 'reel') {
        const override = project.bomOverrides[`led:${run.id}`] ?? project.bomOverrides[led.id];
        quantity = metersToFeet(load.lengthMeters);
        unit = 'ft';
        unitPrice = (override?.unitPrice ?? led.pricePerReelOrUnit) / metersToFeet(led.reelLengthMeters);
      } else if (led.reelLengthMeters > 0) {
        quantity = Math.ceil(load.lengthMeters / led.reelLengthMeters);
        unit = 'reel';
      } else {
        quantity = Math.ceil(load.lengthMeters);
        unit = 'm';
      }
    } else {
      quantity = Math.ceil(load.pixels / led.pixelsPerUnit);
      unit = 'unit';
    }
    lines.push(line(`led:${run.id}`, 'led', led.name, `${led.chip} ${led.voltage}V — ${run.name}`, quantity, unit, unitPrice, led.supplierLink, led.notes, led.id));
  }

  const psuCounts = new Map<string, { quantity: number; supplierLink: string; name: string; spec: string; price: number }>();
  const addPsu = (psu: { id: string; supplierLink: string; name: string; modelNumber: string; voltage: number; wattage: number; price: number }, quantity: number) => {
    const existing = psuCounts.get(psu.id);
    if (existing) existing.quantity += quantity;
    else psuCounts.set(psu.id, { quantity, supplierLink: psu.supplierLink, name: psu.name, spec: `${psu.modelNumber} ${psu.voltage}V ${psu.wattage}W`, price: psu.price });
  };
  for (const group of plan.psuGroups) {
    if (group.powerSupply) addPsu(group.powerSupply, group.count);
  }
  for (const instancePlan of plan.psuInstancePlans) {
    if (instancePlan.product) addPsu(instancePlan.product, 1);
  }
  for (const distroPlan of plan.distroPlans) {
    // Instance-fed distros draw from a supply already counted as a project PSU instance.
    if (!distroPlan.powerSupply || distroPlan.distro.psuInstanceId) continue;
    addPsu(distroPlan.powerSupply, 1);
  }
  for (const [id, psu] of psuCounts) {
    lines.push(line(`psu:${id}`, 'power_supply', psu.name, psu.spec, psu.quantity, 'each', psu.price, psu.supplierLink, undefined, id));
  }

  const converters = plan.stepDownPlans?.filter(stage => stage.automatic);
  const settings = project.assumptions.autoStepDown;
  if (settings && converters?.length) {
    const spec = `${settings.inputVoltage}V to ${settings.outputVoltage}V, ${settings.ratedOutputWatts}W`;
    lines.push(line(`auto-step-down:${spec}`, 'distro', 'DC step-down converter', spec, converters.length, 'each', 0, undefined, 'Price not included; verify converter rating and efficiency.'));
  }
  const distroCounts = new Map<string, number>();
  for (const distroPlan of plan.distroPlans) {
    if (distroPlan.product && isBusBar(distroPlan.distro.distroLibraryId)) {
      const bar = barSettings(distroPlan.distro);
      const spec = `${bar.terminals} terminals, ${bar.maxVoltage} V DC max, ${bar.continuousAmps} A, ${bar.terminalAmps} A/branch${bar.ratedWatts ? `, ${bar.ratedWatts} W` : ''}`;
      lines.push(line(`bus:${distroPlan.distro.id}`, 'distro', distroPlan.product.name, spec, 1, 'each', 0, undefined, distroPlan.product.notes));
      continue;
    }
    if (distroPlan.product) distroCounts.set(distroPlan.product.id, (distroCounts.get(distroPlan.product.id) ?? 0) + 1);
  }
  for (const [id, quantity] of distroCounts) {
    const distro = libraries.distros.find((candidate) => candidate.id === id);
    if (distro) lines.push(line(`distro:${id}`, 'distro', distro.name, `${distro.outputCount} fused outputs · ${distro.continuousAmps}A max · ${distro.supportedVoltages.join('/') }V`, quantity, 'each', distro.price, distro.supplierLink, distro.notes, distro.id));
  }

  const controllerCounts = new Map<string, number>();
  for (const instance of project.controllers) controllerCounts.set(instance.controllerLibraryId, (controllerCounts.get(instance.controllerLibraryId) ?? 0) + 1);
  for (const [id, quantity] of controllerCounts) {
    const controller = libraries.controllers.find((candidate) => candidate.id === id);
    if (controller) {
      const expanded = controller.supportsExpandedMode && project.controllers.some((instance) => instance.controllerLibraryId === id && instance.expandedMode);
      const dataPorts = expanded ? controller.ports * 2 : controller.ports;
      const powerCount = controller.pixelPower?.outputs ?? 0;
      const topology = controller.longRange && powerCount === 0 ? 'receiver-only transmitter' : powerCount > 0 ? `${powerCount} powered outputs` : 'data-only outputs';
      lines.push(line(`controller:${id}`, 'controller', controller.name, `${dataPorts} data ports${expanded ? ' (expanded mode)' : ''} · ${topology}`, quantity, 'each', controller.price, controller.supplierLink, controller.notes, id));
    }
  }

  // Falcon F16v4 physical expansion boards implied by each instance's Board Configuration.
  const expansionCounts = new Map<keyof typeof F16V4_EXPANSION_PARTS, number>();
  for (const instance of project.controllers) {
    const product = libraries.controllers.find((candidate) => candidate.id === instance.controllerLibraryId);
    for (const kind of falconF16v4Layout(product, instance)?.expansions ?? []) {
      expansionCounts.set(kind, (expansionCounts.get(kind) ?? 0) + 1);
    }
  }
  for (const [kind, quantity] of expansionCounts) {
    const part = F16V4_EXPANSION_PARTS[kind];
    lines.push(line(`controller:${part.id}`, 'controller', part.name, part.spec, quantity, 'each', part.price, part.supplierLink, part.notes, part.id));
  }

  const receiverCounts = new Map<string, number>();
  for (const receiverPlan of plan.controllerPlan.receiverPlans) {
    for (const selection of receiverPlan.selections) receiverCounts.set(selection.receiver.id, (receiverCounts.get(selection.receiver.id) ?? 0) + selection.quantity);
  }
  for (const [id, quantity] of receiverCounts) {
    const receiver = libraries.receivers.find((candidate) => candidate.id === id);
    if (receiver) lines.push(line(`receiver:${id}`, 'controller', receiver.name, 'Long-range receiver (output count depends on sender mode)', quantity, 'each', receiver.price, receiver.supplierLink, receiver.notes, receiver.id));
  }

  const powerByRun = new Map(plan.runPowerPlans.map((power) => [power.runId, power]));
  const wireByGauge = new Map<WireGauge, number>();
  const fuseCounts = new Map<number, number>();
  const addFeed = (awg: WireGauge, meters: number, rating: number) => {
    const withSlack = meters * (1 + project.assumptions.wireSlackFactor);
    wireByGauge.set(awg, (wireByGauge.get(awg) ?? 0) + withSlack);
    fuseCounts.set(rating, (fuseCounts.get(rating) ?? 0) + 1);
  };
  let injectionTotal = 0;
  for (const run of project.runs) {
    const power = powerByRun.get(run.id);
    if (!power || power.noFeed || power.circuitWarning || run.powerDisconnected) continue;
    addFeed(power.recommendedWire.awg, run.feedWireLengthMeters, power.fuse.recommendedAmps);
    if (power.circuit) {
      for (const feed of Object.values(power.circuit.injections)) {
        addFeed(feed.wire.awg, feed.lengthMeters, feed.fuse.recommendedAmps);
        injectionTotal++;
      }
    } else {
      for (const key of power.injection.pointKeys) {
        addFeed(power.recommendedWire.awg, run.injectionLengthsMeters?.[key] ?? run.feedWireLengthMeters, power.fuse.recommendedAmps);
        injectionTotal++;
      }
    }
  }

  if (includedCategories.has('wire')) for (const [awg, meters] of wireByGauge) {
    const wireAccessory = libraries.accessories.find((accessory) => accessory.category === 'wire' && accessory.awg === awg);
    const quantity = wireAccessory?.unit === 'ft' ? Math.ceil(metersToFeet(meters)) : Math.ceil(meters);
    const unit = wireAccessory?.unit === 'ft' ? 'ft' : 'm';
    const label = formatWireGauge(awg);
    lines.push(line(`wire:${awg}`, 'wire', wireAccessory?.name ?? `${label} wire`, `${label} feed/injection wire`, quantity, unit, wireAccessory?.price ?? 0, wireAccessory?.supplierLink, wireAccessory?.notes, wireAccessory?.id));
  }

  const fuseAccessory = libraries.accessories.find((accessory) => accessory.category === 'fuse');
  if (includedCategories.has('fuse')) for (const [rating, quantity] of fuseCounts) {
    lines.push(line(`fuse:${rating}`, 'fuse', fuseAccessory?.name ?? `${rating}A fuse`, `${rating} A fuse`, quantity, 'each', fuseAccessory?.price ?? 0, fuseAccessory?.supplierLink, fuseAccessory?.notes, fuseAccessory?.id));
  }

  const totalWireMeters = [...wireByGauge.values()].reduce((sum, value) => sum + value, 0);
  const controllerTotal = [...controllerCounts.values()].reduce((sum, value) => sum + value, 0);
  const psuTotal = plan.psuGroups.reduce((sum, group) => sum + group.count, 0)
    + plan.psuInstancePlans.filter((instancePlan) => instancePlan.product).length
    + plan.distroPlans.filter((distroPlan) => distroPlan.powerSupply && !distroPlan.distro.psuInstanceId).length;
  const totalLedMeters = plan.runLoads.reduce((sum, load) => sum + load.lengthMeters, 0);
  const bases: Record<AccessoryProduct['quantityRule'], number> = {
    per_run: project.runs.length,
    per_injection: injectionTotal,
    per_controller: controllerTotal,
    per_psu: psuTotal,
    per_meter: totalLedMeters,
    per_wire_length: totalWireMeters,
    manual: 1,
  };
  for (const accessory of libraries.accessories) {
    if (accessory.category === 'wire' || accessory.category === 'fuse') continue;
    if (!includedCategories.has(accessory.category)) continue;
    const quantity = Math.ceil(accessoryQuantity(accessory.quantityRule, accessory.quantityMultiplier, bases));
    if (quantity > 0) lines.push(line(`accessory:${accessory.id}`, 'accessory', accessory.name, accessory.spec, quantity, accessory.unit, accessory.price, accessory.supplierLink, accessory.notes, accessory.id));
  }

  for (const custom of project.customBomLines) {
    lines.push(line(`custom:${custom.id}`, 'custom', custom.item, custom.spec, custom.quantity, 'each', custom.unitPrice, custom.supplierLink, custom.notes, custom.id));
  }

  for (const bomLine of lines) {
    const override = project.bomOverrides[bomLine.id] ?? (bomLine.sourceId ? project.bomOverrides[bomLine.sourceId] : undefined);
    if (!override) continue;
    const byFoot = bomLine.category === 'led' && bomLine.unit === 'ft';
    bomLine.quantity = (byFoot ? override.quantityFeet : override.quantity) ?? bomLine.quantity;
    bomLine.unitPrice = (byFoot ? override.pricePerFoot : override.unitPrice) ?? bomLine.unitPrice;
    if (override.notes !== undefined) bomLine.notes = override.notes;
    if (override.supplierLink !== undefined) bomLine.supplierLink = override.supplierLink;
    bomLine.hidden = override.hidden ?? false;
    bomLine.extendedPrice = bomLine.quantity * bomLine.unitPrice;
  }

  const partsSubtotal = lines.filter((bomLine) => !bomLine.hidden).reduce((sum, bomLine) => sum + bomLine.extendedPrice, 0);
  const markupAmount = partsSubtotal * (project.markupPercent / 100);
  const laborCost = project.laborHours * project.laborRate;
  const taxableSubtotal = partsSubtotal + markupAmount + laborCost;
  const taxAmount = taxableSubtotal * (project.taxPercent / 100);
  const grandTotal = taxableSubtotal + taxAmount;
  const depositAmount = grandTotal * ((project.depositPercent ?? 0) / 100);

  // Sort only after totaling. Missing IDs are harmless; new materials keep
  // their generated order at the end until the user moves them.
  const order = project.bomLineOrder;
  if (order?.length) {
    const position = new Map(order.map((id, index) => [id, index]));
    lines.sort((a, b) => (position.get(a.id) ?? order.length) - (position.get(b.id) ?? order.length));
  }

  return {
    lines,
    summary: { partsSubtotal, markupAmount, laborCost, taxableSubtotal, taxAmount, grandTotal, depositAmount },
  };
}
