import { renderToStaticMarkup } from 'react-dom/server';
import type { DiagramProps } from '../components/diagram/editorGraph';
import { WiringDiagramSvg } from '../components/diagram/WiringDiagramSvg';
import { buildCableSchedule } from '../components/power/buildCableSchedule';
import { estimateProfit, type BomLine } from '../engine/bom';
import { calculateDecoderDmxPlan, pwmLoad, pwmStripPlan } from '../engine/lighting';
import { formatCurrency, formatLength, formatWireGauge } from '../engine/units';
import type { Project } from '../types/models';
import { drawDiagram } from './diagramExport';
import { ledFeedRows, ledVoltageSummary } from './ledFeedRows';
import { draftNotice } from './notice';
import { createReport, type Report } from './pdfLayout';
import { defaultScope, documentTitles, fileBase, type DocumentKind, type Template } from './templates';

function bomQuantity(line: BomLine): string {
  return `${Number(line.quantity.toFixed(3))} ${line.unit}`;
}

function bomUnitPrice(project: Project, line: BomLine): string {
  return line.category === 'led' && line.unit === 'ft'
    ? new Intl.NumberFormat(undefined, { style: 'currency', currency: project.currency, maximumFractionDigits: 5 }).format(line.unitPrice)
    : formatCurrency(line.unitPrice, project.currency);
}

function amounts(report: Report, rows: [string, string][], x: number, width: number) {
  for (const [i, [label, amount]] of rows.entries()) {
    const y = report.y + i * 19;
    report.text(label, x, y + 11, 9, { color: report.colors.muted, width: width * 0.66 });
    report.text(amount, x + width, y + 11, 9, { bold: true, align: 'right', width: width * 0.33 });
    report.doc.setLineWidth(0.4).setDrawColor(report.colors.rule).line(x, y + 17, x + width, y + 17);
  }
}

function customerProposal(report: Report, { project, plan, unitSystem }: DiagramProps) {
  const s = plan.bom.summary;
  const money = (value: number) => formatCurrency(value, project.currency);
  // Only explicitly customer-facing fields belong here. Site and BOM notes can contain costs.
  report.identity(project.client, 'Prepared for');
  report.y += 8;
  report.heading('Scope of work');
  report.paragraph(project.proposalScope?.trim() || defaultScope);
  const loads = new Map(plan.runLoads.map(load => [load.runId, load]));
  const areas = project.runs.map(run => {
    const load = loads.get(run.id);
    return [run.name, 'Addressable LED', load ? formatLength(load.lengthMeters, unitSystem) : 'To confirm'];
  });
  for (const module of project.lightingModules ?? []) {
    if (module.kind === 'pwmLed') areas.push([module.label, 'Dimmable LED', formatLength(pwmLoad(module).meters, unitSystem)]);
  }
  if (areas.length) {
    report.table(['Installation area', 'Lighting', 'Planned length'], areas, [50, 25, 25], { right: [2] });
    report.y += 12;
  }
  const signature = project.includeCustomerSignature !== false;
  report.heading(`Installed price  /  ${project.currency}`, signature ? 198 : 130);
  amounts(report, [
    ['Equipment and installation', money(s.taxableSubtotal)],
    [`Tax (${project.taxPercent}%)`, money(s.taxAmount)],
  ], report.left, report.contentWidth);
  report.y += 52;
  // Match Intl's currency rounding, including half cents such as 1.005.
  const printed = new Intl.NumberFormat('en-US', { useGrouping: false, maximumFractionDigits: 2 });
  const balance = Number(printed.format(s.grandTotal)) - Number(printed.format(s.depositAmount));
  report.stats([
    ['Installed total', money(s.grandTotal)],
    ...(project.depositPercent ? [
      [`Deposit (${project.depositPercent}%)`, money(s.depositAmount)],
      ['Balance after deposit', money(balance)],
    ] as [string, string][] : []),
  ]);
  if (!signature) return;
  report.y = Math.max(report.y + 30, report.end - 64);
  const split = report.right - 138;
  report.doc.setDrawColor(report.colors.muted).setLineWidth(0.6)
    .line(report.left, report.y, split - 30, report.y).line(split, report.y, report.right, report.y);
  report.text('Customer signature', report.left, report.y + 14, 9, { color: report.colors.muted });
  report.text('Date', split, report.y + 14, 9, { color: report.colors.muted });
}

function internalEstimate(report: Report, { project, plan }: DiagramProps) {
  const s = plan.bom.summary;
  const p = estimateProfit(project, s);
  const money = (value: number) => formatCurrency(value, project.currency);
  const hours = project.laborHours;
  report.identity(project.client, 'Customer');
  report.stats([
    ['Pre-tax revenue', money(s.taxableSubtotal)],
    ['Est. gross profit', money(p.grossProfit)],
    ['Gross margin', p.margin === undefined ? 'N/A' : `${p.margin.toFixed(1)}%`],
  ]);
  report.heading(`Confidential  /  ${project.currency}`, 162);
  const width = (report.contentWidth - 24) / 2;
  amounts(report, [
    ['Material cost', money(s.partsSubtotal)],
    [`Markup (${project.markupPercent}%)`, money(s.markupAmount)],
    [`Labor billed (${hours} h x ${money(project.laborRate)})`, money(s.laborCost)],
    [`Tax (${project.taxPercent}%)`, money(s.taxAmount)],
    ['Installed total', money(s.grandTotal)],
    [`Deposit (${project.depositPercent ?? 0}%)`, money(s.depositAmount)],
  ], report.left, width);
  amounts(report, [
    [`Labor cost (${hours} h x ${money(p.costRate)})`, money(p.laborExpense)],
    ['Total direct cost', money(p.directCost)],
    ['Material profit', money(s.markupAmount)],
    ['Labor profit', money(s.laborCost - p.laborExpense)],
    ['Estimated gross profit', money(p.grossProfit)],
  ], report.right - width, width);
  report.y += 126;
  report.paragraph(`${project.laborCostRate === undefined && hours ? 'Labor cost assumes the bill rate. ' : ''}Gross profit excludes tax and overhead. Verify supplier prices before quoting.`);
  report.heading('Materials & suppliers');
  report.table(['Item / specification', 'Supplier', 'Quantity', 'Unit cost', 'Total cost'],
    plan.bom.lines.filter(line => !line.hidden).map(line => [
      [line.item, line.spec, line.notes].filter(Boolean).join('\n'), line.supplierLink || '-',
      bomQuantity(line), bomUnitPrice(project, line), money(line.extendedPrice),
    ]), [33, 26, 13, 14, 14], { right: [2, 3, 4], linkColumn: 1, small: true, empty: 'No materials included.' });
}

function patchMap(report: Report, { project, plan }: DiagramProps) {
  const { patchTable, portUsage } = plan.dataPlan;
  const rows = patchTable.map(patch => {
    const port = patch.hardwareAddress?.pixelPort ?? (patch.port ? `P${patch.port}` : '-');
    const usage = portUsage.find(u => u.controllerId === patch.controllerId && u.port === patch.port);
    const output = patch.receiverLabel ? `${port}\n${patch.receiverLabel} ${patch.hardwareAddress?.senderJack ?? `RJ45 ${patch.senderPort}`} Out ${patch.receiverOutput}` : port;
    return [
      patch.runName,
      [patch.controllerLabel ?? 'Unassigned', patch.ipAddress, patch.protocol].filter(Boolean).join('\n'),
      usage?.branched ? `${output}\nSplit data` : output,
      `U${patch.startUniverse} Ch${patch.startChannel} - U${patch.endUniverse} Ch${patch.endChannel}`,
      `${patch.pixelStart}-${patch.pixelEnd}`,
      `${patch.artNet.net}/${patch.artNet.subnet}/${patch.artNet.universe}`,
      usage ? usage.maxFps.toFixed(1) : '-',
    ];
  });
  if (rows.length || project.runs.length) {
    report.heading('Controller & port map');
    report.table(['Run', 'Controller / IP', 'Output', 'Patch range', 'Pixels', 'Art-Net', 'FPS'],
      rows, [20, 19, 15, 18, 10, 10, 8], { small: true, empty: 'No assigned ports.' });
  }
  const dmx = calculateDecoderDmxPlan(project.lightingModules, project.assumptions.defaultStartUniverse, project.assumptions.artNetUniverseIndexing);
  if (dmx.length) {
    report.heading('DMX patch');
    report.table(['Decoder', 'Source', 'Universe', 'Channels'], dmx.map(entry => [
      entry.label, entry.sourceLabel, String(entry.universe), `${entry.startChannel}-${entry.endChannel}`,
    ]), [32, 32, 16, 20]);
  }
}

function powerTables(report: Report, { project, plan, unitSystem }: DiagramProps) {
  const { mains, runPowerPlans } = plan.powerPlan;
  if (project.runs.length) {
    const powerByRun = new Map(runPowerPlans.map(power => [power.runId, power]));
    const loadByRun = new Map(plan.runLoads.map(load => [load.runId, load]));
    const circuits = new Map(mains.circuits.map(main => [main.id, main.name]));
    report.heading('Power & voltage drop');
    report.table(['Run / length', 'DC / cap', 'Load', 'Worst drop', 'Minimum LED voltage', 'Supply / circuit'],
      project.runs.map(run => {
        const power = powerByRun.get(run.id);
        const load = loadByRun.get(run.id);
        const supplies = mains.feeds.filter(feed => feed.runIds.includes(run.id)).map(feed =>
          `${feed.model || feed.label}\n${feed.mainId ? circuits.get(feed.mainId) ?? '-' : 'Disconnected'}`);
        return [
          `${run.name}\n${formatLength(load?.lengthMeters ?? run.lengthMeters, unitSystem)}`,
          power ? `${power.voltage} V\n${run.brightnessCapPercent}%` : '-',
          power ? `${power.watts.toFixed(1)} W\n${power.amps.toFixed(2)} A` : '-',
          ...ledVoltageSummary(power, unitSystem), supplies.join('\n') || '-',
        ];
      }), [22, 10, 12, 16, 20, 20], { small: true });
    report.heading('Feeds & injection points');
    report.table(['Run', 'Feed / position', 'Wire / length', 'Current', 'Fuse', 'Wire drop', 'At terminal', 'Check'],
      ledFeedRows(project, plan, unitSystem), [18, 15, 14, 10, 8, 11, 11, 13], { small: true });
  }
  const stages = pwmStripPlan(project.lightingModules);
  const pwm = (project.lightingModules ?? []).flatMap(module => {
    if (module.kind !== 'pwmLed') return [];
    const stage = stages.get(module.id);
    const { meters, count, watts } = stage?.load ?? pwmLoad(module);
    const source = stage?.source;
    const feed = source?.kind === 'decoder' ? `${source.label} PWM ${stage?.input?.output}` : source?.label ?? '-';
    return [[module.label, feed, formatLength(meters, unitSystem), String(count), `${stage?.head.brightness ?? module.brightness}%`, `${watts.toFixed(1)} W`]];
  });
  if (pwm.length) {
    report.heading('PWM lighting');
    report.table(['Run', 'PWM input', 'Length', 'LEDs', 'Brightness', 'Load'], pwm, [22, 24, 14, 10, 16, 14], { small: true });
  }
  report.heading('Mains & supplies');
  report.table(['Circuit', 'Voltage', 'Breaker', 'Load', 'Est. current / limit', 'Powered equipment'],
    mains.circuits.map(main => [
      main.name, `${main.voltage} V`, `${main.breakerRatingAmps} A`,
      `${main.acWatts.toFixed(1)} W AC`,
      `${main.mainsAmps.toFixed(2)} A / ${main.breakerLimitAmps.toFixed(2)} A`,
      mains.feeds.filter(feed => feed.mainId === main.id).map(feed => [feed.label, feed.model].filter(Boolean).join(' / ')).join('\n') || '-',
    ]), [18, 10, 10, 14, 18, 30], { small: true });
}

function cableSheets(report: Report, props: DiagramProps) {
  const cables = buildCableSchedule(props).map((cable, index) => ({
    ...cable, tag: `C-${String(index + 1).padStart(3, '0')}`,
    wire: [
      cable.gauge ? formatWireGauge(cable.gauge) : '',
      cable.length === undefined ? '' : formatLength(cable.length, props.unitSystem),
    ].filter(Boolean).join(' / '),
  }));
  if (!cables.length) return;
  report.heading('Cable schedule');
  report.table(['Label', 'Type', 'From', 'Output / tap', 'To', 'Cable', 'Check'],
    cables.map(c => [c.tag, c.type, c.from, c.detail, c.to, c.wire || '-', c.warning || c.note || '']),
    [8, 11, 18, 15, 21, 14, 13], { small: true });

  const width = (report.contentWidth - 10) / 2;
  for (const [index, cable] of cables.entries()) {
    if (index === 0 || report.y + 56 > report.end) {
      report.page();
      report.heading('Cable labels');
      report.paragraph('Cut along the outlines. Use one matching label at each end of the cable. Check against this package before fitting.');
    }
    for (const x of [report.left, report.right - width]) {
      const y = report.y;
      report.doc.setDrawColor(report.colors.muted).setLineWidth(0.5).rect(x, y, width, 52);
      report.text(cable.tag, x + 8, y + 14, 10, { bold: true, color: report.colors.accent });
      report.text(`${cable.type}  /  ${cable.detail}`, x + width - 8, y + 14, 8, { bold: true, align: 'right', width: width - 62 });
      report.text(`FROM   ${cable.from}`, x + 8, y + 29, 9, { width: width - 16 });
      report.text(`TO        ${cable.to}`, x + 8, y + 42, 9, { width: width - 16, bold: true });
    }
    report.y += 58;
  }
}

function checklist(report: Report) {
  const items = [
    'Verify every LED, controller, PSU, connector, and wire part number.',
    'Measure PSU output voltage before connecting strips or pixel strings.',
    'Confirm fuse rating and feed-wire gauge for each strip before energizing.',
    'Check continuity and polarity on every power-injection tap.',
    'Confirm controller IP address, protocol, output port, and universe addressing.',
    'Run full-white thermal and voltage-drop verification at final brightness cap.',
    'Seal and strain-relieve all outdoor/wet-location connections.',
    'Label PSU outputs, controller ports, fuses, and injection feeds.',
    'Photograph final wiring and record as-built deviations.',
  ];
  report.heading('Crew installation checklist', items.length * 20);
  items.forEach(item => {
    report.doc.setDrawColor(report.colors.accent).setLineWidth(0.75).rect(report.left, report.y + 2, 9, 9);
    report.text(item, report.left + 18, report.y + 10, 9, { width: report.contentWidth - 18 });
    report.y += 20;
  });
  report.y += 12;
}

async function installationPackage(report: Report, props: DiagramProps) {
  const { project, plan } = props;
  const pwm = Array.from(pwmStripPlan(project.lightingModules).values(), stage => stage.load);
  const watts = [...plan.runLoads, ...pwm].reduce((sum, load) => sum + load.watts, 0);
  report.identity(project.client, 'Customer');
  report.stats([
    ['Lighting runs', String(project.runs.length + pwm.length)],
    ['Pixels', String(plan.runLoads.reduce((sum, load) => sum + load.pixels, 0))],
    ['LED load', `${watts.toFixed(1)} W`],
    ['Controllers', String(project.controllers.length)],
  ]);
  const draft = draftNotice(plan);
  if (draft) report.heading(draft);
  report.heading('Before installation');
  report.paragraph('Planning estimates only. Have a qualified professional verify protection, wiring and loads against equipment specifications, actual site conditions and local codes before energizing.');
  if (project.crewInstructions?.trim()) {
    report.heading('Crew instructions');
    report.paragraph(project.crewInstructions.trim());
  }
  checklist(report);
  if (plan.validationIssues.length) {
    report.heading(`Design checks  /  ${plan.validationIssues.length} to review`);
    report.table(['Severity', 'Finding', 'Suggested action'], plan.validationIssues.map(issue =>
      [issue.severity.toUpperCase(), issue.message, issue.suggestedFix ?? '-']), [13, 44, 43], { small: true });
  }
  report.page('landscape');
  report.heading('Wiring schematic');
  await drawDiagram(report.doc, renderToStaticMarkup(<WiringDiagramSvg {...props} forPrint />), report.contentBox);
  report.page();
  patchMap(report, props);
  powerTables(report, props);
  report.heading('Parts pull list');
  report.table(['Material', 'Specification', 'Quantity'], plan.bom.lines.filter(line => !line.hidden)
    .map(line => [line.item, line.spec, bomQuantity(line)]), [42, 41, 17], { right: [2], small: true });
  cableSheets(report, props);
}

export async function projectDocument(kind: DocumentKind, template: Template, props: DiagramProps): Promise<File> {
  const { project } = props;
  if (kind === 'proposal' && !project.preparedBy?.trim()) {
    throw new Error('Enter your business name in Document details > Prepared by to create this proposal.');
  }
  const title = documentTitles[kind];
  const report = await createReport(template, {
    title, projectName: project.name, preparedBy: project.preparedBy, reference: project.id.slice(0, 8).toUpperCase(),
    draft: draftNotice(props.plan),
  });
  if (kind === 'proposal') customerProposal(report, props);
  else if (kind === 'estimate') internalEstimate(report, props);
  else await installationPackage(report, props);
  return report.file(`${fileBase(project.name)}-${fileBase(title).toLowerCase()}.pdf`);
}
