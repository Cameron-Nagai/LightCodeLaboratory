import type { Libraries, Project, ValidationIssue, Voltage } from '../types/models';
import { autoPsuScope } from './autoPsu';
import { DEFAULT_ASSUMPTIONS, PIXEL_WATTAGE_PRESETS } from './constants';
import type { ProjectPlan } from './index';
import { resolveEffectiveLedProduct } from './load';
import { manualInjectionPixel } from './powerPlan';
import { configuredMainSource } from './mains';
import { falconF16v4Layout } from './falconF16v4';
import { chainSlotCapacity, chainSlotsUsed, compatibleReceivers, controllerMaxPixelsPerPort, controllerOutputs, isChainSender, senderPortNumbers, usesT8LimitedPinout } from './receivers';
import { receiverPowerSpec } from './receiverPower';
import { canLink } from './runChains';
import { metersToFeet } from './units';

function issue(severity: ValidationIssue['severity'], code: string, message: string, suggestedFix?: string, ids: Partial<Pick<ValidationIssue, 'runId' | 'controllerId' | 'psuId' | 'distroId' | 'stepDownId' | 'port'>> = {}): ValidationIssue {
  return { severity, code, message, suggestedFix, ...ids };
}

/** Cross-checks source inputs and calculated plans, returning actionable issues instead of clamping unsafe values. */
export function validateProjectPlan(project: Project, libraries: Libraries, plan: ProjectPlan): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const ledById = new Map(libraries.leds.map((led) => [led.id, led]));
  const controllerById = new Map(libraries.controllers.map((controller) => [controller.id, controller]));
  const projectDistroIds = new Set(project.distros.map((distro) => distro.id));
  const projectPsuIds = new Set(project.psus.map((psu) => psu.id));
  const loadByRun = new Map(plan.runLoads.map((load) => [load.runId, load]));
  const powerByRun = new Map(plan.powerPlan.runPowerPlans.map((power) => [power.runId, power]));
  const patchByRun = new Map(plan.dataPlan.patchTable.map((patch) => [patch.runId, patch]));
  const injectionFeedRunIds = new Set([
    ...plan.powerPlan.psuGroups.flatMap((group) => group.runIds),
    ...plan.powerPlan.psuInstancePlans.flatMap((supply) => supply.directRunIds),
    ...plan.powerPlan.stepDownPlans.flatMap((stepDown) => stepDown.runIds.filter((id) => !stepDown.incompatibleRunIds.includes(id))),
    ...plan.powerPlan.distroPlans.flatMap((distro) => distro.outputAssignments.flatMap((output) => output.kind === 'injection' && output.runId ? [output.runId] : [])),
  ]);
  const chainedSecondaryRunIds = new Set(plan.dataPlan.portUsage.flatMap((usage) => usage.runIds.slice(1)));
  const effectiveControllerById = new Map(project.controllers.map((controller) => [controller.id, controller]));
  const dataWarnMeters = project.assumptions.dataLineWarningLengthMeters ?? DEFAULT_ASSUMPTIONS.dataLineWarningLengthMeters ?? 3.6576;
  const dataMaxMeters = project.assumptions.dataLineMaxLengthMeters ?? DEFAULT_ASSUMPTIONS.dataLineMaxLengthMeters ?? 4.8768;
  const DATA_LENGTH_EPS = 1e-4;
  for (const feed of plan.powerPlan.mains.feeds) {
    if (configuredMainSource(project, feed) === 'off') {
      issues.push(issue('error', 'disconnected-mains', `${feed.label} has no mains cable.`, 'Reconnect AC mains in the wiring editor.'));
    }
  }

  for (const { runId, reason } of plan.powerPlan.autoDistroFallbacks) {
    const run = project.runs.find((candidate) => candidate.id === runId);
    const detail = reason === 'no-compatible-model' ? 'no distribution board supports this voltage' : 'its run or power chain cannot fit on one board';
    issues.push(issue('warning', 'automatic-distro-direct-feed', `Run "${run?.name ?? runId}" stays on its automatic PSU directly: ${detail}.`, 'Choose a compatible board with enough capacity, or wire this load manually.', { runId }));
  }

  for (const run of project.runs) {
    if (run.powerDisconnected) {
      issues.push(issue('error', 'disconnected-power', `Run "${run.name}" has no power feed.`, 'Connect a power source or restore automatic grouping.', { runId: run.id }));
    }
    if (run.omittedInjectionPixels?.length) {
      issues.push(issue('warning', 'removed-injection', `Run "${run.name}" has manually removed injection feeds.`, 'Review voltage drop or restore the feeds in the wiring editor.', { runId: run.id }));
    }
    const baseLed = ledById.get(run.ledProductId);
    if (!baseLed) {
      issues.push(issue('error', 'missing-led-product', `Run "${run.name}" references missing LED product ${run.ledProductId}.`, 'Select a library LED product or create the missing custom product.', { runId: run.id }));
      continue;
    }
    const led = resolveEffectiveLedProduct(run, baseLed);
    for (const key of ['powerFromRunId', 'dataFromRunId'] as const) {
      const sourceId = run[key];
      if (!sourceId) continue;
      const kind = key === 'powerFromRunId' ? 'power' : 'data';
      const source = project.runs.find((candidate) => candidate.id === sourceId);
      const conflict = key === 'powerFromRunId'
        ? Boolean(run.powerDisconnected || run.psuInstanceId || run.distroInstanceId || run.powerStepDownId)
        : Boolean(run.dataDisconnected || run.controllerInstanceId);
      if (!source) {
        issues.push(issue('error', `missing-${kind}-chain-source`, `Run "${run.name}" references a missing upstream ${kind} run.`, 'Choose an existing upstream run or use direct settings.', { runId: run.id }));
      } else if (!canLink(project.runs, sourceId, run.id, key)) {
        issues.push(issue('error', `invalid-${kind}-chain`, `Run "${run.name}" has a cyclic or conflicting ${kind} chain link.`, `Keep each ${kind} chain linear with only one downstream run per output.`, { runId: run.id }));
      } else if (conflict) {
        issues.push(issue('error', `conflicting-${kind}-chain`, `Run "${run.name}" mixes a ${kind} chain input with direct ${kind} settings.`, 'Use either the upstream run or direct settings, not both.', { runId: run.id }));
      } else if (key === 'powerFromRunId') {
        const sourceBaseLed = ledById.get(source.ledProductId);
        const sourceLed = sourceBaseLed ? resolveEffectiveLedProduct(source, sourceBaseLed) : undefined;
        if (sourceLed && sourceLed.voltage !== led.voltage) {
          issues.push(issue('error', 'power-chain-voltage-mismatch', `Run "${run.name}" chains ${led.voltage}V power from ${sourceLed.voltage}V run "${source.name}".`, 'Chain power only between runs with the same effective voltage.', { runId: run.id }));
        } else {
          issues.push(issue('warning', 'power-chain-pass-through-unrated', `Run "${run.name}" receives power through strip pass-through wiring; connector and copper pass-through ratings are not checked.`, 'Verify the strip and connectors are rated for the cumulative downstream current.', { runId: run.id }));
        }
      }
    }
    const load = loadByRun.get(run.id);
    if (load && run.manualInjectionPositionsMeters?.length) {
      const pixels = run.manualInjectionPositionsMeters.map((meters) => manualInjectionPixel(meters, load));
      const validPixels = pixels.filter((pixel): pixel is number => pixel !== undefined);
      if (pixels.length !== validPixels.length) {
        issues.push(issue('warning', 'manual-injection-outside-run', `Run "${run.name}" has a manual injection point outside its length.`, 'Move or remove the point under Wiring & Injection.', { runId: run.id }));
      }
      if (new Set(validPixels).size < validPixels.length) {
        issues.push(issue('warning', 'duplicate-manual-injection', `Run "${run.name}" has multiple manual injection points at the same pixel.`, 'Review the distances under Wiring & Injection.', { runId: run.id }));
      }
      if (!injectionFeedRunIds.has(run.id) && validPixels.length) {
        issues.push(issue('warning', 'manual-injection-unwired', `Run "${run.name}" has manual injection points without a power feed.`, 'Assign a PSU or distribution board if these taps should be wired in the plan.', { runId: run.id }));
      }
    }
    if (!load || load.pixels <= 0) {
      issues.push(issue('error', 'empty-run', `Run "${run.name}" has no pixels.`, 'Enter a positive length or pixel count.', { runId: run.id }));
    }
    if (run.brightnessCapPercent > 100) {
      issues.push(issue('warning', 'brightness-over-100', `Run "${run.name}" brightness cap is ${run.brightnessCapPercent}%.`, 'Use 100% or lower unless the extra value is intentional.', { runId: run.id }));
    }
    if (run.wattageMode === 'custom' && run.customWattsPerPixel === undefined) {
      issues.push(issue('warning', 'missing-custom-wattage', `Run "${run.name}" uses custom wattage but no custom watts-per-pixel value.`, 'Enter a measured custom watts-per-pixel value or choose another wattage mode.', { runId: run.id }));
    }
    if (run.wattageMode === 'preset') {
      const presetId = run.wattagePresetId ?? led.wattagePresetId;
      if (!presetId || !PIXEL_WATTAGE_PRESETS[presetId]) {
        issues.push(issue('warning', 'missing-wattage-preset', `Run "${run.name}" uses an unknown wattage preset.`, 'Choose a valid preset or use product default/custom wattage.', { runId: run.id }));
      }
    }
    if (run.distroInstanceId && !projectDistroIds.has(run.distroInstanceId)) {
      issues.push(issue('error', 'missing-distro-instance', `Run "${run.name}" references missing power distro ${run.distroInstanceId}.`, 'Reassign the run to an existing distro or clear the distro assignment.', { runId: run.id, distroId: run.distroInstanceId }));
    }
    if (run.psuInstanceId && !projectPsuIds.has(run.psuInstanceId)) {
      issues.push(issue('error', 'missing-psu-instance', `Run "${run.name}" references missing power supply instance ${run.psuInstanceId}.`, 'Reassign the run to an existing power supply or clear the assignment.', { runId: run.id, psuId: run.psuInstanceId }));
    }
    if (run.psuInstanceId && projectPsuIds.has(run.psuInstanceId) && run.distroInstanceId && projectDistroIds.has(run.distroInstanceId)) {
      issues.push(issue('error', 'conflicting-power-assignment', `Run "${run.name}" is assigned to both a power supply and a power distro.`, 'Power the run either directly from the supply or through the distro, not both.', { runId: run.id, psuId: run.psuInstanceId, distroId: run.distroInstanceId }));
    }
    if (run.powerStepDownId) {
      if (!(project.stepDowns ?? []).some((stepDown) => stepDown.id === run.powerStepDownId)) {
        issues.push(issue('error', 'missing-step-down', `Run "${run.name}" references a missing step-down converter.`, 'Reassign the run to an existing converter or choose another power source.', { runId: run.id, stepDownId: run.powerStepDownId }));
      }
      if (run.powerFromRunId || run.psuInstanceId || run.distroInstanceId || run.powerReceiverId || run.powerControllerId || run.powerDisconnected) {
        issues.push(issue('error', 'conflicting-step-down-power', `Run "${run.name}" mixes a step-down converter feed with another power source.`, 'Use either the converter output or the other power source, not both.', { runId: run.id, stepDownId: run.powerStepDownId }));
      }
    }
    if (!run.powerDisconnected && !run.powerFromRunId && !run.psuInstanceId && !run.distroInstanceId && !run.powerReceiverId && !run.powerControllerId && !run.powerStepDownId && project.assumptions.autoPsuEnabled === false) {
      issues.push(issue('error', 'unassigned-run-power', `Run "${run.name}" has no power source and automatic PSU sizing is off.`, 'Assign a power supply or distribution board manually, or enable automatic PSUs in Project Setup.', { runId: run.id }));
    }

    const power = powerByRun.get(run.id);
    if (power) {
      if (power.voltageDrop.exceedsLimit) {
        issues.push(issue('error', 'voltage-drop', `Run "${run.name}" voltage drop is ${power.voltageDrop.totalDropVolts.toFixed(2)}V, above its ${power.voltageDrop.limitVolts.toFixed(2)}V budget.`, 'Shorten the run, increase wire size, change feed position, or add power injection.', { runId: run.id }));
      }
      if (power.recommendedWire.exceedsMaxGauge) {
        issues.push(issue('error', 'wire-gauge-capacity', `Run "${run.name}" requires more capacity than 8 AWG can provide.`, 'Split the load across more feeds or reduce the run current.', { runId: run.id }));
      }
      if (power.fuse.exceedsWireAmpacity) {
        issues.push(issue('error', 'fuse-exceeds-wire-ampacity', `Run "${run.name}" fuse rating ${power.fuse.recommendedAmps}A exceeds the selected wire ampacity.`, 'Use larger wire or split the circuit so the fuse protects the wire.', { runId: run.id }));
      }
      if (power.injection.modeUsed === 'custom_interval' && power.injection.intervalMeters <= 0) {
        issues.push(issue('error', 'invalid-injection-interval', `Run "${run.name}" has no usable custom injection interval.`, 'Set a positive custom interval in pixels or metres.', { runId: run.id }));
      }
      if (power.injection.feedDropExceedsBudget) {
        issues.push(issue('error', 'feed-drop-exceeds-budget', `Run "${run.name}" feed-wire drop alone exceeds the total voltage-drop budget.`, 'Shorten the feed wire or use a larger conductor before evaluating injection.', { runId: run.id }));
      }
    }

    const patch = patchByRun.get(run.id);
    const controller = patch?.controllerId ? effectiveControllerById.get(patch.controllerId) : undefined;
    const controllerProduct = controller ? controllerById.get(controller.controllerLibraryId) : undefined;
    const isLongRange = Boolean(controllerProduct?.longRange);
    let effectiveDataMeters: number | undefined;
    if (run.dataWireLengthMeters !== undefined) effectiveDataMeters = run.dataWireLengthMeters;
    else if (!chainedSecondaryRunIds.has(run.id) && !isLongRange) effectiveDataMeters = run.feedWireLengthMeters;
    if (effectiveDataMeters !== undefined && dataMaxMeters > 0 && effectiveDataMeters >= dataMaxMeters - DATA_LENGTH_EPS) {
      issues.push(issue('error', 'data-line-length-exceeded', `Run "${run.name}" data line length (${metersToFeet(effectiveDataMeters).toFixed(1)} ft / ${effectiveDataMeters.toFixed(1)} m) is at or above the ${metersToFeet(dataMaxMeters).toFixed(1)} ft (${dataMaxMeters.toFixed(1)} m) max data run limit.`, 'Move the controller closer, add a data booster / null pixel (F-Amp), or switch to a long-range differential receiver.', { runId: run.id }));
    } else if (effectiveDataMeters !== undefined && dataWarnMeters > 0 && effectiveDataMeters >= dataWarnMeters - DATA_LENGTH_EPS) {
      issues.push(issue('warning', 'data-line-length-warning', `Run "${run.name}" data line length (${metersToFeet(effectiveDataMeters).toFixed(1)} ft / ${effectiveDataMeters.toFixed(1)} m) is at or above the ${metersToFeet(dataWarnMeters).toFixed(1)} ft (${dataWarnMeters.toFixed(1)} m) warning threshold.`, 'Consider a data booster / null pixel (F-Amp) or shorter data lead to prevent flickering.', { runId: run.id }));
    }
  }

  for (const stepDownPlan of plan.powerPlan.stepDownPlans) {
    const { stepDown } = stepDownPlan;
    const hasRuns = stepDownPlan.runIds.length > 0;
    if (stepDownPlan.sourceVoltage === undefined && (stepDown.psuInstanceId || hasRuns)) {
      issues.push(issue('error', 'step-down-input-missing', `Step Down "${stepDown.label}" has no connected input power supply.`, 'Connect exactly one 24V or 48V project power supply to the converter input.', { stepDownId: stepDown.id }));
    }
    if (stepDownPlan.sourceVoltage !== undefined && stepDownPlan.sourceVoltage !== 24 && stepDownPlan.sourceVoltage !== 48) {
      issues.push(issue('error', 'step-down-input-voltage', `Step Down "${stepDown.label}" is connected to a ${stepDownPlan.sourceVoltage}V supply; its input must be 24V or 48V.`, 'Use one 24V or 48V project supply for the converter input.', { stepDownId: stepDown.id, psuId: stepDown.psuInstanceId }));
    }
    if (stepDownPlan.inputAmps !== undefined && hasRuns) {
      const feed = plan.powerPlan.mains.feeds.find((candidate) => candidate.key === `instance:${stepDown.psuInstanceId}` && candidate.mainId);
      if (!feed) {
        issues.push(issue('error', 'step-down-input-unpowered', `Step Down "${stepDown.label}" input supply has no AC mains feed.`, 'Reconnect AC mains to the feeding power supply in the wiring editor.', { stepDownId: stepDown.id, psuId: stepDown.psuInstanceId }));
      }
    }
    for (const runId of stepDownPlan.incompatibleRunIds) {
      const run = project.runs.find((candidate) => candidate.id === runId);
      issues.push(issue('error', 'step-down-output-voltage', `Run "${run?.name ?? runId}" is not a 12V run; Step Down "${stepDown.label}" provides a fixed 12V output.`, 'Use 12V runs on the converter output or power this run from a matching-voltage source.', { runId, stepDownId: stepDown.id }));
    }
    if (stepDownPlan.overloaded) {
      issues.push(issue('error', 'step-down-overload', `Step Down "${stepDown.label}" output demand is ${stepDownPlan.outputWatts.toFixed(1)}W, above its ${stepDown.ratedOutputWatts}W continuous rating.`, 'Split the output load across more converters or select an appropriately rated converter using the datasheet continuous rating.', { stepDownId: stepDown.id }));
    }
  }

  for (const instance of project.controllers) {
    const instanceProduct = controllerById.get(instance.controllerLibraryId);
    const acPowered = Boolean(instanceProduct?.acInput);
    if (!acPowered && instance.powerPsuInstanceId && !projectPsuIds.has(instance.powerPsuInstanceId)) {
      issues.push(issue('error', 'missing-controller-power-psu', `Controller "${instance.label}" references missing power supply ${instance.powerPsuInstanceId} for controller power.`, 'Select an existing project power supply or clear the controller power assignment.', { controllerId: instance.id, psuId: instance.powerPsuInstanceId }));
    }
    if (!acPowered && instance.powerDistroInstanceId && !projectDistroIds.has(instance.powerDistroInstanceId)) {
      issues.push(issue('error', 'missing-controller-power-distro', `Controller "${instance.label}" references missing power distro ${instance.powerDistroInstanceId} for controller power.`, 'Select an existing project power distro or clear the controller power assignment.', { controllerId: instance.id, distroId: instance.powerDistroInstanceId }));
    }
    if (!acPowered && instance.powerPsuInstanceId && instance.powerDistroInstanceId) {
      issues.push(issue('error', 'conflicting-controller-power', `Controller "${instance.label}" is assigned power from both a power supply and a power distro.`, 'Power the controller from either the supply or the distro, not both.', { controllerId: instance.id, psuId: instance.powerPsuInstanceId, distroId: instance.powerDistroInstanceId }));
    }

    const product = controllerById.get(instance.controllerLibraryId);
    if (!product) {
      issues.push(issue('error', 'missing-controller-product', `Controller "${instance.label}" references missing library product ${instance.controllerLibraryId}.`, 'Select a valid controller product.', { controllerId: instance.id }));
      continue;
    }
    if (!product.protocolsSupported.includes(instance.protocol)) {
      const standalone = product.protocolsSupported.length === 0;
      issues.push(issue('error', 'unsupported-controller-protocol',
        standalone
          ? `Controller "${instance.label}" is a standalone/local-control device with no network input protocol, so it cannot receive ${instance.protocol} data.`
          : `Controller "${instance.label}" does not list support for ${instance.protocol}.`,
        standalone ? 'Use a network-capable controller for runs fed from the data plan.' : 'Choose a supported protocol or a different controller.',
        { controllerId: instance.id }));
    }

    let supplyVoltage: Voltage | undefined;
    if (instance.powerPsuInstanceId) {
      supplyVoltage = plan.powerPlan.psuInstancePlans.find((candidate) => candidate.psu.id === instance.powerPsuInstanceId)?.product?.voltage;
    } else if (instance.powerDistroInstanceId) {
      const distroPlan = plan.powerPlan.distroPlans.find((candidate) => candidate.distro.id === instance.powerDistroInstanceId);
      supplyVoltage = distroPlan?.powerSupply?.voltage ?? distroPlan?.voltage
        ?? plan.powerPlan.psuGroups.find((group) => group.fedDistroIds.includes(instance.powerDistroInstanceId!))?.voltage;
    } else if (!instance.powerDisconnected) {
      const group = plan.powerPlan.psuGroups.find((candidate) => candidate.poweredControllerIds.includes(instance.id));
      supplyVoltage = group?.voltage ?? group?.powerSupply?.voltage;
      if (instance.autoSupply && group && instance.autoSupply.voltage !== group.voltage) {
        issues.push(issue('error', 'controller-auto-supply-voltage-mismatch', `Controller "${instance.label}" is bound to a ${instance.autoSupply.voltage}V automatic supply group that is now ${group.voltage === undefined ? 'mixed or unresolved' : `${group.voltage}V`}.`, 'Reconnect the controller to a compatible automatic supply group.', { controllerId: instance.id }));
      }
    }
    const autoPsuOff = project.assumptions.autoPsuEnabled === false;
    if (!acPowered && !instance.powerPsuInstanceId && !instance.powerDistroInstanceId && !instance.powerDisconnected && autoPsuOff) {
      issues.push(issue('warning', 'controller-power-unassigned', `Controller "${instance.label}" has no explicit power feed and automatic PSUs are off.`, 'Assign a power supply or distribution board manually, or enable automatic PSUs.', { controllerId: instance.id }));
    }
    if (!acPowered && !instance.powerPsuInstanceId && !instance.powerDistroInstanceId && !instance.powerDisconnected && !autoPsuOff && product.outputVoltages.length === 0) {
      issues.push(issue('warning', 'controller-power-voltages-unknown', `Controller "${instance.label}" does not specify supported input voltages, so it cannot be automatically assigned to a supply group.`, 'Update the controller product with supported input voltages or assign its power source manually.', { controllerId: instance.id }));
    }
    if (!acPowered && supplyVoltage !== undefined && product.outputVoltages.length > 0 && !product.outputVoltages.includes(supplyVoltage)) {
      issues.push(issue('warning', 'controller-power-voltage-mismatch', `Controller "${instance.label}" is powered from a ${supplyVoltage}V source but only supports ${product.outputVoltages.join('/')}V input.`, 'Choose a power source whose voltage is supported by the controller.', { controllerId: instance.id, psuId: instance.powerPsuInstanceId, distroId: instance.powerDistroInstanceId }));
    }
    if (acPowered && (instance.powerPsuInstanceId || instance.powerDistroInstanceId || instance.autoSupply || instance.powerDisconnected)) {
      issues.push(issue('warning', 'controller-power-ac-dc-assignment', `Controller "${instance.label}" is AC mains powered, but obsolete DC power/disconnect settings are still saved on it.`, 'Use the AC mains source control; clear the obsolete DC power assignment.', { controllerId: instance.id, psuId: instance.powerPsuInstanceId, distroId: instance.powerDistroInstanceId }));
    }

    if (product.longRange) {
      const boards = instance.receivers ?? [];
      const compatibleIds = new Set(compatibleReceivers(product, instance, libraries).map((receiver) => receiver.id));
      if (controllerOutputs(instance, libraries).length === 0) {
        issues.push(issue('warning', 'sender-without-receiver', `Long-range sender "${instance.label}" has no usable receiver outputs, so it cannot drive any pixel runs.`, 'Add a compatible receiver board and connect it to an RJ45 output.', { controllerId: instance.id }));
      }
      const claimedPorts = new Map<number, string>();
      for (const board of boards) {
        const receiverProduct = libraries.receivers.find((candidate) => candidate.id === board.receiverProductId);
        if (!receiverProduct) {
          issues.push(issue('error', 'receiver-missing-product', `Receiver "${board.label}" on "${instance.label}" references missing library product ${board.receiverProductId}.`, 'Select a valid receiver product for this board.', { controllerId: instance.id }));
        } else if (!compatibleIds.has(board.receiverProductId)) {
          issues.push(issue('error', 'receiver-incompatible', `Receiver "${board.label}" (${receiverProduct.name}) is not compatible with "${instance.label}" in its current mode.`, 'Choose a compatible receiver model or change the sender mode.', { controllerId: instance.id }));
        } else if (usesT8LimitedPinout(product, instance, board.receiverProductId)) {
          issues.push(issue('warning', 'receiver-limited-pinout', `Receiver "${board.label}" (R1F-S) on "${instance.label}" uses the limited pinout: 2 data-only outputs, no clock.`, 'Two data-only runs only. Use the expanded pinout with sender Expanded Mode OFF.', { controllerId: instance.id }));
        }
        if (board.senderPort !== undefined) {
          const senderPorts = senderPortNumbers(product, instance);
          const f16 = falconF16v4Layout(product, instance);
          if (!Number.isInteger(board.senderPort) || !senderPorts.includes(board.senderPort)) {
            const message = f16
              ? `Receiver "${board.label}" is connected to RJ45 ${board.senderPort}, which is not active in the selected Board Configuration of "${instance.label}".`
              : `Receiver "${board.label}" is connected to RJ45 ${board.senderPort}, outside the 1–${senderPorts.length} range of "${instance.label}".`;
            issues.push(issue('error', 'receiver-port-out-of-range', message, 'Move the board to a valid RJ45 output.', { controllerId: instance.id, port: board.senderPort }));
          } else if (!isChainSender(product) && claimedPorts.has(board.senderPort)) {
            issues.push(issue('error', 'receiver-duplicate-port', `Receivers "${claimedPorts.get(board.senderPort)}" and "${board.label}" are both connected to RJ45 ${board.senderPort} on "${instance.label}".`, 'Move one of the boards to a free RJ45 output.', { controllerId: instance.id, port: board.senderPort }));
          } else {
            claimedPorts.set(board.senderPort, board.label);
          }
        } else {
          issues.push(issue('warning', 'receiver-disconnected', `Receiver "${board.label}" on "${instance.label}" is not connected to an RJ45 output.`, 'Connect the board to an RJ45 output or delete it.', { controllerId: instance.id }));
        }
      }
      if (isChainSender(product)) {
        // Chain slot capacity: the slots consumed by all boards on a chain must fit the
        // generation limit (v4/v5: 6). Boards in an overfull chain physically cannot all
        // be addressed, no matter how the chain is cabled.
        for (const chain of senderPortNumbers(product, instance)) {
          const chainBoards = boards.filter((board) => board.senderPort === chain);
          if (chainBoards.length === 0) continue;
          const slotsUsed = chainSlotsUsed(instance, chain, libraries);
          const capacity = chainSlotCapacity(product);
          if (slotsUsed > capacity) {
            const names = chainBoards.map((board) => board.label).join(', ');
            issues.push(issue('error', 'receiver-chain-overloaded', `Chain ${chain} on "${instance.label}" uses ${slotsUsed} of ${capacity} receiver slots (${names}).`, 'Split boards across more chains or use receivers that consume fewer slots (an SRx1 takes 1 slot, an SRx2 takes 2, an SRx4 takes 4).', { controllerId: instance.id, port: chain }));
          }
        }
        // Shared pixel budget: generic chain senders share one budget per RJ45 chain;
        // the F16v4 shares one budget per numbered firmware port across that jack's A–F
        // receivers (manual 4.2.9.1.18) — independent lanes on the same jack do not share.
        const outputs = controllerOutputs(instance, libraries);
        const budgetByOutput = new Map(outputs.map((output) => [output.port, output.sharedPixelBudgetPort]));
        const totalsByBudget = new Map<number, number>();
        for (const usage of plan.dataPlan.portUsage) {
          if (usage.controllerId !== instance.id) continue;
          const key = budgetByOutput.get(usage.port);
          if (key !== undefined) totalsByBudget.set(key, (totalsByBudget.get(key) ?? 0) + usage.pixelCount);
        }
        const budget = controllerMaxPixelsPerPort(product, instance);
        const f16 = falconF16v4Layout(product, instance);
        for (const [key, pixels] of totalsByBudget) {
          if (pixels <= budget) continue;
          if (f16) {
            issues.push(issue('error', 'receiver-chain-pixel-overload', `Differential pixel port ${key} on "${instance.label}" carries ${pixels} pixels across its SmartReceivers, above its ${budget}-pixel budget.`, 'Move runs to a different numbered pixel port; the A–F outputs for this port share its budget.', { controllerId: instance.id, port: key }));
          } else {
            issues.push(issue('error', 'receiver-chain-pixel-overload', `Chain ${key} on "${instance.label}" carries ${pixels} pixels across its receivers, above the ${budget}-pixel budget of the controller port feeding it.`, 'Move runs to another chain or controller port — everything on a chain shares one port\'s pixel allotment.', { controllerId: instance.id, port: key }));
          }
        }
      }
    }
  }

  // Direct controller fused pixel-power validation. These boards do not convert voltage:
  // the resolved input source must exactly match the load voltage, and expanded DATA mode
  // never increases the physical power-output count.
  for (const controllerPlan of plan.powerPlan.controllerPlans) {
    const controller = controllerPlan.controller;
    const product = controllerById.get(controller.controllerLibraryId);
    const spec = controllerPlan.spec;
    if (controllerPlan.runIds.length === 0) continue;
    if (controllerPlan.mixedVoltage) {
      issues.push(issue('error', 'controller-power-mixed-voltage', `Controller "${controller.label}" powers runs of mixed voltages; its outputs do not convert voltage.`, 'Move runs so each powered controller feeds a single voltage.', { controllerId: controller.id }));
    }
    if (!controllerPlan.mixedVoltage && controllerPlan.voltage !== undefined && product && product.outputVoltages.length > 0 && !product.outputVoltages.includes(controllerPlan.voltage)) {
      issues.push(issue('error', 'controller-power-unsupported', `Controller "${controller.label}" does not support the ${controllerPlan.voltage}V load on its powered pixel outputs; supported choices are ${product.outputVoltages.join('/') }V.`, 'Move the load to a compatible controller/supply or use pixels at a supported voltage.', { controllerId: controller.id }));
    }
    if (!controllerPlan.powered) {
      issues.push(issue('error', 'controller-output-unpowered', `Controller "${controller.label}" feeds pixel power but has no resolved powered input source.`, product?.acInput ? 'Connect its AC mains feed and select the correct factory internal supply voltage.' : 'Connect the controller to a powered PSU, distro, or matching automatic supply group.', { controllerId: controller.id }));
    }
    if (controllerPlan.inputVoltage !== undefined && controllerPlan.voltage !== undefined && controllerPlan.inputVoltage !== controllerPlan.voltage) {
      issues.push(issue('error', 'controller-output-voltage-mismatch', `Controller "${controller.label}" is supplied ${controllerPlan.inputVoltage}V but powers ${controllerPlan.voltage}V pixels; it does not convert voltage.`, 'Use a supply/input variant matching the pixel voltage.', { controllerId: controller.id }));
    }
    const builtIn = controller.internalSupplyVoltage !== undefined
      ? spec.builtInSupply?.find((variant) => variant.voltage === controller.internalSupplyVoltage)
      : undefined;
    if (spec.builtInSupply) {
      if (controller.internalSupplyVoltage === undefined) {
        issues.push(issue('error', 'controller-internal-supply-unselected', `Controller "${controller.label}" powers pixels but its factory internal supply voltage (5V or 12V) is not selected.`, 'Select the voltage version printed/configured on the plug-and-play controller before assigning pixel loads.', { controllerId: controller.id }));
      } else if (!builtIn) {
        issues.push(issue('error', 'controller-power-unsupported', `Controller "${controller.label}" is not available with a ${controller.internalSupplyVoltage}V internal supply version.`, 'Choose the factory-supported 5V or 12V version.', { controllerId: controller.id }));
      }
    }
    if (spec.maxAmpsPerOutput !== undefined) {
      for (const output of controllerPlan.outputs) {
        if (output.amps > spec.maxAmpsPerOutput) {
          issues.push(issue('error', 'controller-output-overload', `Controller "${controller.label}" output PWR ${output.output} draws ${output.amps.toFixed(1)}A, above the ${spec.maxAmpsPerOutput}A stock-fuse planning limit.`, 'Move runs to other outputs or supplies, reduce brightness/length, or verify correctly rated fuses and wiring before using the hardware maximum.', { controllerId: controller.id }));
        }
      }
    }
    if (builtIn) {
      for (const output of controllerPlan.outputs) {
        if (output.watts > builtIn.maxWattsPerOutput) {
          issues.push(issue('error', 'controller-output-overload', `Controller "${controller.label}" output PWR ${output.output} draws ${output.watts.toFixed(1)}W, above the ${builtIn.maxWattsPerOutput}W capacity of its ${builtIn.voltage}V internal supply version.`, 'Move runs to other outputs or supplies, or reduce brightness/length.', { controllerId: controller.id }));
        }
      }
      if (controllerPlan.totalWatts > builtIn.maxWatts) {
        issues.push(issue('error', 'controller-power-overload', `Controller "${controller.label}" draws ${controllerPlan.totalWatts.toFixed(1)}W in total, above the ${builtIn.maxWatts}W capacity of its ${builtIn.voltage}V internal supply version.`, 'Split load across another controller or external supplies.', { controllerId: controller.id }));
      }
    }
    if (spec.bank) {
      const banks = new Map<number, number>();
      for (const output of controllerPlan.outputs) {
        const bank = Math.floor((output.output - 1) / spec.bank.outputs);
        banks.set(bank, (banks.get(bank) ?? 0) + output.amps);
      }
      for (const [bank, amps] of banks) {
        if (amps > spec.bank.maxAmps) {
          const first = bank * spec.bank.outputs + 1;
          const last = first + spec.bank.outputs - 1;
          issues.push(issue('error', 'controller-power-bank-overload', `Controller "${controller.label}" outputs PWR ${first}–${last} draw ${amps.toFixed(1)}A together, above the ${spec.bank.maxAmps}A bank limit.`, 'Rebalance runs across independent output banks or supplies.', { controllerId: controller.id }));
        }
      }
    }
    if (spec.maxAmps !== undefined && controllerPlan.totalAmps > spec.maxAmps) {
      issues.push(issue('error', 'controller-power-overload', `Controller "${controller.label}" draws ${controllerPlan.totalAmps.toFixed(1)}A in total, above its ${spec.maxAmps}A board planning limit.`, 'Split load across another controller or external supplies.', { controllerId: controller.id }));
    }
  }

  // Receiver board DC power validation. Data never arrives powered over RJ45 — every board
  // needs a local DC input, and powered runs must match the board supply exactly.
  const receiverOwnerById = new Map(project.controllers.flatMap((controller) => (controller.receivers ?? []).map((receiver) => [receiver.id, controller])));
  for (const instance of project.controllers) {
    const controllerProduct = libraries.controllers.find((candidate) => candidate.id === instance.controllerLibraryId);
    for (const board of instance.receivers ?? []) {
      const spec = receiverPowerSpec(board.receiverProductId);
      const receiverPlan = plan.powerPlan.receiverPlans.find((candidate) => candidate.receiver.id === board.id);
      if (board.powerPsuInstanceId && board.powerDistroInstanceId) {
        issues.push(issue('error', 'conflicting-receiver-power', `Receiver "${board.label}" is fed from both a power supply and a distribution board.`, 'Power the receiver from either the supply or the distro, not both.', { controllerId: instance.id }));
      }
      if (board.powerPsuInstanceId && !projectPsuIds.has(board.powerPsuInstanceId)) {
        issues.push(issue('error', 'missing-receiver-power-psu', `Receiver "${board.label}" references missing power supply ${board.powerPsuInstanceId}.`, 'Select an existing project power supply or clear the receiver power input.', { controllerId: instance.id, psuId: board.powerPsuInstanceId }));
      }
      if (board.powerDistroInstanceId && !projectDistroIds.has(board.powerDistroInstanceId)) {
        issues.push(issue('error', 'missing-receiver-power-distro', `Receiver "${board.label}" references missing power distro ${board.powerDistroInstanceId}.`, 'Select an existing project distribution board or clear the receiver power input.', { controllerId: instance.id, distroId: board.powerDistroInstanceId }));
      }
      const fedRunCount = project.runs.filter((run) => run.powerReceiverId === board.id).length;
      const boardInUse = Boolean(board.senderPort) || fedRunCount > 0;
      if (spec && boardInUse && !board.powerPsuInstanceId && !board.powerDistroInstanceId) {
        // Data-only outputs still need local DC — the RJ45 link carries no power.
        issues.push(issue(fedRunCount > 0 ? 'error' : 'warning', 'receiver-power-missing', `Receiver "${board.label}" has no local DC input; even data-only operation requires power at the receiver.`, 'Feed the receiver from a power supply or distribution board near it.', { controllerId: instance.id }));
      }
      if (!spec && fedRunCount > 0) {
        issues.push(issue('error', 'receiver-power-unsupported', `Receiver "${board.label}" has no published continuous power ratings, so pixel power cannot be validated.`, 'Use a receiver with documented ratings or power these runs another way.', { controllerId: instance.id }));
      }
      if (spec && receiverPlan) {
        // Supply voltage of the resolved input source (never the distro's load voltage).
        const supplyVoltage = receiverPlan.inputVoltage;
        if (receiverPlan.mixedVoltage) {
          issues.push(issue('error', 'receiver-power-mixed-voltage', `Receiver "${board.label}" powers runs of mixed voltages; the board does not convert voltage.`, 'Move runs so each receiver feeds a single voltage.', { controllerId: instance.id }));
        }
        if (supplyVoltage !== undefined && receiverPlan.voltage !== undefined && supplyVoltage !== receiverPlan.voltage) {
          issues.push(issue('error', 'receiver-power-voltage-mismatch', `Receiver "${board.label}" is fed ${supplyVoltage}V but powers ${receiverPlan.voltage}V pixels; receivers do not convert voltage.`, 'Feed the receiver from a supply matching its pixel voltage.', { controllerId: instance.id }));
        }
        if (supplyVoltage !== undefined && !spec.voltages.includes(supplyVoltage)) {
          issues.push(issue('error', 'receiver-power-input-voltage', `Receiver "${board.label}" does not accept a ${supplyVoltage}V input (supported: ${spec.voltages.join('/')}V).`, 'Choose a supply voltage the receiver supports.', { controllerId: instance.id }));
        }
        if (receiverPlan.outputOverloaded) {
          const worst = receiverPlan.outputs.reduce((max, output) => output.amps > max.amps ? output : max, receiverPlan.outputs[0]);
          issues.push(issue('error', 'receiver-power-output-overload', `Receiver "${board.label}" output P${worst.output} draws ${worst.amps.toFixed(1)}A, above its ${spec.maxAmpsPerOutput}A continuous rating.`, 'Move runs to other outputs or supplies, or reduce brightness/length.', { controllerId: instance.id }));
        }
        if (receiverPlan.overloaded) {
          issues.push(issue('error', 'receiver-power-overload', `Receiver "${board.label}" draws ${receiverPlan.totalAmps.toFixed(1)}A in total, above its ${spec.maxAmps}A continuous board rating.`, 'Split the load across more receivers or supplies.', { controllerId: instance.id }));
        }
        if (board.receiverProductId === 'rcvr-advatek-pixlite-mk2-long-range-receiver' && supplyVoltage !== undefined && supplyVoltage > 12) {
          issues.push(issue('warning', 'receiver-power-mk2-cooling', `Receiver "${board.label}" above 12V input may require extra cooling per the Mk2 receiver manual.`, 'Verify thermal conditions or prefer 12V or lower.', { controllerId: instance.id }));
        }
      }
      if (controllerProduct?.id === 'ctrl-advatek-pixlite-t8-s-mk3' && instance.expandedMode && board.receiverProductId === 'rcvr-advatek-pixlite-r2f-s') {
        issues.push(issue('warning', 'receiver-partial-use', `Receiver "${board.label}" is an R2F-S on a T8-S Mk3 expanded output: 4 data-only outputs are spread across its 2 power connectors — partial use, not recommended by Advatek.`, 'Prefer the R4D-S for expanded mode, or verify wiring against the Advatek pairing guide.', { controllerId: instance.id }));
      }
    }
  }
  // Run-level receiver/controller feed checks.
  for (const run of project.runs) {
    if (run.powerControllerId || run.controllerPowerOutput !== undefined) {
      const owner = run.powerControllerId ? effectiveControllerById.get(run.powerControllerId) : undefined;
      if (!owner) {
        issues.push(issue('error', 'missing-power-controller', `Run "${run.name}" references a missing controller for power.`, 'Reassign the run power source or clear the controller feed.', { runId: run.id }));
      } else {
        const product = controllerById.get(owner.controllerLibraryId);
        const outputs = product?.pixelPower?.outputs ?? 0;
        const output = run.controllerPowerOutput ?? 1;
        if (!product?.pixelPower || outputs <= 0) {
          issues.push(issue('error', 'controller-power-unsupported', `Run "${run.name}" is powered from "${owner.label}", but this controller model has no powered pixel outputs.`, 'Power the run another way or use a controller with physical fused power outputs.', { runId: run.id, controllerId: owner.id }));
        } else if (!Number.isInteger(output) || output < 1 || output > outputs) {
          issues.push(issue('error', 'invalid-controller-power-output', `Run "${run.name}" uses controller power output PWR ${output}, but "${owner.label}" only has PWR 1–PWR ${outputs}. Expanded DATA mode does not add power outputs.`, 'Pick a valid physical power output on the controller.', { runId: run.id, controllerId: owner.id }));
        }
      }
      if (run.powerFromRunId || run.psuInstanceId || run.distroInstanceId || run.powerReceiverId || run.powerStepDownId || run.powerDisconnected) {
        issues.push(issue('error', 'conflicting-power-assignment', `Run "${run.name}" mixes a controller power feed with another power source.`, 'Use either the controller feed or the other power source, not both.', { runId: run.id, controllerId: run.powerControllerId }));
      }
    }
    if (!run.powerControllerId && run.controllerPowerOutput !== undefined) {
      issues.push(issue('error', 'invalid-controller-power-output', `Run "${run.name}" has a controller power output but no controller selected.`, 'Choose the controller or clear the output number.', { runId: run.id }));
    }
    if (!run.powerReceiverId && run.receiverPowerOutput !== undefined) {
      issues.push(issue('error', 'invalid-receiver-power-output', `Run "${run.name}" has a receiver power output but no receiver selected.`, 'Choose the receiver board or clear the output number.', { runId: run.id }));
      continue;
    }
    if (!run.powerReceiverId) continue;
    const owner = receiverOwnerById.get(run.powerReceiverId);
    const board = owner?.receivers?.find((candidate) => candidate.id === run.powerReceiverId);
    if (!owner || !board) {
      issues.push(issue('error', 'missing-power-receiver', `Run "${run.name}" references a missing receiver board for power.`, 'Reassign the run power source or clear the receiver feed.', { runId: run.id }));
      continue;
    }
    const spec = receiverPowerSpec(board.receiverProductId);
    const output = run.receiverPowerOutput ?? 1;
    if (spec && (output < 1 || output > spec.outputs)) {
      issues.push(issue('error', 'invalid-receiver-power-output', `Run "${run.name}" uses receiver power output P${output}, but "${board.label}" only has P1–P${spec.outputs}.`, 'Pick a valid physical power output on the receiver.', { runId: run.id, controllerId: owner.id }));
    }
    if (!spec) {
      issues.push(issue('error', 'receiver-power-unsupported', `Run "${run.name}" is powered from "${board.label}", which has no published continuous power ratings.`, 'Power the run another way or use a documented receiver.', { runId: run.id, controllerId: owner.id }));
    }
    if (run.powerFromRunId || run.psuInstanceId || run.distroInstanceId || run.powerDisconnected) {
      issues.push(issue('error', 'conflicting-power-assignment', `Run "${run.name}" mixes a receiver power feed with another power source.`, 'Use either the receiver feed or the other power source, not both.', { runId: run.id }));
    }
  }

  for (const assignment of plan.dataPlan.assignments) {
    if (!assignment.assigned) {
      const run = project.runs.find((candidate) => candidate.id === assignment.runId);
      issues.push(issue('error', 'unassigned-run', `Run "${run?.name ?? assignment.runId}" is not assigned to a controller port${assignment.reason ? `: ${assignment.reason}` : '.'}`, 'Add controller capacity or correct the manual controller/port assignment.', { runId: assignment.runId }));
    }
  }

  for (const port of plan.dataPlan.portUsage) {
    if (port.overloaded) {
      issues.push(issue('error', 'port-overload', `Controller port ${port.port} has ${port.pixelCount} pixels, above its ${port.maxPixelsPerPort}-pixel limit.`, 'Move runs to another port or use a higher-capacity controller.', { controllerId: port.controllerId, port: port.port }));
    }
    if (port.lowFpsWarning) {
      issues.push(issue('warning', 'low-fps', `Controller port ${port.port} refresh rate is about ${port.maxFps.toFixed(1)} FPS.`, 'Reduce pixels per port or use a controller/protocol with a higher data rate.', { controllerId: port.controllerId, port: port.port }));
    }
  }

  const preferredPsu = autoPsuScope(project) === 'global' && project.assumptions.preferredPsuId
    ? libraries.powerSupplies.find((psu) => psu.id === project.assumptions.preferredPsuId)
    : undefined;
  const fallbackModels = new Set<string>();
  for (const group of plan.powerPlan.psuGroups) {
    if (preferredPsu && group.powerSupply && group.powerSupply.voltage !== preferredPsu.voltage) {
      fallbackModels.add(`${group.powerSupply.modelNumber} (${group.powerSupply.voltage} V)`);
    }
    if (group.mixedVoltage) {
      issues.push(issue('error', 'mixed-voltage-psu-group', `PSU group ${group.groupId} contains mixed DC voltages.`, 'Split the manual PSU group by voltage.', { psuId: group.powerSupply?.id }));
    }
    if (!group.powerSupply) {
      issues.push(issue('error', 'missing-power-supply', `No power supply was selected for ${group.groupId}${group.reason ? `: ${group.reason}` : ''}`, 'Add a matching supply to the library or relax PSU preferences.'));
    } else if (group.overloaded) {
      issues.push(issue('error', 'power-supply-overload', `${group.powerSupply.name} supply is at ${group.loadPercent.toFixed(1)}% of rated capacity.`, 'Choose a higher-wattage model or move electrically independent loads to a separate supply. Do not parallel PSU outputs.', { psuId: group.powerSupply.id }));
    }
  }

  if (preferredPsu && fallbackModels.size > 0) {
    issues.push(issue('warning', 'preferred-psu-voltage-mismatch', `The project-wide ${preferredPsu.modelNumber} is ${preferredPsu.voltage} V. Automatic loads at other voltages use ${[...fallbackModels].join(', ')} instead.`, 'Keep a voltage-matched supply for each load. To choose another automatic model, use per-run preferences.'));
  }
  for (const distroPlan of plan.powerPlan.distroPlans) {
    const { distro } = distroPlan;
    const label = distro.label || distroPlan.product?.name || distro.id;
    const feedingGroups = plan.powerPlan.psuGroups.filter((group) => group.fedDistroIds.includes(distro.id));
    const feedingGroup = feedingGroups[0];
    const configuredSources = Number(Boolean(distro.psuInstanceId)) + Number(Boolean(distro.psuProductId)) + Number(Boolean(distro.autoSupply));
    const plannedSources = Number(Boolean(distro.psuInstanceId || distro.psuProductId)) + feedingGroups.reduce((sum, group) => sum + group.count, 0);
    if (configuredSources > 1 || plannedSources > 1) {
      issues.push(issue('error', 'multiple-distro-power-sources', `Power distro "${label}" has conflicting PSU sources. Never parallel PSU outputs into one distro.`, 'Keep exactly one source for this board. For more capacity, use an independent PSU and distro for the separate loads.', { distroId: distro.id }));
    }
    if (!distroPlan.product) {
      issues.push(issue('error', 'missing-distro-product', `Power distro "${label}" references missing library product ${distro.distroLibraryId}.`, 'Select a valid distro product or add the missing product to the library.', { distroId: distro.id }));
      continue;
    }
    if (distro.controllerInstanceId && !project.controllers.some((controller) => controller.id === distro.controllerInstanceId)) {
      issues.push(issue('error', 'missing-distro-controller', `Power distro "${label}" references a missing controller instance.`, 'Choose an existing controller or clear the controller association.', { distroId: distro.id, controllerId: distro.controllerInstanceId }));
    }
    const receiverLoadCount = distroPlan.outputAssignments.filter((assignment) => assignment.receiverId).length;
    if (distroPlan.outputAssignments.length > 0 && !distro.psuProductId && !distro.psuInstanceId && !feedingGroup?.powerSupply) {
      const loadDescription = [
        distroPlan.runIds.length > 0 ? `${distroPlan.runIds.length} run(s)` : '',
        receiverLoadCount > 0 ? `${receiverLoadCount} receiver board(s)` : '',
        distroPlan.poweredControllerIds.length > 0 ? `${distroPlan.poweredControllerIds.length} controller(s)` : '',
      ].filter(Boolean).join(' and ');
      issues.push(issue('error', 'missing-distro-psu', `Power distro "${label}" feeds ${loadDescription} but has no power supply assigned.`, 'Assign exactly one appropriately sized PSU to this distribution board.', { distroId: distro.id }));
    }
    const autoVoltage = project.assumptions.autoPsuEnabled !== false && !distro.psuInstanceId && !distro.psuProductId
      ? feedingGroup?.voltage ?? distro.autoSupply?.voltage : undefined;
    if (autoVoltage !== undefined && distroPlan.voltage !== undefined && distroPlan.voltage !== autoVoltage) {
      issues.push(issue('error', 'distro-auto-supply-voltage-mismatch', `Power distro "${label}" requests ${autoVoltage}V automatic power but carries a ${distroPlan.voltage}V load.`, 'Move the distro or its runs to a matching-voltage supply.', { distroId: distro.id }));
    }
    if (autoVoltage !== undefined && !distroPlan.product.supportedVoltages.includes(autoVoltage)) {
      issues.push(issue('error', 'unsupported-distro-input-voltage', `Power distro "${label}" does not support its requested ${autoVoltage}V automatic supply input.`, 'Choose a distro rated for the supply voltage or connect a matching supply.', { distroId: distro.id }));
    }
    if (feedingGroup && distro.autoSupply && distro.autoSupply.voltage !== feedingGroup.voltage) {
      issues.push(issue('error', 'distro-auto-binding-voltage-mismatch', `Power distro "${label}" is bound to a ${distro.autoSupply.voltage}V automatic supply group that is now ${feedingGroup.voltage === undefined ? 'mixed or unresolved' : `${feedingGroup.voltage}V`}.`, 'Reconnect the distro to a compatible automatic supply group.', { distroId: distro.id }));
    }
    if (distro.psuInstanceId && !projectPsuIds.has(distro.psuInstanceId)) {
      issues.push(issue('error', 'missing-distro-psu-instance', `Power distro "${label}" references missing power supply instance ${distro.psuInstanceId}.`, 'Select an existing power supply instance for this distro.', { distroId: distro.id, psuId: distro.psuInstanceId }));
    }
    if (!distro.psuInstanceId && distro.psuProductId && !distroPlan.powerSupply) {
      issues.push(issue('error', 'missing-distro-psu-product', `Power distro "${label}" references missing power supply ${distro.psuProductId}.`, 'Select an existing PSU product for this distro.', { distroId: distro.id, psuId: distro.psuProductId }));
    }
    if (distroPlan.mixedVoltage) {
      issues.push(issue('error', 'mixed-voltage-distro', `Power distro "${label}" has mixed-voltage runs assigned.`, 'Use separate distribution boards for each voltage.', { distroId: distro.id }));
    }
    if (distroPlan.unsupportedVoltage) {
      issues.push(issue('error', 'unsupported-distro-voltage', `Power distro "${label}" does not support its assigned ${distroPlan.voltage}V load.`, 'Choose a distro rated for the run voltage or move those runs elsewhere.', { distroId: distro.id }));
    }
    if (distroPlan.psuVoltageMismatch) {
      issues.push(issue('error', 'distro-psu-voltage-mismatch', `Power distro "${label}" uses a ${distroPlan.powerSupply?.voltage}V PSU for a ${distroPlan.voltage}V load.`, 'Assign a PSU matching the distro load voltage.', { distroId: distro.id, psuId: distroPlan.powerSupply?.id }));
    }
    if (distroPlan.inputOverloaded) {
      issues.push(issue('error', 'distro-input-overload', `Power distro "${label}" input load is ${distroPlan.totalAmps.toFixed(1)}A, above its ${distroPlan.inputLimitAmps.toFixed(1)}A continuous input rating.`, 'Move runs to another distro or use a higher-current distribution board.', { distroId: distro.id }));
    }
    if (distroPlan.outputCountExceeded) {
      issues.push(issue('error', 'distro-output-count-exceeded', `Power distro "${label}" needs ${distroPlan.outputCountRequired} fused feed output(s), above its ${distroPlan.product.outputCount}-output capacity.`, 'Reduce injection feeds, move runs to another distro, or use a board with more outputs.', { distroId: distro.id }));
    }
    if (distroPlan.outputOverloaded) {
      issues.push(issue('error', 'distro-output-overload', `Power distro "${label}" has an estimated ${distroPlan.maxEstimatedOutputAmps.toFixed(1)}A feed, above its ${distroPlan.product.outputMaxAmps}A per-output rating.`, 'Split the load across more injection outputs or reduce the run current.', { distroId: distro.id }));
    }
    if (distroPlan.powerSupply && distroPlan.psuOverloaded) {
      issues.push(issue('error', 'distro-psu-overload', `${distroPlan.powerSupply.name} feeding distro "${label}" is at ${distroPlan.psuLoadPercent.toFixed(1)}% of rated capacity.`, 'Use a higher-wattage PSU or move load to another PSU/distro pair.', { distroId: distro.id, psuId: distroPlan.powerSupply.id }));
    }
    if (feedingGroup?.powerSupply && distroPlan.psuOverloaded) {
      issues.push(issue('error', 'distro-single-psu-overload', `Power distro "${label}" needs ${distroPlan.totalWatts.toFixed(1)} W and cannot fit on one ${feedingGroup.powerSupply.modelNumber} at the configured load limit. Never parallel PSUs into this board.`, 'Choose a higher-wattage matching PSU or move electrically independent loads to a separate PSU and distro. Pinned feeds and power chains stay together.', { distroId: distro.id, psuId: feedingGroup.powerSupply.id }));
    }
  }

  for (const instancePlan of plan.powerPlan.psuInstancePlans) {
    const { psu } = instancePlan;
    const label = psu.label || instancePlan.product?.name || psu.id;
    if (!instancePlan.product) {
      issues.push(issue('error', 'missing-psu-instance-product', `Power supply "${label}" references missing library product ${psu.psuProductId}.`, 'Select a valid power supply product for this instance.', { psuId: psu.id }));
      continue;
    }
    if (instancePlan.mixedVoltage) {
      issues.push(issue('error', 'mixed-voltage-psu-instance', `Power supply "${label}" feeds mixed-voltage loads.`, 'Use separate supplies for each voltage.', { psuId: psu.id }));
    }
    if (instancePlan.voltageMismatch) {
      issues.push(issue('error', 'psu-instance-voltage-mismatch', `Power supply "${label}" is a ${instancePlan.product.voltage}V supply feeding a ${instancePlan.voltage}V load.`, 'Use a supply matching the load voltage or move those loads to a matching supply.', { psuId: psu.id }));
    }
    if (instancePlan.overloaded) {
      issues.push(issue('error', 'psu-instance-overload', `Power supply "${label}" is at ${instancePlan.loadPercent.toFixed(1)}% of rated capacity.`, 'Use a higher-wattage supply or move load to another supply.', { psuId: psu.id }));
    }
  }

  for (const main of plan.powerPlan.mains.circuits.filter((circuit) => circuit.overloaded)) {
    issues.push(issue('warning', 'breaker-overload', `${main.name} load is ${main.mainsAmps.toFixed(1)}A, above the ${main.breakerLimitAmps.toFixed(1)}A continuous limit of its ${main.breakerRatingAmps}A breaker.`, 'Rebalance supplies across AC mains or reduce load.'));
  }

  const { unbondedGroups, insufficientDistros, insufficientPsus } = plan.commonGround;
  if (unbondedGroups.length > 0 && (insufficientDistros || insufficientPsus)) {
    issues.push(issue('warning', 'incomplete-common-dc-ground', 'The selected common DC ground topology does not have at least 2 target devices to bond.', 'Choose a different grounding topology or connect the negative terminals in the Wiring Diagram.'));
  } else {
    for (const group of unbondedGroups) {
      issues.push(issue('warning', 'missing-common-dc-ground', `Controller "${group.controllerLabel}" sends data to strips across ${group.psuSourceIds.length} power supplies without a common DC ground.`, 'Select a common DC ground topology in the Power Plan or bond the negative terminals in the Wiring Diagram.', { controllerId: group.controllerId }));
    }
  }

  if (project.controllers.length === 0 && project.runs.length > 0) {
    issues.push(issue('warning', 'no-controllers-defined', 'No controller instances are defined, so runs cannot be assigned to controller ports.', 'Add controller instances in the Controllers tab to assign runs to ports.'));
  }

  return issues;
}
