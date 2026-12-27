import { useRef, useState } from 'react';
import { FileText, Image } from 'lucide-react';
import type { ProjectPlan } from '../engine';
import type { DiagramFormat } from '../export/diagramExport';
import { designDraft } from '../export/notice';
import { useAppStore } from '../store/useAppStore';
import type { Project } from '../types/models';
import { ExportPreview, type ExportRequest } from './ExportPreview';

export function PlanExports({ title, project, plan }: { title: string; project: Project; plan: ProjectPlan }) {
  const recordUsage = useAppStore(state => state.recordUsage);
  const toolbar = useRef<HTMLDivElement>(null);
  const [pending, setPending] = useState<ExportRequest>();

  function preview(format: DiagramFormat) {
    setPending({
      title, format, quality: true, artwork: 'framed', draft: designDraft(plan),
      description: 'Uses the current plan settings, visible sections and filters.',
      generate: async (options, signal) => {
        const { planFile } = await import('../export/planExport');
        const view = toolbar.current?.parentElement;
        if (!view) throw new Error('Plan unavailable.');
        return planFile(view, title, project, plan, format, options, signal);
      },
      downloaded: () => recordUsage('plan_exported', project.id),
    });
  }

  return <div ref={toolbar} data-plan-toolbar className="flex flex-wrap items-center gap-2">
    <h2 className="mr-auto font-semibold">{title}</h2>
    {(['PDF', 'PNG'] as const).map(format => {
      const Icon = format === 'PDF' ? FileText : Image;
      return <button key={format} type="button" aria-label={`Export ${title} as ${format}`} aria-haspopup="dialog"
        onClick={() => preview(format)}
        className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium hover:border-sky-500 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900">
        <Icon size={15} />{format}
      </button>;
    })}
    {pending && <ExportPreview request={pending} close={() => setPending(undefined)} />}
  </div>;
}
