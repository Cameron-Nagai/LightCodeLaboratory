import type { Rect } from '@xyflow/react';

export function pageTransform(page: Rect) {
  return `translate(${-page.x}px, ${-page.y}px)`;
}

const noticeSize = { width: 250, height: 62 };
const noticeInset = 29;

/** Picks the page corner where the notice covers the fewest cards and cable labels. */
export function noticeCorner(page: Rect, items: Rect[]) {
  const right = page.width - noticeInset - noticeSize.width;
  const bottom = page.height - noticeInset - noticeSize.height;
  const corners = [[right, bottom], [noticeInset, bottom], [right, noticeInset], [noticeInset, noticeInset]]
    .map(([x, y]) => ({ x, y, covered: items.filter(item => item.x < page.x + x + noticeSize.width && item.x + item.width > page.x + x
      && item.y < page.y + y + noticeSize.height && item.y + item.height > page.y + y).length }));
  return corners.reduce((best, corner) => corner.covered < best.covered ? corner : best);
}

// Keep the live editor untouched. Each print sheet clips a full-detail viewport
// in diagram coordinates, independently of the user's current pan and zoom.
export function prepareDiagramPrint(viewport: HTMLElement, pages: Rect[], notice: string) {
  if (!pages.length) return;
  const { width, height } = pages[0];
  const origin = viewport.getBoundingClientRect();
  const zoom = new DOMMatrix(getComputedStyle(viewport).transform).a || 1;
  const items = Array.from(viewport.querySelectorAll('.react-flow__node, .cable-badge'), element => {
    const rect = element.getBoundingClientRect();
    return { x: (rect.left - origin.left) / zoom, y: (rect.top - origin.top) / zoom, width: rect.width / zoom, height: rect.height / zoom };
  });
  const output = document.createElement('div');
  output.id = 'diagram-print';
  output.className = 'wiring-canvas';
  const style = document.createElement('style');
  style.textContent = `
    #diagram-print { display: none }
    @media print {
      @page { size: ${width / 96}in ${height / 96}in; margin: 0 }
      html, body { margin: 0; height: auto; overflow: visible; background: white }
      body > :not(#diagram-print) { display: none !important }
      #diagram-print { display: block; print-color-adjust: exact; -webkit-print-color-adjust: exact }
      #diagram-print .react-flow {
        position: relative; width: ${width}px; height: ${height}px;
        overflow: hidden; background: white; break-inside: avoid;
      }
      #diagram-print .print-notice {
        position: absolute; z-index: 10; margin: 0; width: ${noticeSize.width}px; padding: 4px 6px;
        background: white; color: ${notice.startsWith('DRAFT') ? '#b91c1c' : '#475569'}; font: 600 9px/1.3 sans-serif;
      }
      #diagram-print .react-flow + .react-flow { break-before: page }
      #diagram-print :is(.lucide-grip-vertical, .react-flow__nodesselection, .react-flow__edgeupdater) { display: none }
    }`;
  output.append(style);
  pages.forEach((page, index) => {
    const sheet = document.createElement('div');
    sheet.className = 'react-flow';
    const copy = viewport.cloneNode(true) as HTMLElement;
    copy.style.transform = pageTransform(page);
    // SVG wire crossing masks must resolve inside their own copy.
    for (const mask of copy.querySelectorAll('mask[id]')) mask.id = `sheet-${index}-${mask.id}`;
    for (const path of copy.querySelectorAll('[mask]')) {
      path.setAttribute('mask', path.getAttribute('mask')!.replace('url(#', `url(#sheet-${index}-`));
    }
    const label = document.createElement('p');
    label.className = 'print-notice';
    label.textContent = notice;
    const { x, y } = noticeCorner(page, items);
    label.style.cssText = `left:${x}px;top:${y}px`;
    sheet.append(copy, label);
    output.append(sheet);
  });
  document.body.append(output);
  return () => output.remove();
}
