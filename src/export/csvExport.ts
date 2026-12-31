import type { ProjectPlan } from '../engine';
import type { Project } from '../types/models';
import { exportNotice } from './notice';

function csvCell(value: unknown): string {
  if (value === undefined || value === null) return '';
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(rows: unknown[][]): string {
  return rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
}

export function textFile(filename: string, content: string, mimeType = 'text/plain'): File {
  return new File([content], filename, { type: `${mimeType};charset=utf-8` });
}

/** Generates an RFC 4180-style BOM CSV. Hidden audit lines are intentionally omitted. */
export function generateBomCsv(project: Project, plan: ProjectPlan): string {
  const rows: unknown[][] = [[
    'Category', 'Item', 'Spec', 'Quantity', 'Unit', 'Unit Price', 'Line Total', 'Supplier Link', 'Notes',
  ]];
  for (const line of plan.bom.lines.filter((candidate) => !candidate.hidden)) {
    rows.push([
      line.category,
      line.item,
      line.spec,
      line.quantity,
      line.unit,
      line.unitPrice.toFixed(line.category === 'led' && line.unit === 'ft' ? 8 : 2),
      line.extendedPrice.toFixed(2),
      line.supplierLink ?? '',
      line.notes ?? '',
    ]);
  }
  rows.push(
    [],
    ['Summary', 'Parts Subtotal', '', '', '', '', plan.bom.summary.partsSubtotal.toFixed(2), '', ''],
    ['Summary', `Markup (${project.markupPercent}%)`, '', '', '', '', plan.bom.summary.markupAmount.toFixed(2), '', ''],
    ['Summary', `Labor (${project.laborHours} hrs)`, '', '', '', '', plan.bom.summary.laborCost.toFixed(2), '', ''],
    ['Summary', `Tax (${project.taxPercent}%)`, '', '', '', '', plan.bom.summary.taxAmount.toFixed(2), '', ''],
    ['Summary', 'Grand Total', '', '', '', '', plan.bom.summary.grandTotal.toFixed(2), '', ''],
    ['Summary', `Deposit (${project.depositPercent ?? 0}%)`, '', '', '', '', plan.bom.summary.depositAmount.toFixed(2), '', ''],
    [],
    ['Notice', exportNotice(plan)],
  );
  return toCsv(rows);
}

/** Generates the controller patch table CSV using displayed universe/channel coordinates. */
export function generatePatchTableCsv(_project: Project, plan: ProjectPlan): string {
  const rows: unknown[][] = [[
    'Strip', 'Controller', 'Port', 'Receiver', 'Receiver RJ45', 'Receiver Output', 'Protocol', 'IP Address', 'Start Universe', 'Start Channel', 'End Universe', 'End Channel',
    'Pixel Start', 'Pixel End', 'Pixel Count', 'Channels', 'Art-Net Net', 'Art-Net Subnet', 'Art-Net Universe',
  ]];
  for (const patch of plan.dataPlan.patchTable) {
    rows.push([
      patch.runName,
      patch.controllerLabel ?? 'Unassigned',
      patch.hardwareAddress?.pixelPort ?? patch.port ?? '',
      patch.receiverLabel ?? '',
      patch.hardwareAddress?.senderJack ?? patch.senderPort ?? '',
      patch.receiverOutput ?? '',
      patch.protocol ?? '',
      patch.ipAddress ?? '',
      patch.startUniverse,
      patch.startChannel,
      patch.endUniverse,
      patch.endChannel,
      patch.pixelStart,
      patch.pixelEnd,
      patch.pixelCount,
      patch.channels,
      patch.artNet.net,
      patch.artNet.subnet,
      patch.artNet.universe,
    ]);
  }
  for (const issue of plan.validationIssues) {
    if (issue.code === 'split-data-output') rows.push(['Warning', issue.message]);
  }
  rows.push([], ['Notice', exportNotice(plan)]);
  return toCsv(rows);
}
