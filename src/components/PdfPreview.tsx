import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Maximize, Minus, Plus } from 'lucide-react';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

// Native PDF embeds can show only the first page on phones. Render one page
// from the download itself, locally, and release the worker when it changes.
export function PdfPreview({ file }: { file: File }) {
  const [pdf, setPdf] = useState<PDFDocumentProxy>();
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const region = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const drag = useRef<{ x: number; y: number }>();

  useEffect(() => {
    let closed = false;
    let task: PDFDocumentLoadingTask | undefined;
    async function load() {
      const [reader, data] = await Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'), file.arrayBuffer()]);
      if (closed) return;
      reader.GlobalWorkerOptions.workerSrc = workerUrl;
      task = reader.getDocument({ data });
      const document = await task.promise;
      if (!closed) setPdf(document);
    }
    void load().catch(() => { if (!closed) setFailed(true); });
    return () => {
      closed = true;
      void task?.destroy();
    };
  }, [file]);

  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ width, height });
    });
    observer.observe(region.current!);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!pdf || !size.width || !size.height) return;
    let disposed = false;
    let task: RenderTask | undefined;
    setReady(false);
    async function draw(document: PDFDocumentProxy) {
      const sheet = await document.getPage(page);
      if (disposed) return;
      const base = sheet.getViewport({ scale: 1 });
      const scale = zoom * Math.max(0.05, Math.min((size.width - 32) / base.width, (size.height - 32) / base.height));
      const width = base.width * scale, height = base.height * scale;
      const ratio = Math.min(Math.max(1.5, window.devicePixelRatio), 2.5, Math.sqrt(8_000_000 / (width * height)));
      const viewport = sheet.getViewport({ scale: scale * ratio });
      const target = canvas.current!;
      target.width = Math.ceil(viewport.width);
      target.height = Math.ceil(viewport.height);
      target.style.width = `${width}px`;
      target.style.height = `${height}px`;
      task = sheet.render({ canvas: target, viewport });
      await task.promise;
      if (!disposed) setReady(true);
    }
    void draw(pdf).catch(() => { if (!disposed) setFailed(true); });
    return () => { disposed = true; task?.cancel(); };
  }, [pdf, page, zoom, size]);

  function turn(next: number) {
    setPage(next);
    region.current?.scrollTo(0, 0);
  }

  return <div className="pdf-preview">
    <div className="pdf-viewport" role="region" tabIndex={0} aria-label="PDF preview" ref={region}
      onKeyDown={event => {
        if (event.key === 'ArrowRight' && pdf && page < pdf.numPages) turn(page + 1);
        if (event.key === 'ArrowLeft' && page > 1) turn(page - 1);
      }}
      onPointerDown={event => {
        if (event.pointerType !== 'mouse' || event.button !== 0 || zoom === 1) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { x: event.clientX + event.currentTarget.scrollLeft, y: event.clientY + event.currentTarget.scrollTop };
      }}
      onPointerMove={event => {
        if (drag.current) event.currentTarget.scrollTo(drag.current.x - event.clientX, drag.current.y - event.clientY);
      }}
      onLostPointerCapture={() => { drag.current = undefined; }}>
      <div className="pdf-paper" style={{ cursor: zoom > 1 ? 'grab' : undefined }}>
        <canvas ref={canvas} style={{ visibility: ready ? 'visible' : 'hidden' }}
          aria-label={`Page ${page} of ${pdf?.numPages ?? 1}`} />
      </div>
    </div>
    {failed ? <p role="alert" className="preview-notice">PDF preview unavailable. You can still download the file to review it.</p>
      : !ready && <p className="preview-notice" role="status">Rendering page...</p>}
    <div className="pdf-tools">
      <button type="button" disabled={page <= 1} aria-label="Previous page" onClick={() => turn(page - 1)}><ChevronLeft size={17} /></button>
      <select aria-label="Preview page" disabled={!pdf || pdf.numPages === 1} value={page} onChange={e => turn(Number(e.target.value))}>
        {Array.from({ length: pdf?.numPages ?? 1 }, (_, i) =>
          <option key={i} value={i + 1}>{i + 1} / {pdf?.numPages ?? 1}</option>)}
      </select>
      <button type="button" disabled={!pdf || page >= pdf.numPages} aria-label="Next page" onClick={() => turn(page + 1)}><ChevronRight size={17} /></button>
      <span className="preview-divider" />
      <button type="button" aria-label="Zoom out" disabled={zoom <= 1} onClick={() => setZoom(Math.max(1, zoom / 1.5))}><Minus size={16} /></button>
      <button type="button" aria-label="Fit page" onClick={() => setZoom(1)}><Maximize size={14} />Fit</button>
      <button type="button" aria-label="Zoom in" disabled={zoom >= 6} onClick={() => setZoom(Math.min(6, zoom * 1.5))}><Plus size={16} /></button>
    </div>
  </div>;
}
