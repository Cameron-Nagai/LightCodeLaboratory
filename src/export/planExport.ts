import { toCanvas } from 'html-to-image';
import type { ProjectPlan } from '../engine';
import type { Project } from '../types/models';
import { pixelRatio, pngFile, type DiagramFormat } from './diagramExport';
import { draftNotice, exportNotice } from './notice';
import { fileBase, templates, type ExportOptions } from './templates';

export async function planFile(view: HTMLElement, title: string, project: Project, plan: ProjectPlan, format: DiagramFormat, options: ExportOptions, signal: AbortSignal) {
  const { name: projectName, preparedBy } = project;
  const { quality, template, original } = options;
  const filename = `${fileBase(projectName)}-${fileBase(title).toLowerCase()}`;
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;right:110%;top:0;pointer-events:none';
  host.setAttribute('aria-hidden', 'true');
  const report = view.cloneNode(true) as HTMLElement;
  report.style.width = '1800px';
  const heading = report.querySelector<HTMLElement>('[data-plan-toolbar]')!;
  if (original) {
    report.style.backgroundColor = view.closest('.dark') ? '#020617' : '#f8fafc';
    heading.textContent = `${projectName}  /  ${title}`;
    heading.style.cssText = 'font-size:24px;font-weight:700';
  } else {
    heading.remove();
    const colors = templates[template];
    // Only the off-screen copy uses the paper palette, regardless of workspace theme.
    for (const el of [report, ...report.querySelectorAll('[class*="dark:"]')]) {
      for (const cls of [...el.classList]) if (cls.startsWith('dark:')) el.classList.remove(cls);
    }
    report.style.backgroundColor = '#ffffff';
    report.style.color = colors.ink;
    report.querySelectorAll<HTMLElement>('h2, h3, summary').forEach(el => {
      el.style.color = colors.accent;
      el.style.fontFamily = template === 'folio' ? 'Georgia, serif' : template === 'mono' ? 'monospace' : 'inherit';
    });
    report.querySelectorAll('thead').forEach(el => {
      el.style.backgroundColor = colors.wash;
      el.style.color = colors.accent;
    });
  }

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
  report.querySelectorAll('[data-plan-private], button:not([aria-expanded]):not([aria-pressed])').forEach(el => el.remove());
  report.querySelectorAll<HTMLElement>('.truncate,.overflow-x-auto,.overflow-auto').forEach(el => {
    el.style.cssText += ';overflow:visible;white-space:normal;overflow-wrap:anywhere;max-height:none';
  });
  host.append(report);
  document.body.append(host);
  try {
    await document.fonts.ready;
    signal.throwIfAborted();
    for (const table of report.querySelectorAll('table')) {
      const overflow = table.scrollWidth - table.parentElement!.clientWidth;
      if (overflow > 0) report.style.width = `${report.offsetWidth + overflow + 2}px`;
    }
    const width = report.scrollWidth, height = report.scrollHeight;
    const canvas = await toCanvas(report, { width, height, pixelRatio: pixelRatio(width, height, quality), skipFonts: true });
    signal.throwIfAborted();
    if (format === 'PNG') return pngFile(canvas, filename, { ...options, title, projectName, notice: exportNotice(plan) });

    const { createReport } = await import('./pdfLayout');
    const sheets = await createReport(template, { title, projectName, preparedBy, draft: draftNotice(plan), compact: true }, { orientation: 'landscape', format: 'a3' });
    const pdf = sheets.doc;
    const scale = (original ? sheets.width - 48 : sheets.contentWidth) / canvas.width;
    const limit = Math.floor((original ? sheets.height - 56 : sheets.end - sheets.y) / scale);
    const top = report.getBoundingClientRect().top;
    const breaks = Array.from(report.querySelectorAll('tr,article,section,p,li'), el =>
      Math.ceil((el.getBoundingClientRect().bottom - top) * canvas.height / height)).sort((a, b) => b - a);
    const slice = document.createElement('canvas');
    slice.width = canvas.width;
    for (let y = 0; y < canvas.height;) {
      signal.throwIfAborted();
      const end = Math.min(y + limit, canvas.height);
      const cut = end === canvas.height ? end : breaks.find(pos => pos <= end && pos > y + limit * 0.65) ?? end;
      slice.height = cut - y;
      slice.getContext('2d')!.drawImage(canvas, 0, -y);
      if (y) pdf.addPage();
      pdf.addImage(slice, 'PNG', original ? 24 : sheets.left, original ? 20 : sheets.y, slice.width * scale, slice.height * scale);
      if (original) pdf.setFontSize(10).text(`${title}  /  ${pdf.getNumberOfPages()}`, 24, sheets.height - 14);
      y = cut;
    }
    return sheets.file(`${filename}.pdf`, original);
  } finally {
    host.remove();
  }
}
