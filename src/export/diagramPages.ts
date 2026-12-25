import type { Rect } from '@xyflow/react';

export function pageTransform(page: Rect) {
  return `translate(${-page.x}px, ${-page.y}px)`;
}

// Keep the live editor untouched. Each print sheet clips a full-detail viewport
// in diagram coordinates, independently of the user's current pan and zoom.
export function prepareDiagramPrint(viewport: HTMLElement, pages: Rect[]) {
  if (!pages.length) return;
  const { width, height } = pages[0];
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
    sheet.append(copy);
    output.append(sheet);
  });
  document.body.append(output);
  return () => output.remove();
}
