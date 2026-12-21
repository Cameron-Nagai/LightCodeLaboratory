import { toCanvas } from 'html-to-image';
import { pixelRatio, savePng, type DiagramFormat, type ExportQuality } from './diagramExport';

export async function downloadPlan(view: HTMLElement, title: string, projectName: string, format: DiagramFormat, quality: ExportQuality = 'medium') {
  const filename = `${projectName.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'project'}-${title.toLowerCase().replace(' ', '-')}`;
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;right:110%;top:0;pointer-events:none';
  host.setAttribute('aria-hidden', 'true');
  if (view.closest('.dark')) host.className = 'dark';
  const report = view.cloneNode(true) as HTMLElement;
  report.style.width = '1800px';
  report.style.backgroundColor = host.className ? '#020617' : '#f8fafc';
  const heading = report.querySelector<HTMLElement>('[data-plan-toolbar]')!;
  heading.textContent = `${projectName}  /  ${title}`;
  heading.style.cssText = 'font-size:24px;font-weight:700';

  // Native select state isn't preserved by cloneNode or SVG serialization.
  const controls = view.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('select,input,textarea');
  report.querySelectorAll('select,input,textarea').forEach((copy, index) => {
    const control = controls[index];
    const value = document.createElement('strong');
    value.style.cssText = 'font-size:14px;white-space:normal;overflow-wrap:anywhere;margin:0 4px';
    value.textContent = control instanceof HTMLSelectElement ? control.selectedOptions[0]?.text ?? ''
      : control instanceof HTMLInputElement && ['checkbox', 'radio'].includes(control.type)
        ? control.checked ? 'Yes' : 'No' : control.value;
    copy.replaceWith(value);
  });
  report.querySelectorAll('button:not([aria-expanded]):not([aria-pressed])').forEach(button => button.remove());
  report.querySelectorAll<HTMLElement>('.truncate,.overflow-x-auto,.overflow-auto').forEach(el => {
    el.style.cssText += ';overflow:visible;white-space:normal;overflow-wrap:anywhere;max-height:none';
  });
  host.append(report);
  document.body.append(host);
  try {
    await document.fonts.ready;
    for (const table of report.querySelectorAll('table')) {
      const overflow = table.scrollWidth - table.parentElement!.clientWidth;
      if (overflow > 0) report.style.width = `${report.offsetWidth + overflow + 2}px`;
    }
    const width = report.scrollWidth, height = report.scrollHeight;
    const canvas = await toCanvas(report, { width, height, pixelRatio: pixelRatio(width, height, quality), skipFonts: true });
    if (format === 'PNG') return await savePng(canvas, filename);

    const { jsPDF } = await import('jspdf');
    const pdf = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a3', compress: true });
    const page = pdf.internal.pageSize;
    const scale = (page.width - 48) / canvas.width;
    const limit = Math.floor((page.height - 56) / scale);
    const top = report.getBoundingClientRect().top;
    const breaks = Array.from(report.querySelectorAll('tr,article,section,p,li'), el =>
      Math.ceil((el.getBoundingClientRect().bottom - top) * canvas.height / height)).sort((a, b) => b - a);
    const slice = document.createElement('canvas');
    slice.width = canvas.width;
    for (let y = 0; y < canvas.height;) {
      const end = Math.min(y + limit, canvas.height);
      const cut = end === canvas.height ? end : breaks.find(pos => pos <= end && pos > y + limit * 0.65) ?? end;
      slice.height = cut - y;
      slice.getContext('2d')!.drawImage(canvas, 0, -y);
      if (y) pdf.addPage();
      pdf.addImage(slice, 'PNG', 24, 20, slice.width * scale, slice.height * scale);
      pdf.setFontSize(10).text(`${title}  /  ${pdf.getNumberOfPages()}`, 24, page.height - 14);
      y = cut;
    }
    pdf.save(`${filename}.pdf`);
  } finally {
    host.remove();
  }
}
