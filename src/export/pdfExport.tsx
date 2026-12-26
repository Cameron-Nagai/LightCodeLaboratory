import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import 'svg2pdf.js';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ProjectPlan } from '../engine';
import type { BomLine } from '../engine/bom';
import { DEFAULT_ASSUMPTIONS } from '../engine/constants';
import { formatCurrency, metersToFeet } from '../engine/units';
import type { Libraries, Project, UnitSystem } from '../types/models';
import { WiringDiagramSvg } from '../components/diagram/WiringDiagramSvg';
import { normalizePdfText } from './diagramExport';
import { ledFeedRows, ledVoltageSummary } from './ledFeedRows';

const DISCLAIMER = 'Estimates for planning only. Verify against manufacturer datasheets and local electrical code before installation.';
const MARGIN = 40;

type PdfWithAutoTable = jsPDF & { lastAutoTable?: { finalY: number } };

function safeName(value: string): string {
  return value.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'led-project';
}

function money(project: Project, amount: number): string {
  return formatCurrency(amount, project.currency);
}
function bomQuantity(line: BomLine): string {
  return `${line.category === 'led' && line.unit === 'ft' ? Number(line.quantity.toFixed(3)) : line.quantity} ${line.unit}`;
}

function bomUnitPrice(project: Project, line: BomLine): string {
  return line.category === 'led' && line.unit === 'ft'
    ? new Intl.NumberFormat(undefined, { style: 'currency', currency: project.currency, maximumFractionDigits: 5 }).format(line.unitPrice)
    : money(project, line.unitPrice);
}


function pageSize(doc: jsPDF): { width: number; height: number } {
  return { width: doc.internal.pageSize.getWidth(), height: doc.internal.pageSize.getHeight() };
}

function title(doc: jsPDF, heading: string, subheading?: string): number {
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text(heading, MARGIN, 44);
  if (subheading) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(90);
    doc.text(subheading, MARGIN, 62);
    doc.setTextColor(0);
  }
  return subheading ? 78 : 62;
}

function disclaimerBox(doc: jsPDF, y: number): number {
  const { width } = pageSize(doc);
  doc.setFillColor(255, 247, 237);
  doc.setDrawColor(217, 119, 6);
  doc.roundedRect(MARGIN, y, width - MARGIN * 2, 46, 4, 4, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('Engineering Disclaimer', MARGIN + 10, y + 15);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(doc.splitTextToSize(DISCLAIMER, width - MARGIN * 2 - 20), MARGIN + 10, y + 29);
  return y + 58;
}

function keyValueRows(doc: jsPDF, rows: [string, string][], x: number, y: number, width: number): number {
  autoTable(doc, {
    startY: y,
    margin: { left: x, right: MARGIN },
    tableWidth: width,
    body: rows,
    theme: 'grid',
    styles: { fontSize: 9, cellPadding: 4 },
    columnStyles: { 0: { fontStyle: 'bold', cellWidth: width * 0.42 } },
  });
  return ((doc as PdfWithAutoTable).lastAutoTable?.finalY ?? y) + 12;
}

function addFooters(doc: jsPDF): void {
  const count = doc.getNumberOfPages();
  for (let page = 1; page <= count; page += 1) {
    doc.setPage(page);
    const { width, height } = pageSize(doc);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100);
    doc.text(DISCLAIMER, MARGIN, height - 22, { maxWidth: width - MARGIN * 2 });
    doc.text(`Page ${page} of ${count}`, width - MARGIN, height - 10, { align: 'right' });
    doc.setTextColor(0);
  }
}

async function renderWiringSvgElement(project: Project, plan: ProjectPlan, libraries: Libraries, unitSystem: UnitSystem): Promise<{ svg: SVGSVGElement; cleanup: () => void; sourceWidth: number; sourceHeight: number }> {
  const markup = renderToStaticMarkup(<WiringDiagramSvg project={project} plan={plan} libraries={libraries} unitSystem={unitSystem} forPrint />);
  const parsed = new DOMParser().parseFromString(markup, 'image/svg+xml');
  const svg = parsed.querySelector('svg');
  if (!svg) throw new Error('Could not render wiring diagram SVG for PDF export.');
  const container = document.createElement('div');
  container.style.position = 'fixed';
  container.style.left = '-10000px';
  container.style.top = '0';
  container.style.width = '1px';
  container.style.height = '1px';
  container.style.overflow = 'hidden';
  container.appendChild(document.importNode(svg, true));
  document.body.appendChild(container);
  const renderedSvg = container.querySelector('svg') as SVGSVGElement;
  const sourceWidth = Number(renderedSvg.getAttribute('width')) || 1100;
  const sourceHeight = Number(renderedSvg.getAttribute('height')) || 820;
  return { svg: renderedSvg, cleanup: () => container.remove(), sourceWidth, sourceHeight };
}

async function addWiringDiagramPage(doc: jsPDF, project: Project, plan: ProjectPlan, libraries: Libraries, unitSystem: UnitSystem): Promise<void> {
  doc.addPage('a4', 'landscape');
  title(doc, 'Vector Wiring Diagram', project.name);
  const { width, height } = pageSize(doc);
  const availableWidth = width - MARGIN * 2;
  const availableHeight = height - 112;
  const rendered = await renderWiringSvgElement(project, plan, libraries, unitSystem);
  try {
    const scale = Math.min(availableWidth / rendered.sourceWidth, availableHeight / rendered.sourceHeight);
    const renderWidth = rendered.sourceWidth * scale;
    const renderHeight = rendered.sourceHeight * scale;
    normalizePdfText(rendered.svg);
    await doc.svg(rendered.svg, {
      x: MARGIN + (availableWidth - renderWidth) / 2,
      y: 74,
      width: renderWidth,
      height: renderHeight,
    });
  } finally {
    rendered.cleanup();
  }
}

function validationSummary(doc: jsPDF, plan: ProjectPlan, y: number): number {
  const errors = plan.validationIssues.filter((issue) => issue.severity === 'error');
  const warnings = plan.validationIssues.filter((issue) => issue.severity === 'warning');
  autoTable(doc, {
    startY: y,
    margin: { left: MARGIN, right: MARGIN },
    head: [['Validation', 'Count']],
    body: [
      ['Errors', String(errors.length)],
      ['Warnings', String(warnings.length)],
      ...plan.validationIssues.slice(0, 8).map((issue) => [`${issue.severity.toUpperCase()} — ${issue.code}`, issue.message]),
    ],
    theme: 'striped',
    styles: { fontSize: 8, cellPadding: 3 },
    headStyles: { fillColor: [220, 38, 38] },
  });
  return ((doc as PdfWithAutoTable).lastAutoTable?.finalY ?? y) + 10;
}

function patchRows(plan: ProjectPlan): string[][] {
  return plan.dataPlan.patchTable.map((patch) => {
    const port = patch.hardwareAddress?.pixelPort ?? patch.port?.toString() ?? '—';
    return [
      patch.runName,
      patch.controllerLabel ?? 'Unassigned',
      patch.receiverLabel ? `${port} (${patch.receiverLabel} ${patch.hardwareAddress?.senderJack ?? `RJ45 ${patch.senderPort}`} Out ${patch.receiverOutput})` : port,
      `U${patch.startUniverse} Ch${patch.startChannel} to U${patch.endUniverse} Ch${patch.endChannel}`,
      `${patch.pixelStart}–${patch.pixelEnd}`,
      String(patch.channels),
      patch.protocol ?? '',
      patch.ipAddress ?? '',
      `${patch.artNet.net}/${patch.artNet.subnet}/${patch.artNet.universe}`,
    ];
  });
}

function addPatchTable(doc: jsPDF, plan: ProjectPlan, startY: number, headingText = 'Data Plan & Patch Table'): number {
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text(headingText, MARGIN, startY);
  autoTable(doc, {
    startY: startY + 8,
    margin: { left: MARGIN, right: MARGIN },
    head: [['Strip', 'Controller', 'Port', 'Universe / Channel', 'Pixels', 'Ch', 'Protocol', 'IP', 'Art-Net']],
    body: patchRows(plan),
    theme: 'striped',
    styles: { fontSize: 7.4, cellPadding: 2.5 },
    headStyles: { fillColor: [37, 99, 235] },
  });
  return ((doc as PdfWithAutoTable).lastAutoTable?.finalY ?? startY) + 12;
}

function addLedFeedTable(doc: jsPDF, project: Project, plan: ProjectPlan, unitSystem: UnitSystem, startY: number): number {
  autoTable(doc, {
    startY, margin: { left: MARGIN, right: MARGIN, bottom: MARGIN },
    head: [['Strip', 'Feed / position', 'Wire / length', 'Current', 'Fuse', 'Wire drop', 'At terminal', 'Check']],
    body: ledFeedRows(project, plan, unitSystem),
    theme: 'striped', rowPageBreak: 'avoid',
    styles: { fontSize: 7.4, cellPadding: 3 },
    headStyles: { fillColor: [71, 85, 105] },
  });
  return ((doc as PdfWithAutoTable).lastAutoTable?.finalY ?? startY) + 12;
}

function addPowerTables(doc: jsPDF, project: Project, plan: ProjectPlan, unitSystem: UnitSystem, startY: number): number {
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('Power & Voltage Drop', MARGIN, startY);
  autoTable(doc, {
    startY: startY + 8,
    margin: { left: MARGIN, right: MARGIN },
    head: [['Strip', 'DC', 'LED watts', 'LED amps', 'Worst drop', 'Minimum LED voltage / position']],
    body: plan.powerPlan.runPowerPlans.map(power => [
      project.runs.find(run => run.id === power.runId)?.name ?? power.runId, `${power.voltage}V`,
      power.watts.toFixed(1), power.amps.toFixed(2), ...ledVoltageSummary(power, unitSystem),
    ]),
    rowPageBreak: 'avoid',
    theme: 'striped',
    styles: { fontSize: 7.3, cellPadding: 2.3 },
    headStyles: { fillColor: [220, 38, 38] },
  });
  let y = ((doc as PdfWithAutoTable).lastAutoTable?.finalY ?? startY) + 12;
  y = addLedFeedTable(doc, project, plan, unitSystem, y);
  autoTable(doc, {
    startY: y,
    margin: { left: MARGIN, right: MARGIN },
    head: [['Automatic PSU', 'Voltage', 'Strips', 'Load W', 'Mean Well Model', 'Qty', 'Load %']],
    body: plan.powerPlan.psuGroups.map((group) => [
      plan.powerPlan.mains.feeds.find((feed) => feed.key === group.groupId)?.label ?? group.groupId,
      group.voltage ? `${group.voltage}V` : 'Mixed',
      String(plan.powerPlan.mains.feeds.find((feed) => feed.key === group.groupId)?.runIds.length ?? group.runIds.length),
      group.groupWatts.toFixed(1),
      group.powerSupply ? `${group.powerSupply.modelNumber} ${group.powerSupply.wattage}W ${group.powerSupply.ipRating}` : 'Not selected',
      String(group.count || '—'),
      `${group.loadPercent.toFixed(1)}%`,
    ]),
    theme: 'grid',
    styles: { fontSize: 7.4, cellPadding: 2.5 },
    headStyles: { fillColor: [71, 85, 105] },
  });
  y = ((doc as PdfWithAutoTable).lastAutoTable?.finalY ?? y) + 10;
  const mains = plan.powerPlan.mains;
  autoTable(doc, {
    startY: y,
    margin: { left: MARGIN, right: MARGIN },
    head: [['AC Main', 'Voltage', 'Breaker', 'AC Load', 'Current / Limit', 'Supplies']],
    body: mains.circuits.map((main) => [
      main.name,
      `${main.voltage}V`,
      `${main.breakerRatingAmps}A`,
      `${main.acWatts.toFixed(1)}${main.hasRatedVa ? ' VA est.' : 'W'}`,
      `${main.mainsAmps.toFixed(2)}A / ${main.breakerLimitAmps.toFixed(2)}A`,
      mains.feeds.filter((feed) => feed.mainId === main.id).map((feed) => feed.label).join('; ') || '—',
    ]),
    theme: 'grid',
    styles: { fontSize: 7.4, cellPadding: 2.5 },
    headStyles: { fillColor: [146, 64, 14] },
  });
  return ((doc as PdfWithAutoTable).lastAutoTable?.finalY ?? y) + 10;
}

function addAssumptionsTable(doc: jsPDF, project: Project, startY: number): void {
  const assumptions = project.assumptions;
  autoTable(doc, {
    startY,
    margin: { left: MARGIN, right: MARGIN },
    head: [['Calculation Assumption', 'Value']],
    body: [
      ['Channels per universe', String(assumptions.channelsPerUniverse)],
      ['Art-Net indexing', assumptions.artNetUniverseIndexing],
      ['PSU max continuous load', `${assumptions.psuMaxLoadFactor * 100}%`],
      ['PSU efficiency', `${assumptions.psuEfficiency * 100}%`],
      ['Breaker max continuous load', `${assumptions.breakerMaxLoadFactor * 100}%`],
      ['Fuse multiplier', `${assumptions.fuseMultiplier * 100}%`],
      ['Wire slack factor', `${assumptions.wireSlackFactor * 100}%`],
      ['Voltage-drop limit 12/24V', `${assumptions.voltageDropLimitPercent}%`],
      ['Voltage-drop limit 5V', `${assumptions.voltageDropLimit5V}V`],
      ['Injection mode', assumptions.injectionMode],
      ['Data line warning / max', `${metersToFeet(assumptions.dataLineWarningLengthMeters ?? DEFAULT_ASSUMPTIONS.dataLineWarningLengthMeters ?? 3.6576).toFixed(1)} ft / ${metersToFeet(assumptions.dataLineMaxLengthMeters ?? DEFAULT_ASSUMPTIONS.dataLineMaxLengthMeters ?? 4.8768).toFixed(1)} ft`],
    ],
    theme: 'plain',
    styles: { fontSize: 7.5, cellPadding: 2 },
    headStyles: { fillColor: [100, 116, 139] },
  });
}

function addClientBom(doc: jsPDF, project: Project, plan: ProjectPlan, startY: number): void {
  autoTable(doc, {
    startY,
    margin: { left: MARGIN, right: MARGIN },
    head: [['Item', 'Spec', 'Qty', 'Unit Price', 'Line Total', 'Notes']],
    body: plan.bom.lines.filter((line) => !line.hidden).map((line) => [
      line.item,
      line.spec,
      bomQuantity(line),
      bomUnitPrice(project, line),
      money(project, line.extendedPrice),
      line.notes ?? '',
    ]),
    theme: 'striped',
    rowPageBreak: 'avoid',
    styles: { fontSize: 7.2, cellPadding: 2.2 },
    headStyles: { fillColor: [5, 150, 105] },
  });
  let y = ((doc as PdfWithAutoTable).lastAutoTable?.finalY ?? startY) + 12;
  if (y + 165 > pageSize(doc).height - MARGIN) {
    doc.addPage();
    y = MARGIN;
  }
  keyValueRows(doc, [
    ['Parts Subtotal', money(project, plan.bom.summary.partsSubtotal)],
    [`Markup (${project.markupPercent}%)`, money(project, plan.bom.summary.markupAmount)],
    [`Labor (${project.laborHours} hrs × ${money(project, project.laborRate)})`, money(project, plan.bom.summary.laborCost)],
    ['Taxable Subtotal', money(project, plan.bom.summary.taxableSubtotal)],
    [`Tax (${project.taxPercent}%)`, money(project, plan.bom.summary.taxAmount)],
    ['GRAND TOTAL', money(project, plan.bom.summary.grandTotal)],
    [`Deposit Due (${project.depositPercent ?? 0}%)`, money(project, plan.bom.summary.depositAmount)],
  ], MARGIN, y, 300);
}

/** Creates and downloads a standalone priced bill-of-materials PDF. */
export function exportBomPdf(project: Project, plan: ProjectPlan): void {
  const doc = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'portrait' });
  const width = pageSize(doc).width - 2 * MARGIN;
  doc.setProperties({ title: `Bill of Materials - ${project.name}`, author: 'LightCode Laboratory' });
  const { height } = pageSize(doc);
  const right = MARGIN + width;
  const ink = '#10283B';
  const teal = '#007D78';
  const muted = '#496174';
  const line = '#D9E4E8';
  function text(value: string, x: number, y: number, size: number, color = ink, bold = false, align: 'left' | 'right' = 'left') {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    doc.setTextColor(color);
    doc.text(value, x, y, { align });
  }
  const date = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
  const ref = project.id.slice(0, 8).toUpperCase();
  const items = plan.bom.lines.filter((l) => !l.hidden);
  // Wrap client and project labels, even for unusually long names.
  autoTable(doc, {
    startY: 124,
    margin: { left: MARGIN, right: MARGIN, top: 76, bottom: 62 },
    theme: 'plain',
    head: [['PROJECT', 'PREPARED FOR']],
    body: [[project.name, project.client || 'Not specified']],
    styles: { font: 'helvetica', cellPadding: { left: 0, right: 12, top: 3, bottom: 3 }, textColor: ink, fontSize: 12, fontStyle: 'bold' },
    headStyles: { fontSize: 8, textColor: teal },
    columnStyles: { 0: { cellWidth: width * 0.6 } },
  });
  const start = ((doc as PdfWithAutoTable).lastAutoTable?.finalY ?? 168) + 17;
  autoTable(doc, {
    startY: start,
    margin: { left: MARGIN, right: MARGIN, top: 76, bottom: 62 },
    theme: 'plain',
    rowPageBreak: 'avoid',
    showHead: 'everyPage',
    head: [['MATERIAL / SPECIFICATION', 'QUANTITY', 'UNIT PRICE', 'AMOUNT']],
    body: items.length
      ? items.map((l) => [[l.item, l.spec, l.notes].filter(Boolean).join('\n'), bomQuantity(l), bomUnitPrice(project, l), money(project, l.extendedPrice)])
      : [['No materials included', '', '', '']],
    styles: { font: 'helvetica', fontSize: 9, cellPadding: 9, textColor: ink, halign: 'right', valign: 'middle', lineColor: line, lineWidth: { bottom: 0.45 } },
    headStyles: { fillColor: ink, textColor: '#ffffff', fontStyle: 'bold', fontSize: 8, cellPadding: 9 },
    alternateRowStyles: { fillColor: '#F3F7F8' },
    columnStyles: { 0: { cellWidth: width - 264, halign: 'left' }, 1: { cellWidth: 74 }, 2: { cellWidth: 90 }, 3: { cellWidth: 100, fontStyle: 'bold' } },
    didParseCell: ({ section, column, cell }) => {
      if (column.index === 0) cell.styles.halign = 'left';
      if (section === 'body' && column.index === 0 && cell.text.length > 1) cell.styles.textColor = muted;
    },
  });
  let y = ((doc as PdfWithAutoTable).lastAutoTable?.finalY ?? start) + 20;
  const s = plan.bom.summary;
  const deposit = (project.depositPercent ?? 0) > 0;
  if (y + (deposit ? 178 : 150) > height - 58) {
    doc.addPage();
    y = 80;
  }
  const x = right - 283;
  text('COST SUMMARY', MARGIN, y + 12, 8, teal, true);
  text(`${items.length} ${items.length === 1 ? 'line item' : 'line items'}  /  ${project.currency}`, MARGIN, y + 30, 10, muted);
  const totals: [string, number][] = [
    ['Parts subtotal', s.partsSubtotal],
    [`Markup (${project.markupPercent}%)`, s.markupAmount],
    [`Labor (${project.laborHours} hrs x ${money(project, project.laborRate)})`, s.laborCost],
    ['Taxable subtotal', s.taxableSubtotal],
    [`Tax (${project.taxPercent}%)`, s.taxAmount],
  ];
  for (const [name, amount] of totals) {
    text(name, x + 10, y + 12, 9, muted);
    text(money(project, amount), right - 10, y + 12, 9, ink, true, 'right');
    y += 19;
  }
  y += 4;
  doc.setFillColor(teal);
  doc.roundedRect(x, y, 283, 38, 4, 4, 'F');
  text('Grand total', x + 10, y + 24, 12, '#ffffff', true);
  text(money(project, s.grandTotal), right - 10, y + 25, 16, '#ffffff', true, 'right');
  if (deposit) {
    text(`Deposit due (${project.depositPercent}%)`, x + 10, y + 57, 10, teal, true);
    text(money(project, s.depositAmount), right - 10, y + 57, 11, teal, true, 'right');
  }
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFillColor(teal);
    doc.rect(0, 0, pageSize(doc).width, 5, 'F');
    doc.roundedRect(MARGIN, 26, 29, 29, 5, 5, 'F');
    text('LC', MARGIN + 6, 45, 12, '#ffffff', true);
    text('LightCode Laboratory', MARGIN + 39, 45, 14, ink, true);
    text(`QUOTE  /  ${ref}`, right, 36, 9, teal, true, 'right');
    text(`${date}  |  ${project.currency}`, right, 51, 9, muted, false, 'right');
    if (i === 1) {
      text('Bill of Materials', MARGIN, 101, 29, ink, true);
      text('PROJECT ESTIMATE', right, 99, 9, teal, true, 'right');
    }
    doc.setDrawColor(line);
    doc.line(MARGIN, height - 48, right, height - 48);
    text(DISCLAIMER, MARGIN, height - 29, 7, muted);
    text(`${i} / ${pages}`, right, height - 29, 8, ink, true, 'right');
  }
  doc.save(`${safeName(project.name)}-bom.pdf`);
}

/** Creates and downloads the client-facing priced proposal PDF. */
export async function exportClientPdf(project: Project, plan: ProjectPlan, libraries: Libraries, unitSystem: UnitSystem): Promise<void> {
  const doc = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'portrait' });
  let y = title(doc, 'LED Installation Proposal & Technical Packet', `${project.name} · ${project.client}`);
  y = disclaimerBox(doc, y);
  const totalPixels = plan.runLoads.reduce((sum, load) => sum + load.pixels, 0);
  const totalWatts = plan.runLoads.reduce((sum, load) => sum + load.watts, 0);
  y = keyValueRows(doc, [
    ['Project', project.name],
    ['Client', project.client],
    ['Date', new Date().toLocaleDateString()],
    ['Site Notes', project.siteNotes || '—'],
  ], MARGIN, y, pageSize(doc).width - MARGIN * 2);
  keyValueRows(doc, [
    ['Total Strips', String(project.runs.length)],
    ['Total Pixels', String(totalPixels)],
    ['Estimated DC Watts', totalWatts.toFixed(1)],
    ['Mains Circuits Needed', String(plan.powerPlan.mains.circuitsNeeded)],
    ['Controllers', String(project.controllers.length)],
    ['Power Supplies', String(plan.powerPlan.psuGroups.reduce((sum, group) => sum + group.count, 0))],
    ['Grand Total', money(project, plan.bom.summary.grandTotal)],
    ['Deposit Due', money(project, plan.bom.summary.depositAmount)],
  ], MARGIN, y, pageSize(doc).width - MARGIN * 2);

  await addWiringDiagramPage(doc, project, plan, libraries, unitSystem);

  doc.addPage('a4', 'portrait');
  y = title(doc, 'Data Plan & Patch Table', project.name);
  addPatchTable(doc, plan, y);

  doc.addPage('a4', 'portrait');
  y = title(doc, 'Power Plan & Mains Summary', project.name);
  y = addPowerTables(doc, project, plan, unitSystem, y);
  if (y >= pageSize(doc).height - 190) {
    doc.addPage('a4', 'portrait');
    y = title(doc, 'Calculation Assumptions', project.name);
  }
  addAssumptionsTable(doc, project, y);

  doc.addPage('a4', 'portrait');
  y = title(doc, 'Bill of Materials & Quote', project.name);
  addClientBom(doc, project, plan, y);

  addFooters(doc);
  doc.save(`${safeName(project.name)}-client-proposal.pdf`);
}

function addInstallerPatchMap(doc: jsPDF, project: Project, plan: ProjectPlan, startY: number): void {
  const rows: string[][] = [];
  for (const controller of project.controllers) {
    const patches = plan.dataPlan.patchTable.filter((patch) => patch.controllerId === controller.id).sort((a, b) => (a.port ?? 0) - (b.port ?? 0));
    for (const patch of patches) {
      const usage = plan.dataPlan.portUsage.find((candidate) => candidate.controllerId === controller.id && candidate.port === patch.port);
      rows.push([
        controller.label,
        controller.ipAddress || 'not set',
        controller.protocol,
        `P${patch.hardwareAddress?.pixelPort ?? patch.port ?? '—'}`,
        patch.runName,
        `U${patch.startUniverse} Ch${patch.startChannel} to U${patch.endUniverse} Ch${patch.endChannel}`,
        `${patch.artNet.net}/${patch.artNet.subnet}/${patch.artNet.universe}`,
        `${patch.pixelStart}–${patch.pixelEnd}`,
        usage ? usage.maxFps.toFixed(1) : '—',
      ]);
    }
  }
  autoTable(doc, {
    startY,
    margin: { left: MARGIN, right: MARGIN },
    head: [['Controller', 'IP', 'Protocol', 'Port', 'Strip', 'Universe / Channel', 'Art-Net', 'Pixels', 'FPS']],
    body: rows,
    theme: 'striped',
    styles: { fontSize: 7.2, cellPadding: 2.2 },
    headStyles: { fillColor: [37, 99, 235] },
  });
}

function addInstallerPowerSheet(doc: jsPDF, project: Project, plan: ProjectPlan, unitSystem: UnitSystem, startY: number): void {
  autoTable(doc, {
    startY,
    margin: { left: MARGIN, right: MARGIN },
    head: [['Strip', 'Worst drop', 'Minimum LED voltage / position', 'PSU Model', 'Mains']],
    rowPageBreak: 'avoid',
    body: project.runs.map((run) => {
      const power = plan.powerPlan.runPowerPlans.find((candidate) => candidate.runId === run.id);
      const group = plan.powerPlan.psuGroups.find((candidate) => candidate.runIds.includes(run.id));
      return [
        run.name,
        ...ledVoltageSummary(power, unitSystem),
        plan.powerPlan.mains.feeds.find((feed) => feed.runIds.includes(run.id))?.model ?? group?.powerSupply?.modelNumber ?? '—',
        (() => {
          const feed = plan.powerPlan.mains.feeds.find((candidate) => candidate.runIds.includes(run.id));
          const main = feed?.mainId ? plan.powerPlan.mains.circuits.find((candidate) => candidate.id === feed.mainId) : undefined;
          return main ? `${main.name} · ${main.voltage}V` : feed ? 'Disconnected' : '-';
        })(),
      ];
    }),
    theme: 'grid',
    styles: { fontSize: 7.2, cellPadding: 2.2 },
    headStyles: { fillColor: [220, 38, 38] },
  });
  addLedFeedTable(doc, project, plan, unitSystem, ((doc as PdfWithAutoTable).lastAutoTable?.finalY ?? startY) + 12);
}

function addPullList(doc: jsPDF, plan: ProjectPlan, startY: number): void {
  autoTable(doc, {
    startY,
    margin: { left: MARGIN, right: MARGIN },
    head: [['Item', 'Spec', 'Qty', 'Unit', 'Notes']],
    body: plan.bom.lines.filter((line) => !line.hidden).map((line) => [line.item, line.spec, String(line.quantity), line.unit, line.notes ?? '']),
    theme: 'striped',
    styles: { fontSize: 7.4, cellPadding: 2.3 },
    headStyles: { fillColor: [5, 150, 105] },
  });
}

function addChecklist(doc: jsPDF, startY: number): void {
  const items = [
    'Verify every LED, controller, PSU, connector, and wire part number against manufacturer datasheets.',
    'Measure PSU output voltage before connecting strips or pixel strings.',
    'Confirm fuse rating and feed-wire gauge for each strip before energizing.',
    'Check continuity and polarity on every power-injection tap.',
    'Confirm controller IP address, protocol, output port, and universe addressing.',
    'Run full-white thermal and voltage-drop verification at final brightness cap.',
    'Seal and strain-relieve all outdoor/wet-location connections.',
    'Label PSU outputs, controller ports, fuses, and injection feeds.',
    'Photograph final wiring and record as-built deviations.',
  ];
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('Crew Installation Checklist', MARGIN, startY);
  doc.setFont('courier', 'normal');
  doc.setFontSize(9);
  items.forEach((item, index) => {
    doc.text(doc.splitTextToSize(`[ ] ${item}`, pageSize(doc).width - MARGIN * 2), MARGIN, startY + 22 + index * 26);
  });
}

/** Creates and downloads the internal installer field packet. It intentionally contains no pricing. */
export async function exportInstallerPdf(project: Project, plan: ProjectPlan, libraries: Libraries, unitSystem: UnitSystem): Promise<void> {
  const doc = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'portrait' });
  let y = title(doc, 'Installer Field Packet — No Pricing', `${project.name} · ${project.client}`);
  y = disclaimerBox(doc, y);
  const totalPixels = plan.runLoads.reduce((sum, load) => sum + load.pixels, 0);
  const totalWatts = plan.runLoads.reduce((sum, load) => sum + load.watts, 0);
  y = keyValueRows(doc, [
    ['Project', project.name],
    ['Client', project.client],
    ['Date', new Date().toLocaleDateString()],
    ['Site Notes', project.siteNotes || '—'],
    ['Strips / Pixels', `${project.runs.length} / ${totalPixels}`],
    ['Estimated DC Load', `${totalWatts.toFixed(1)} W`],
    ['Controllers / Ports', `${project.controllers.length} / ${plan.dataPlan.portUsage.length}`],
    ['Mains', `${plan.powerPlan.mains.circuits.length} configured · ${plan.powerPlan.mains.acWatts.toFixed(1)}${plan.powerPlan.mains.hasRatedVa ? ' VA est.' : 'W AC'} · ${plan.powerPlan.mains.circuitsNeeded} estimated circuit(s)`],
  ], MARGIN, y, pageSize(doc).width - MARGIN * 2);
  if (plan.validationIssues.length > 0) validationSummary(doc, plan, y);

  await addWiringDiagramPage(doc, project, plan, libraries, unitSystem);

  doc.addPage('a4', 'portrait');
  y = title(doc, 'Labeled Port / Strip Map', project.name);
  addInstallerPatchMap(doc, project, plan, y);

  doc.addPage('a4', 'portrait');
  y = title(doc, 'Power & Injection Field Sheet', project.name);
  addInstallerPowerSheet(doc, project, plan, unitSystem, y);

  doc.addPage('a4', 'portrait');
  y = title(doc, 'Parts Pull List — No Pricing', project.name);
  addPullList(doc, plan, y);

  doc.addPage('a4', 'portrait');
  y = title(doc, 'Crew Installation Checklist', project.name);
  addChecklist(doc, y);

  addFooters(doc);
  doc.save(`${safeName(project.name)}-installer-field-packet.pdf`);
}
