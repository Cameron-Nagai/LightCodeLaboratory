import { toCanvas } from 'html-to-image';
import type { Rect } from '@xyflow/react';
import type { jsPDF } from 'jspdf';
import type { ProjectPlan } from '../engine';
import type { Project } from '../types/models';
import { pageTransform } from './diagramPages';
import { maxImageBytes } from '../sharing/schema';
import { draftNotice, exportNotice } from './notice';
import { fileBase, templates, type ExportOptions, type Template } from './templates';

export type DiagramFormat = 'PDF' | 'PNG';
export type ExportQuality = 'low' | 'medium' | 'high' | 'max';

export interface ExportQualityOption {
  id: ExportQuality;
  label: string;
  description: string;
  maxScale: number;
  maxSide: number;
  maxPixels: number;
}

export const EXPORT_QUALITY_OPTIONS: readonly ExportQualityOption[] = [
  { id: 'low', label: 'Low', description: '1x scale · Smallest file size, fastest export', maxScale: 1, maxSide: 4096, maxPixels: 8_000_000 },
  { id: 'medium', label: 'Medium', description: '2x scale · Balanced clarity and file size', maxScale: 2, maxSide: 8192, maxPixels: 16_000_000 },
  { id: 'high', label: 'High', description: '3x scale · Crisp labels for zooming and printing', maxScale: 3, maxSide: 12288, maxPixels: 36_000_000 },
  { id: 'max', label: 'Max', description: '4x scale · Sharpest output (larger file, slower)', maxScale: 4, maxSide: 16384, maxPixels: 64_000_000 },
];

// Keep large projects within browser canvas dimension and memory limits.
export function pixelRatio(width: number, height: number, quality: ExportQuality = 'medium') {
  const preset = EXPORT_QUALITY_OPTIONS.find(option => option.id === quality) ?? EXPORT_QUALITY_OPTIONS[1];
  return Math.min(preset.maxScale, preset.maxSide / Math.max(width, height), Math.sqrt(preset.maxPixels / (width * height)));
}

async function editorCanvas(viewport: HTMLElement, quality: ExportQuality) {
  // Measure paths too: a wire can curve outside the outermost cards.
  const origin = viewport.getBoundingClientRect();
  const zoom = new DOMMatrix(getComputedStyle(viewport).transform).a;
  const items = viewport.querySelectorAll('.react-flow__node, .react-flow__edge, .cable-badge');
  if (!items.length || !zoom) throw new Error('Diagram is not ready.');
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const item of items) {
    const rect = item.getBoundingClientRect();
    left = Math.min(left, rect.left);
    top = Math.min(top, rect.top);
    right = Math.max(right, rect.right);
    bottom = Math.max(bottom, rect.bottom);
  }
  const padding = 40;
  const width = Math.ceil((right - left) / zoom) + padding * 2;
  const height = Math.ceil((bottom - top) / zoom) + padding * 2;
  const x = padding + (origin.left - left) / zoom;
  const y = padding + (origin.top - top) / zoom;
  return renderRegion(viewport, { x: -x, y: -y, width, height }, quality);
}

function renderRegion(viewport: HTMLElement, region: Rect, quality: ExportQuality, paper = false) {
  const { width, height } = region;
  return toCanvas(viewport, {
    width, height, pixelRatio: pixelRatio(width, height, quality),
    style: { transform: pageTransform(region), transformOrigin: '0 0' },
    backgroundColor: paper ? '#ffffff' : viewport.closest('.dark') ? '#0f1e32' : '#f8fafc',
    filter: element => !element.classList?.contains('lucide-grip-vertical'),
  });
}

async function schematicCanvas(svg: SVGSVGElement, quality: ExportQuality) {
  const { width, height } = svg.viewBox.baseVal;
  const ratio = pixelRatio(width, height, quality);
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(width * ratio);
  canvas.height = Math.ceil(height * ratio);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas unavailable.');
  context.imageSmoothingQuality = 'high';
  const source = new XMLSerializer().serializeToString(svg);
  const url = URL.createObjectURL(new Blob([source], { type: 'image/svg+xml' }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function normalizePdfText(svg: SVGSVGElement): void {
  // A single unsupported glyph can make jsPDF encode the entire label as UTF-16
  // for a single-byte font. Only transliterate the PDF copy, not the live SVG.
  const symbols: Record<string, string> = { '→': '->', '←': '<-', '≤': '<=', '≥': '>=', '−': '-', 'ΔV': 'Drop' };
  for (const text of svg.querySelectorAll('text')) {
    if (text.getAttribute('font-weight') === '600') text.setAttribute('font-weight', '700');
    const nodes = svg.ownerDocument.createTreeWalker(text, NodeFilter.SHOW_TEXT);
    for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
      node.nodeValue = node.nodeValue!.replace(/ΔV|[→←≤≥−]/g, symbol => symbols[symbol]);
    }
  }
}

function fitDiagram(width: number, height: number, box: Rect) {
  const scale = Math.min(box.width / width, box.height / height);
  const w = width * scale, h = height * scale;
  return { x: box.x + (box.width - w) / 2, y: box.y + (box.height - h) / 2, width: w, height: h };
}

// The installation package supplies a print-only SVG, while the diagram editor
// supplies its live SVG or canvas. Never normalize labels on the live drawing.
export async function drawDiagram(doc: jsPDF, source: SVGSVGElement | HTMLCanvasElement | string, box: Rect) {
  if (typeof source === 'string') {
    const svg = new DOMParser().parseFromString(source, 'image/svg+xml').querySelector('svg');
    if (!svg) throw new Error('Could not render the wiring schematic.');
    source = document.importNode(svg, true);
  } else if (source instanceof SVGSVGElement) {
    source = source.cloneNode(true) as SVGSVGElement;
  }
  const { width, height } = source instanceof SVGSVGElement ? source.viewBox.baseVal : source;
  const { x, y, width: w, height: h } = fitDiagram(width, height, box);
  if (source instanceof SVGSVGElement) {
    const { svg2pdf } = await import('svg2pdf.js');
    normalizePdfText(source);
    source.setAttribute('width', String(w));
    source.setAttribute('height', String(h));
    await svg2pdf(source, doc, { x, y, width: w, height: h });
  } else {
    doc.addImage(source, 'PNG', x, y, w, h);
  }
}

function styledSchematic(source: SVGSVGElement, template: Template) {
  const svg = source.cloneNode(true) as SVGSVGElement;
  const title = svg.querySelector('text');
  if (!title) return svg;
  const colors = templates[template];
  const bar = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  bar.setAttribute('width', '100%');
  bar.setAttribute('height', '50');
  bar.setAttribute('fill', template === 'studio' ? colors.ink : colors.wash);
  title.before(bar);
  title.setAttribute('font-family', template === 'folio' ? 'serif' : template === 'mono' ? 'monospace' : 'sans-serif');
  title.setAttribute('fill', template === 'studio' ? '#75EED8' : colors.accent);
  return svg;
}

export async function diagramFile(source: HTMLElement | SVGSVGElement, project: Project, plan: ProjectPlan, format: DiagramFormat | 'SVG',
  options: ExportOptions, signal: AbortSignal, pages?: Rect[]) {
  const { name: projectName, preparedBy } = project;
  const { quality, original, template } = options;
  const schematic = source instanceof SVGSVGElement;
  const filename = `${fileBase(projectName)}-${schematic ? 'wiring-schematic' : 'wiring-layout'}`;
  const title = schematic ? 'Wiring schematic' : 'Wiring layout';
  if (format !== 'PDF') {
    if (schematic) {
      const svg = original ? source : styledSchematic(source, template);
      if (format === 'SVG') return new File([new XMLSerializer().serializeToString(svg)], `${filename}.svg`, { type: 'image/svg+xml' });
      return pngFile(await schematicCanvas(svg, quality), filename);
    }
    if (format === 'SVG') throw new Error('Schematic unavailable.');
    return pngFile(await editorCanvas(source, quality), filename, { ...options, title, projectName, notice: exportNotice(plan) });
  }
  if (pages && !pages.length) throw new Error('Add a module before exporting pages.');
  const output = schematic ? source : pages ? undefined : await editorCanvas(source, quality);
  const { width, height } = output instanceof SVGSVGElement ? output.viewBox.baseVal : output ?? pages![0];
  const size = pages ? [width * 72 / 96, height * 72 / 96] : 'a4';
  const orientation = width >= height ? 'landscape' : 'portrait';
  const { createReport } = await import('./pdfLayout');
  const report = await createReport(template, { title, projectName, preparedBy, draft: draftNotice(plan), compact: true }, { format: size, orientation });
  const { doc } = report;
  const box = original ? { x: 0, y: 0, width: report.width, height: report.height } : report.contentBox;
  if (output) {
    await drawDiagram(doc, output, box);
  } else if (pages && !schematic) {
    // Render one occupied sheet at a time, keeping the user's paper size and page cuts.
    for (const [index, page] of pages.entries()) {
      signal.throwIfAborted();
      if (index) doc.addPage(size, orientation);
      const sheet = await renderRegion(source, page, quality, true);
      signal.throwIfAborted();
      await drawDiagram(doc, sheet, box);
      sheet.width = sheet.height = 0;
    }
  }
  return report.file(`${filename}.pdf`, original);
}

async function encodePng(image: HTMLCanvasElement) {
  const blob = await new Promise<Blob | null>(resolve => image.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Could not encode PNG.');
  return blob;
}

export async function diagramSnapshot(source: HTMLElement | SVGSVGElement, notice: string) {
  let canvas = source instanceof SVGSVGElement
    ? await schematicCanvas(source, 'medium')
    : framePng(await editorCanvas(source, 'medium'), 'medium', notice);
  let image = await encodePng(canvas);
  // Resize before previewing, so the owner sees the exact pixels that will be shared.
  for (let attempt = 0; image.size > maxImageBytes && attempt < 3; attempt++) {
    const scale = Math.min(0.8, Math.sqrt(maxImageBytes / image.size) * 0.9);
    const smaller = document.createElement('canvas');
    smaller.width = Math.max(1, Math.floor(canvas.width * scale));
    smaller.height = Math.max(1, Math.floor(canvas.height * scale));
    const context = smaller.getContext('2d');
    if (!context) throw new Error('Canvas unavailable.');
    context.drawImage(canvas, 0, 0, smaller.width, smaller.height);
    image = await encodePng(smaller);
    canvas = smaller;
  }
  return new File([image], 'wiring-diagram.png', { type: 'image/png' });
}

// Use only the approved snapshot, never the live diagram or its project metadata.
export async function diagramSnapshotPdf(image: Blob, width: number, height: number) {
  const [{ jsPDF }, bytes] = await Promise.all([import('jspdf'), image.arrayBuffer()]);
  const doc = new jsPDF({
    orientation: width >= height ? 'landscape' : 'portrait', unit: 'pt', format: 'a4', putOnlyUsedFonts: true,
  });
  const page = doc.internal.pageSize;
  const box = fitDiagram(width, height, { x: 18, y: 18, width: page.width - 36, height: page.height - 36 });
  doc.addImage(new Uint8Array(bytes), 'PNG', box.x, box.y, box.width, box.height, undefined, 'FAST');
  return new File([doc.output('blob')], 'wiring-diagram.pdf', { type: 'application/pdf' });
}

/** Adds an optional title bar and a notice that stays with the image when it is shared. */
function framePng(image: HTMLCanvasElement, quality: ExportQuality, notice: string, titleBar?: { template: Template; title: string; projectName: string }) {
  const { width, height } = image;
  const header = titleBar ? Math.round(width * 0.054) : 0;
  const footer = Math.max(18, Math.round(width * 0.022));
  const total = height + header + footer;
  const ratio = Math.min(1, pixelRatio(width, total, quality));
  const page = document.createElement('canvas');
  page.width = Math.ceil(width * ratio);
  page.height = Math.ceil(total * ratio);
  const context = page.getContext('2d');
  if (!context) throw new Error('Canvas unavailable.');
  context.scale(ratio, ratio);
  context.drawImage(image, 0, header);
  context.fillStyle = '#ffffff';
  context.fillRect(0, header + height, width, footer);
  context.fillStyle = notice.startsWith('DRAFT') ? '#b91c1c' : '#475569';
  context.font = `bold ${footer * 0.5}px sans-serif`;
  context.fillText(notice, footer * 0.5, header + height + footer * 0.68, width - footer);
  if (titleBar) {
    const { template, projectName, title } = titleBar;
    const colors = templates[template];
    context.fillStyle = template === 'studio' ? colors.ink : colors.wash;
    context.fillRect(0, 0, width, header);
    context.fillStyle = template === 'studio' ? '#75EED8' : colors.accent;
    const face = template === 'folio' ? 'serif' : template === 'mono' ? 'monospace' : 'sans-serif';
    context.font = `bold ${header * 0.44}px ${face}`;
    context.fillText(title, header * 0.45, header * 0.66, width * 0.4);
    context.font = `${header * 0.32}px ${face}`;
    context.textAlign = 'right';
    context.fillText(projectName, width - header * 0.45, header * 0.63, width * 0.52);
  }
  image.width = image.height = 0;
  return page;
}

export async function pngFile(image: HTMLCanvasElement, filename: string, frame?: ExportOptions & { title: string; projectName: string; notice: string }) {
  const page = frame ? framePng(image, frame.quality, frame.notice, frame.original ? undefined : frame) : image;
  return new File([await encodePng(page)], `${filename}.png`, { type: 'image/png' });
}
