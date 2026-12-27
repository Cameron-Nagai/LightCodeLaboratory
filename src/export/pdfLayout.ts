import { jsPDF, type jsPDFOptions } from 'jspdf';
import autoTable, { type UserOptions } from 'jspdf-autotable';
import regularUrl from '@expo-google-fonts/manrope/400Regular/Manrope_400Regular.ttf?url';
import boldUrl from '@expo-google-fonts/manrope/700Bold/Manrope_700Bold.ttf?url';
import { disclaimer } from './notice';
import { templates, type Template } from './templates';

const margin = 38;
const top = 78;
const bottom = 53;

async function fontData(url: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('Font unavailable');
  const bytes = new Uint8Array(await response.arrayBuffer());
  let data = '';
  for (let i = 0; i < bytes.length; i += 8192) data += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(data);
}

let fonts: Promise<string[]> | undefined;

interface TitleBlock {
  title: string;
  projectName: string;
  preparedBy?: string;
  reference?: string;
  draft?: string;
  compact?: boolean;
}

export async function createReport(template: Template, block: TitleBlock, options: jsPDFOptions = {}) {
  const doc = new jsPDF({ unit: 'pt', format: 'a4', compress: true, putOnlyUsedFonts: true, ...options });
  doc.setProperties({ title: `${block.title} - ${block.projectName}`, author: block.preparedBy?.trim() ?? '' });
  let font = 'helvetica';
  try {
    fonts ??= Promise.all([fontData(regularUrl), fontData(boldUrl)]);
    (await fonts).forEach((data, i) => {
      const filename = i ? 'Manrope-Bold.ttf' : 'Manrope-Regular.ttf';
      doc.addFileToVFS(filename, data);
      doc.addFont(filename, 'Manrope', i ? 'bold' : 'normal');
    });
    font = 'Manrope';
  } catch {
    // A disconnected field device can still generate a PDF with built-in fonts.
    fonts = undefined;
  }
  return new Report(doc, template, block, font);
}

export class Report {
  readonly left = margin;
  readonly colors: typeof templates[Template];
  y: number;

  constructor(readonly doc: jsPDF, readonly template: Template, private block: TitleBlock, readonly font: string) {
    this.colors = templates[template];
    this.y = block.compact ? top : 136;
  }

  get width() { return this.doc.internal.pageSize.getWidth(); }
  get height() { return this.doc.internal.pageSize.getHeight(); }
  get right() { return this.width - margin; }
  get contentWidth() { return this.width - margin * 2; }
  get end() { return this.height - bottom; }
  get contentBox() { return { x: this.left, y: this.y, width: this.contentWidth, height: this.end - this.y }; }

  page(orientation: 'portrait' | 'landscape' = 'portrait') {
    this.doc.addPage('a4', orientation);
    this.y = top;
  }

  reserve(points: number) {
    if (this.y + points > this.end) this.page();
  }

  text(value: string, x: number, y: number, size: number, options: {
    color?: string; bold?: boolean; align?: 'left' | 'right' | 'center'; font?: string; width?: number;
  } = {}) {
    const { doc } = this;
    doc.setFont(options.font ?? this.font, options.bold ? 'bold' : 'normal').setFontSize(size);
    doc.setTextColor(options.color ?? this.colors.ink);
    const line = value.replace(/[\r\n]+/g, ' ');
    const max = options.width;
    if (max && doc.getTextWidth(line) > max) {
      doc.setFontSize(Math.max(size * 0.72, size * max / doc.getTextWidth(line)));
      if (doc.getTextWidth(line) > max) {
        const first = doc.splitTextToSize(line, max - doc.getTextWidth('...'))[0];
        doc.text(`${first}...`, x, y, { align: options.align });
        return;
      }
    }
    doc.text(line, x, y, { align: options.align });
  }

  private frame(page: number, count: number, date: string) {
    const { doc, colors: c, block, left, right, width, height, template } = this;
    const brand = block.preparedBy?.trim() ?? '';
    const large = page === 1 && !block.compact;
    const studio = template === 'studio', folio = template === 'folio';
    const h = large ? 110 : 55;
    const titleSize = large ? 30 : 16;
    const reference = block.reference ? `REF  ${block.reference}` : '';
    if (studio) {
      doc.setFillColor(c.ink).rect(0, 0, width, h, 'F');
      doc.setFillColor('#30D5C2').rect(0, h - 3, width, 3, 'F');
      // The staggered light bars echo a pixel strip without using a company logo.
      for (let i = 0; i < 13; i++) {
        const bar = (large ? 8 : 3) + (i % 5) * (large ? 5 : 2);
        doc.setFillColor(i % 5 === 4 ? '#57E2CC' : '#238580')
          .roundedRect(right - 85 + i * 7, h - 13 - bar, 4, bar, 1, 1, 'F');
      }
      this.text(brand, left, large ? 33 : 19, large ? 11 : 8, { color: '#75EED8', bold: true, width: width * 0.53 });
      this.text(block.title, left, large ? 80 : 40, titleSize, { color: '#FFFFFF', bold: true, width: this.contentWidth - 124 });
      this.text([reference, date].filter(Boolean).join('   /   '), right, large ? 33 : 19, 8, { color: '#E1F3F8', align: 'right' });
    } else if (folio) {
      doc.setFillColor(c.wash).rect(0, 0, width, h, 'F');
      doc.setDrawColor(c.accent).setLineWidth(0.7).line(left, h - 3, right, h - 3);
      doc.setLineWidth(0.3).line(left, h, right, h);
      this.text(brand, left, large ? 29 : 18, large ? 10 : 8, { color: c.accent, bold: true, width: width * 0.48 });
      this.text([date, reference].filter(Boolean).join('    /    '), right, large ? 29 : 18, 8, { color: c.accent, align: 'right' });
      this.text(block.title, width / 2, large ? 80 : 41, titleSize + 3, { font: 'times', align: 'center', width: this.contentWidth });
    } else {
      const first = large ? 26 : 10;
      doc.setFillColor(c.ink).rect(left, first, 4, h - first - 11, 'F');
      doc.setDrawColor(c.ink).setLineWidth(1).line(left, h, right, h);
      this.text(brand, left + 14, first + 8, large ? 10 : 8, { bold: true, width: this.contentWidth - 134 });
      this.text(block.title, left + 14, h - 13, titleSize - 2, { bold: true, width: this.contentWidth - 134 });
      this.text(reference, right, first + 8, 9, { font: 'courier', bold: true, align: 'right' });
      this.text(date, right, h - 13, 9, { font: 'courier', align: 'right' });
    }
    doc.setDrawColor(c.rule).setLineWidth(0.65).line(left, height - 40, right, height - 40);
    this.text(block.projectName, left, height - (block.draft ? 29 : 26), 8, { bold: true, width: this.contentWidth - 98 });
    if (block.draft) this.text(block.draft, left, height - 18, 8, { color: '#B91C1C', bold: true, width: this.contentWidth - 75 });
    this.text(disclaimer, left, height - (block.draft ? 8 : 14), 7, { color: c.muted, width: this.contentWidth - 75 });
    this.text(`${page}  /  ${count}`, right, height - 22, 9, { align: 'right', bold: true, color: c.accent });
  }

  // Original layouts have no page frame, so print the notice over the bottom right corner.
  private stamp() {
    const { doc, width, height, block } = this;
    doc.setFont(this.font, 'normal').setFontSize(6);
    const lines: string[] = doc.splitTextToSize([block.draft, disclaimer].filter(Boolean).join(' '), width - 24);
    const w = Math.max(...lines.map(line => doc.getTextWidth(line)));
    const y = height - 5 - (lines.length - 1) * 7;
    doc.setFillColor('#FFFFFF').rect(width - w - 14, y - 7, w + 8, lines.length * 7 + 3, 'F');
    doc.setTextColor(block.draft ? '#B91C1C' : '#475569');
    lines.forEach((line, i) => doc.text(line, width - 10, y + i * 7, { align: 'right' }));
  }

  file(filename: string, original = false) {
    // Add chrome last so automatically paginated tables get the same page numbers and margins.
    const count = this.doc.getNumberOfPages();
    const date = new Date().toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' });
    for (let page = 1; page <= count; page++) {
      this.doc.setPage(page);
      if (original) this.stamp();
      else this.frame(page, count, date);
    }
    return new File([this.doc.output('blob')], filename, { type: 'application/pdf' });
  }

  heading(title: string, keep = 65) {
    this.reserve(keep + 28);
    const folio = this.template === 'folio';
    this.text(title, this.left, this.y + 14, folio ? 17 : 13, { bold: true, font: folio ? 'times' : this.font });
    this.y += 26;
  }

  stats(values: [string, string][]) {
    this.reserve(78);
    const { doc, colors, y } = this;
    const w = this.contentWidth / values.length;
    if (this.template === 'studio') doc.setFillColor(colors.wash).roundedRect(margin, y, this.contentWidth, 60, 7, 7, 'F');
    else doc.setDrawColor(colors.rule).setLineWidth(0.65).line(margin, y, this.right, y).line(margin, y + 60, this.right, y + 60);
    values.forEach(([name, value], i) => {
      const x = margin + i * w;
      if (i) doc.setDrawColor(colors.rule).setLineWidth(0.7).line(x, y + 9, x, y + 51);
      this.text(name.toUpperCase(), x + 12, y + 19, 8, { color: colors.muted, bold: true, width: w - 20 });
      this.text(value, x + 12, y + 43, 17, { bold: true, color: colors.accent, width: w - 20 });
    });
    this.y += 78;
  }

  private rows(options: UserOptions) {
    autoTable(this.doc, {
      startY: this.y, theme: 'plain', margin: { top, left: margin, bottom, right: margin },
      rowPageBreak: 'avoid', ...options,
    });
    this.y = (this.doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 17;
  }

  identity(client: string, label: string) {
    this.rows({
      head: [['PROJECT', label.toUpperCase()]], body: [[this.block.projectName, client || '-']],
      styles: { font: this.font, fontSize: 12, fontStyle: 'bold', textColor: this.colors.ink, cellPadding: { left: 0, right: 10, top: 2, bottom: 2 } },
      headStyles: { fontSize: 8, textColor: this.colors.accent },
      columnStyles: { 0: { cellWidth: this.contentWidth * 0.6 } },
    });
  }

  paragraph(value: string) {
    this.rows({
      body: [[value]], styles: { font: this.font, fontSize: 10, textColor: this.colors.muted, cellPadding: 0 },
      rowPageBreak: 'auto',
    });
  }

  table(head: string[], body: string[][], widths: number[], options: {
    right?: number[]; small?: boolean; linkColumn?: number; empty?: string;
  } = {}) {
    if (!body.length) {
      this.paragraph(options.empty ?? 'No items in this section.');
      return;
    }
    const { colors: c, template } = this;
    const studio = template === 'studio';
    const pad = options.small ? 4 : 7;
    const weights = widths.reduce((a, b) => a + b, 0);
    this.rows({
      head: [head], body,
      styles: {
        font: this.font, fontSize: options.small ? 8 : 9, textColor: c.ink, valign: 'middle',
        cellPadding: pad, lineColor: c.rule, lineWidth: { bottom: 0.5 },
      },
      headStyles: {
        fontStyle: 'bold', fontSize: options.small ? 7.5 : 8, textColor: studio ? '#FFFFFF' : c.accent,
        fillColor: studio ? c.ink : c.wash, lineWidth: { bottom: template === 'mono' ? 1 : 0.5 },
      },
      columnStyles: Object.fromEntries(widths.map((w, i) => [i, { cellWidth: w / weights * this.contentWidth }])),
      didParseCell: ({ cell, column, section }) => {
        if (options.right?.includes(column.index)) cell.styles.halign = 'right';
        if (section !== 'body') return;
        if (column.index === 0) cell.styles.fontStyle = 'bold';
        if (column.index === options.linkColumn) {
          cell.styles.fontSize = 7.5;
          cell.styles.textColor = c.accent;
        }
      },
      didDrawCell: ({ cell, column, section }) => {
        if (section !== 'body' || column.index !== options.linkColumn) return;
        const url = String(cell.raw);
        if (/^https?:\/\/[^\s]+$/i.test(url)) this.doc.link(cell.x, cell.y, cell.width, cell.height, { url });
      },
    });
  }
}
