import { useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Check, Copy, Download, ExternalLink, Link2, Link2Off, LoaderCircle, Share2, X } from 'lucide-react';
import { accountUsage } from '../analytics/usage';
import { diagramSnapshotPdf } from '../export/diagramExport';
import { DraftWarning } from '../components/DraftWarning';
import type { Draft } from '../export/notice';
import { useAppStore } from '../store/useAppStore';
import { DiagramImage, useFileUrl } from './DiagramImage';
import { createDiagramLink, diagramUrl, listDiagramLinks, revokeDiagramLink, SharingContext, type SharingAccount } from './links';
import { maxImageBytes, maxLinks, type DiagramLink, type DiagramView } from './schema';

const secondary = 'inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold hover:border-sky-500 disabled:opacity-50 dark:border-slate-600 dark:hover:border-sky-400';
const fileAction = `${secondary} max-sm:min-h-10 max-sm:flex-1 max-sm:px-2`;
const primary = 'inline-flex items-center justify-center gap-1.5 rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-600 disabled:opacity-50 dark:bg-sky-600 dark:hover:bg-sky-500';
const muted = 'text-xs leading-5 text-slate-600 dark:text-slate-300';
const viewName = { editor: 'Editor layout', schematic: 'Schematic' };

function Dialog({ title, close, busy, children }: { title: string; close: () => void; busy?: boolean; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  return createPortal(
    <dialog ref={dialog} aria-label={title} onClose={close} onCancel={event => { if (busy) event.preventDefault(); }}
      className="max-h-[94dvh] w-[min(46rem,94vw)] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-950/70 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
      <header className="flex items-center gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-700">
        <Share2 size={17} className="text-sky-600 dark:text-sky-400" />
        <h2 className="mr-auto font-semibold">{title}</h2>
        <button type="button" aria-label="Close" className="rounded p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800"
          disabled={busy} onClick={() => dialog.current?.close()}><X size={17} /></button>
      </header>
      <div className="space-y-3 p-4">{children}</div>
    </dialog>, document.body,
  );
}

function LinkControls({ link, account, removed }: { link: DiagramLink; account: SharingAccount; removed: () => void }) {
  const url = diagramUrl(link.id);
  const field = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState('');
  const [revoking, setRevoking] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setNotice('Link copied.');
    } catch {
      field.current?.select();
      setNotice('Copy the selected link manually.');
    }
  }
  async function revoke() {
    if (!window.confirm('Revoke this link? It will stop opening for everyone. Existing copies cannot be recalled.')) return;
    setRevoking(true);
    try {
      await revokeDiagramLink(account, link.id);
      accountUsage('link_revoked');
      removed();
    } catch {
      setRevoking(false);
      setNotice('Unable to revoke the link. Please try again.');
    }
  }
  return <div className="flex flex-wrap items-center gap-2">
    <input ref={field} aria-label="Read-only diagram link" readOnly value={url} onFocus={event => event.currentTarget.select()}
      className="h-9 min-w-0 basis-full rounded-lg border border-slate-300 bg-slate-50 px-2 font-mono text-xs sm:flex-1 dark:border-slate-700 dark:bg-slate-950" />
    <button type="button" className={primary} onClick={() => void copy()}><Copy size={14} /> Copy link</button>
    <a className={secondary} href={url} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Open</a>
    <button type="button" className={`${secondary} text-red-700 dark:text-red-300`} disabled={revoking} onClick={() => void revoke()}>
      <Link2Off size={14} />{revoking ? 'Revoking...' : 'Revoke'}
    </button>
    {notice && <p role="status" className={`basis-full ${muted}`}>{notice}</p>}
  </div>;
}

export function SharedLinksDialog({ account, close }: { account: SharingAccount; close: () => void }) {
  const projects = useAppStore(state => state.projects);
  const [links, setLinks] = useState<DiagramLink[]>();
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void listDiagramLinks(account, controller.signal).then(items => {
      if (!controller.signal.aborted) setLinks(items);
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [account]);

  return <Dialog title="Shared diagrams" close={close}>
    <p className={muted}>Anyone with a link can view and save that snapshot. Editing or deleting a project does not change its links. Revoke a link here to stop sharing. You can have up to {maxLinks} active links.</p>
    {error ? <p role="alert">Could not load links. Close and try again.</p> : !links ? <p role="status">Loading links...</p>
      : !links.length ? <p className="text-sm">No active links. Open Wiring Diagram and choose Share to create one.</p>
        : links.map(link => <section key={link.id} className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-700">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2">
            <h3 className="break-all text-sm font-semibold">{projects.find(p => p.id === link.projectId)?.name || 'Removed project'}</h3>
            <span className={muted}>{viewName[link.view]} / {new Date(link.createdAt).toLocaleString()}</span>
          </div>
          <LinkControls link={link} account={account} removed={() => setLinks(items => items?.filter(item => item.id !== link.id))} />
        </section>)}
  </Dialog>;
}

export interface SharePreview {
  view: DiagramView;
  projectId: string;
  draft?: Draft;
  file?: File;
  failed?: boolean;
}

export function ShareDialog({ preview, close }: { preview: SharePreview; close: () => void }) {
  const [confirmed, setConfirmed] = useState(!preview.draft);
  if (preview.draft && !confirmed) return <DraftWarning draft={preview.draft} action="Share" proceed={() => setConfirmed(true)} cancel={close} />;
  return <ShareOptions preview={preview} close={close} />;
}

function ShareOptions({ preview, close }: { preview: SharePreview; close: () => void }) {
  const { account, signIn } = useContext(SharingContext);
  const recordUsage = useAppStore(state => state.recordUsage);
  const { view, file, projectId, draft } = preview;
  const url = useFileUrl(file);
  const [pdf, setPdf] = useState<File>();
  const [pdfError, setPdfError] = useState(false);
  const pdfUrl = useFileUrl(pdf);
  const [ready, setReady] = useState(false);
  const [imageError, setImageError] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [link, setLink] = useState<DiagramLink>();
  const [notice, setNotice] = useState('');
  const nativeShare = !!file && !!navigator.canShare?.({ files: [file] });
  const nativePdf = pdf && navigator.canShare?.({ files: [pdf] });

  function imageReady(image: HTMLImageElement) {
    if (!file) return;
    setReady(true);
    // Have the file ready before the user gesture required by the native share sheet.
    void diagramSnapshotPdf(file, image.naturalWidth, image.naturalHeight)
      .then(setPdf).catch(() => setPdfError(true));
  }

  async function sendFile(attachment: File, share: boolean) {
    try {
      if (share) {
        await navigator.share({ files: [attachment] });
        setNotice(attachment === pdf ? 'PDF shared.' : 'Image shared.');
      } else {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': attachment })]);
        setNotice('Image copied.');
      }
      recordUsage('image_shared');
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setNotice('Could not share this file. Download it instead.');
    }
  }

  async function publish() {
    if (!account || !file || !ready || publishing) return;
    setPublishing(true);
    setNotice('');
    try {
      setLink(await createDiagramLink(account, projectId, view, file));
      recordUsage('link_created');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not create a link.');
    } finally {
      setPublishing(false);
    }
  }

  return <Dialog title="Share wiring diagram" close={close} busy={publishing}>
    {preview.failed || imageError ? <p role="alert">Could not prepare this image. Check that your diagram has loaded and try again.</p>
      : !url || !file ? <p role="status" className="py-12 text-center">Preparing a read-only snapshot...</p>
        : <>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="mr-auto text-sm font-semibold max-sm:basis-full">{viewName[view]} preview</h3>
            {ready && (nativeShare || (typeof ClipboardItem !== 'undefined' && typeof navigator.clipboard?.write === 'function')) &&
              <button type="button" className={fileAction} onClick={() => void sendFile(file, nativeShare)}>
                {nativeShare ? <Share2 size={14} /> : <Copy size={14} />}{nativeShare ? 'Share PNG' : 'Copy image'}
              </button>}
            {pdf && nativePdf && <button type="button" className={fileAction} onClick={() => void sendFile(pdf, true)}>
              <Share2 size={14} /> Share PDF
            </button>}
            <div className="grid grid-cols-2 gap-2 max-sm:basis-full">
              <a href={url} className={fileAction} download={file.name} onClick={() => recordUsage('diagram_exported', projectId)}><Download size={14} /> Download PNG</a>
              {pdf && pdfUrl ? <a href={pdfUrl} className={fileAction} download={pdf.name} onClick={() => recordUsage('diagram_exported', projectId)}>
                <Download size={14} /> Download PDF
              </a> : <button type="button" disabled className={fileAction}>
                {!pdfError && <LoaderCircle size={14} className="animate-spin" />}{pdfError ? 'PDF unavailable' : 'Preparing PDF'}
              </button>}
            </div>
          </div>
          <div className="h-[clamp(12rem,42dvh,30rem)]">
            <DiagramImage url={url} onLoad={imageReady} onError={() => setImageError(true)} />
          </div>
          {draft && <p role="status" className="flex items-start gap-2 text-sm font-semibold text-red-700 dark:text-red-300">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" />{draft.notice} This notice is part of the image.
          </p>}
          <p className={muted}><strong>Check all visible labels before sharing.</strong> The PNG and PDF use this same snapshot. Neither includes your editable project, notes, prices or controller IP fields.</p>
          <div className="space-y-3 rounded-xl bg-slate-50 p-3 dark:bg-slate-800">
            {account && link ? <>
              <p className="flex items-center gap-1.5 text-sm font-semibold text-emerald-700 dark:text-emerald-300"><Check size={16} /> Read-only link created</p>
              <LinkControls account={account} link={link} removed={() => { setLink(undefined); setNotice('Link revoked.'); }} />
              <p className={muted}>Manage this link later in Account &gt; Shared diagrams.</p>
            </> : account ? <>
              <p className={muted}>Anyone with the link can view and save this image without signing in. It stays available until you revoke it, even if you edit or delete the project.</p>
              {file.size > maxImageBytes ? <p role="alert">Too large to host. Share the PNG or PDF instead.</p>
                : <button type="button" disabled={!ready || publishing} onClick={() => void publish()} className={primary}>
                  <Link2 size={15} />{publishing ? 'Creating link...' : 'Create read-only link'}
                </button>}
            </> : <p className={muted}>Files stay on this device until you share them. {signIn ? <>
              For a link you can revoke, <button type="button" className="font-semibold underline"
                onClick={() => { recordUsage('signin_selected'); close(); signIn(); }}>sign in to a free account</button>, then choose Account &gt; Copy local project in this browser.
            </> : 'Hosted links are available in the signed-in online workspace.'}</p>}
          </div>
          {notice && <p role="status" className="text-sm">{notice}</p>}
        </>}
  </Dialog>;
}
