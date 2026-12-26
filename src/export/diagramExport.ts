import { toCanvas } from 'html-to-image';
import type { Rect } from '@xyflow/react';
import { pageTransform } from './diagramPages';
import { maxImageBytes } from '../sharing/schema';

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

export function normalizePdfText(svg: SVGSVGElement): void {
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

export async function downloadDiagram(source: HTMLElement | SVGSVGElement, projectName: string, format: DiagramFormat, quality: ExportQuality = 'medium', pages?: Rect[]) {
  const schematic = source instanceof SVGSVGElement;
  const name = projectName.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'project';
  const filename = `${name}-${schematic ? 'wiring-schematic' : 'wiring-layout'}`;
  if (format === 'PDF' && !schematic && pages?.length) {
    const { jsPDF } = await import('jspdf');
    const { width, height } = pages[0];
    const size: [number, number] = [width / 96, height / 96];
    const orientation = width > height ? 'landscape' : 'portrait';
    const doc = new jsPDF({ unit: 'in', format: size, orientation, compress: true });
    // Render one sheet at a time, never a giant bitmap spanning empty regions.
    for (const [index, page] of pages.entries()) {
      if (index) doc.addPage(size, orientation);
      const sheet = await renderRegion(source, page, quality, true);
      doc.addImage(sheet, 'PNG', 0, 0, size[0], size[1]);
      sheet.width = sheet.height = 0;
    }
    doc.save(`${filename}.pdf`);
    return;
  }
  const output = schematic ? source : await editorCanvas(source, quality);
  if (format === 'PDF') {
    const { jsPDF } = await import('jspdf');
    const { width, height } = output instanceof SVGSVGElement ? output.viewBox.baseVal : output;
    const doc = new jsPDF({ unit: 'pt', format: 'a4', orientation: width >= height ? 'landscape' : 'portrait', compress: true });
    const page = doc.internal.pageSize;
    const scale = Math.min((page.width - 40) / width, (page.height - 40) / height);
    const w = width * scale, h = height * scale;
    const x = (page.width - w) / 2, y = (page.height - h) / 2;
    if (output instanceof SVGSVGElement) {
      const { svg2pdf } = await import('svg2pdf.js');
      const printable = output.cloneNode(true) as SVGSVGElement;
      normalizePdfText(printable);
      await svg2pdf(printable, doc, { x, y, width: w, height: h });
    } else {
      doc.addImage(output, 'PNG', x, y, w, h);
    }
    doc.save(`${filename}.pdf`);
    return;
  }
  const image = output instanceof SVGSVGElement ? await schematicCanvas(output, quality) : output;
  await savePng(image, filename);
}

async function encodePng(image: HTMLCanvasElement) {
  const blob = await new Promise<Blob | null>(resolve => image.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Could not encode PNG.');
  return blob;
}

export async function diagramSnapshot(source: HTMLElement | SVGSVGElement) {
  let canvas = source instanceof SVGSVGElement
    ? await schematicCanvas(source, 'medium')
    : await editorCanvas(source, 'medium');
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

export async function savePng(image: HTMLCanvasElement, filename: string) {
  const blob = await encodePng(image);
  const anchor = document.createElement('a');
  anchor.href = URL.createObjectURL(blob);
  anchor.download = `${filename}.png`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
}
