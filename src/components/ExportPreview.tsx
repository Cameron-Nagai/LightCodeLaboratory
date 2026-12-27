import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Check, Download, Expand, FileSearch, LoaderCircle, Shrink, X } from 'lucide-react';
import { EXPORT_QUALITY_OPTIONS, type ExportQuality } from '../export/diagramExport';
import { templates, type ExportOptions, type Template } from '../export/templates';
import type { Draft } from '../export/notice';
import { DiagramImage } from '../sharing/DiagramImage';
import { DraftWarning } from './DraftWarning';
import { PdfPreview } from './PdfPreview';
import { usePhoneLayout } from './layout/usePhoneLayout';
import './exportPreview.css';

export interface ExportRequest {
  title: string;
  format: 'PDF' | 'PNG' | 'SVG' | 'CSV' | 'JSON' | 'TXT';
  description: string;
  quality?: boolean;
  artwork?: 'framed' | 'original';
  draft?: Draft;
  generate: (options: ExportOptions, signal: AbortSignal) => Promise<File> | File;
  downloaded?: () => void;
}

const preference = 'led-install-planner:document-template';
const templateIds = Object.keys(templates) as Template[];
const textLayouts = { studio: 'Two lines per run', folio: 'Stacked run details', mono: 'Compact rows' };

function preferredTemplate() {
  try {
    const saved = localStorage.getItem(preference);
    return templateIds.find(id => id === saved) ?? 'studio';
  } catch { return 'studio'; }
}

interface Props {
  request: ExportRequest;
  close: () => void;
  picker?: ReactNode;
  details?: ReactNode;
}

export function ExportPreview(props: Props) {
  const { request, close } = props;
  // Ask once per export, not again when switching documents or editing the quote.
  const [confirmed, setConfirmed] = useState(!request.draft);
  if (request.draft && !confirmed) return <DraftWarning draft={request.draft} action="Export" proceed={() => setConfirmed(true)} cancel={close} />;
  return <Preview {...props} />;
}

function Preview({ request, close, picker, details }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const phone = usePhoneLayout();
  const [template, setTemplate] = useState<Template>(preferredTemplate);
  const [original, setOriginal] = useState(request.artwork === 'original');
  const [quality, setQuality] = useState<ExportQuality>(phone ? 'medium' : 'high');
  const [expanded, setExpanded] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const visual = ['PDF', 'PNG', 'SVG'].includes(request.format);
  const hasTemplates = visual || request.format === 'TXT';
  const job = useMemo(() => ({ request, options: { template, original, quality }, attempt }),
    [request, template, original, quality, attempt]);
  const [result, setResult] = useState<{ job: typeof job; file: File; url: string; text?: string }>();
  const [error, setError] = useState<{ job: typeof job; message: string }>();
  const current = result?.job === job && error?.job !== job ? result : undefined;

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let url: string | undefined;
    // A changed setting invalidates the old download immediately, even if
    // a slower capture finishes after the next template has been selected.
    const timer = setTimeout(async () => {
      try {
        const file = await job.request.generate(job.options, controller.signal);
        const text = visual ? undefined : await file.text();
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(file);
        setResult({ job, file, url, text });
      } catch (cause) {
        if (!controller.signal.aborted) setError({ job, message: cause instanceof Error ? cause.message : 'Could not prepare this file.' });
      }
    }, 130);
    return () => {
      clearTimeout(timer);
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [job, visual]);

  function choose(id: Template) {
    setTemplate(id);
    setOriginal(false);
    try { localStorage.setItem(preference, id); } catch { /* Session only. */ }
  }

  return createPortal(<dialog ref={dialog} className="export-preview" aria-label="Export preview"
    onCancel={event => { event.preventDefault(); close(); }} onClick={event => { if (event.target === dialog.current) close(); }}>
    <div className="preview-shell">
      <header>
        <FileSearch size={20} className="text-sky-600 dark:text-sky-400" />
        <h2>Export preview</h2>
        <span className="preview-format">{request.format}</span>
        <span className="flex-1" />
        <button type="button" aria-label={expanded ? 'Show export settings' : 'Expand preview'} onClick={() => setExpanded(!expanded)}>
          {expanded ? <Shrink size={17} /> : <Expand size={17} />}
        </button>
        <button type="button" aria-label="Close preview" onClick={close}><X size={19} /></button>
      </header>
      <div className="preview-body">
        {!expanded && <aside className="preview-settings">
          <div>
            {picker ?? <h3>{request.title}</h3>}
            <p>{request.description}</p>
          </div>
          {hasTemplates && <section>
            <h4>Template</h4>
            <div role="group" aria-label="Document template" className="template-choices">
              {templateIds.map(id => <button type="button" key={id} aria-pressed={!original && template === id}
                title={visual ? templates[id].description : textLayouts[id]} onClick={() => choose(id)}>
                {visual && <span className={`template-mini ${id}`} aria-hidden="true"><i /><i /><i /></span>}
                {templates[id].label}
                {!original && template === id && <Check size={14} aria-hidden="true" />}
              </button>)}
            </div>
            {request.artwork && <label className="preview-check">
              <input type="checkbox" checked={original} onChange={event => setOriginal(event.target.checked)} />
              Original without template
            </label>}
          </section>}
          {request.quality && <label>Export quality
            <select value={quality} onChange={event => setQuality(event.target.value as ExportQuality)}>
              {EXPORT_QUALITY_OPTIONS.map(option => <option key={option.id} value={option.id}>{option.label} ({option.maxScale}x)</option>)}
            </select>
            <span>{EXPORT_QUALITY_OPTIONS.find(option => option.id === quality)?.description}</span>
          </label>}
          {details}
        </aside>}
        <section className="preview-stage" aria-label="File preview">
          {current ? current.text !== undefined
            ? <pre tabIndex={0} className={request.format === 'JSON' ? 'whitespace-pre-wrap break-all' : undefined}>{current.text}</pre>
            : request.format === 'PDF' ? <PdfPreview file={current.file} />
              : <DiagramImage url={current.url} label={request.title} onError={() =>
                setError({ job, message: 'Image preview unavailable. Try a lower quality or another format.' })} />
            : error?.job === job ? <div role="alert" className="preview-notice">
              <p>{error.message}</p><button type="button" onClick={() => setAttempt(attempt + 1)}>Try again</button>
            </div> : <div className="preview-notice" role="status"><LoaderCircle size={18} className="animate-spin" />Preparing preview...</div>}
        </section>
      </div>
      {request.draft && <p role="status" className="preview-draft">
        <AlertTriangle size={16} />{request.draft.notice} Fix {request.draft.errors.length === 1 ? 'it' : 'them'} to remove the draft mark.
      </p>}
      <footer>
        <div className="min-w-0 flex-1">
          <div className="truncate" title={current?.file.name}>{current?.file.name ?? request.title}</div>
          {current && <small>{current.file.size < 1024 * 1024 ? `${Math.ceil(current.file.size / 1024)} KB` : `${(current.file.size / 1024 / 1024).toFixed(1)} MB`}</small>}
        </div>
        {current ? <a className="preview-download" href={current.url} download={current.file.name} onClick={request.downloaded}>
          <Download size={16} />Download {request.format}
        </a> : <button type="button" className="preview-download" disabled><Download size={16} />Download {request.format}</button>}
      </footer>
    </div>
  </dialog>, document.body);
}
