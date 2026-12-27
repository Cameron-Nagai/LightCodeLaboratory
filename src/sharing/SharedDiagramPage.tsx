import { useEffect, useState } from 'react';
import { ArrowUpRight, Download, Eye } from 'lucide-react';
import { UsageToggle } from '../analytics/UsageToggle';
import { publicUsage } from '../analytics/usage';
import { privacyUrl, termsUrl } from '../components/common/LegalLinks';
import { DiagramImage, useFileUrl } from './DiagramImage';
import { loadSharedImage } from './links';

function Snapshot({ id }: { id: string }) {
  const [image, setImage] = useState<Blob>();
  const [error, setError] = useState('');
  const url = useFileUrl(image);
  useEffect(() => {
    const controller = new AbortController();
    void loadSharedImage(id, controller.signal).then(blob => {
      if (controller.signal.aborted) return;
      if (blob) setImage(blob);
      else setError('This link is incomplete or the owner has revoked it.');
    }).catch(() => {
      if (!controller.signal.aborted) setError('The diagram could not be loaded. Check your connection and reload.');
    });
    return () => controller.abort();
  }, [id]);

  if (error) return <div className="m-auto max-w-md text-center">
    <h1 className="text-2xl font-bold text-white">Diagram unavailable</h1>
    <p role="alert" className="mt-3 text-slate-300">{error}</p>
  </div>;
  if (!url) return <p role="status" className="m-auto">Loading wiring diagram...</p>;
  return <>
    <div className="flex flex-wrap items-center justify-between gap-2 py-3 sm:py-4">
      <h1 className="text-lg font-semibold tracking-tight text-white sm:text-2xl">Wiring diagram</h1>
      <span className="flex items-center gap-1.5 text-xs font-medium text-slate-300 sm:mr-auto"><Eye size={15} /> Read-only snapshot</span>
      <a className="inline-flex items-center gap-1.5 text-sm font-semibold text-sky-300 hover:underline"
        href={url} download="wiring-diagram.png"><Download size={15} /> Save PNG</a>
    </div>
    <div className="min-h-0 flex-1">
      <DiagramImage url={url} onLoad={() => publicUsage('shared_diagram_viewed')}
        onError={() => setError('This image could not be displayed. Ask the owner for a new link.')} />
    </div>
  </>;
}

export default function SharedDiagramPage() {
  const [id, setId] = useState(() => window.location.hash.slice(1));
  useEffect(() => {
    document.title = 'Shared wiring diagram | LightCode Labs';
    const changed = () => setId(window.location.hash.slice(1));
    window.addEventListener('hashchange', changed);
    return () => window.removeEventListener('hashchange', changed);
  }, []);
  return <main className="flex h-dvh min-h-[28rem] flex-col bg-[#09111c] bg-gradient-to-br from-[#10283b] via-transparent to-transparent px-3 text-slate-200 sm:px-6"
    style={{ fontFamily: '"Avenir Next","Segoe UI",sans-serif' }}>
    <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-700 py-3 sm:py-4">
      <span className="flex items-center gap-2 text-sm font-bold text-white sm:text-base">
        <span aria-hidden="true" className="size-6" style={{ background: 'radial-gradient(circle,#74ebff 2px,transparent 3px) 0 0/8px 8px' }} />
        LightCode Labs
      </span>
      <a href={import.meta.env.BASE_URL} onClick={() => publicUsage('shared_planner_selected')}
        className="inline-flex items-center gap-1 rounded-lg bg-[#78deff] px-3 py-2 text-xs font-bold text-[#051728] hover:bg-[#aff1ff] sm:text-sm">
        Plan your own <ArrowUpRight size={15} />
      </a>
    </header>
    <Snapshot key={id} id={id} />
    <footer className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3 text-xs text-slate-300">
      <span className="mr-auto">Planning estimates only. Have a qualified electrical professional verify the plan before installation.</span>
      <a href={`${termsUrl}#electrical-safety`} target="_blank" rel="noreferrer" className="underline">Electrical safety</a>
      <a href={privacyUrl} className="underline">Privacy</a><UsageToggle />
    </footer>
  </main>;
}
