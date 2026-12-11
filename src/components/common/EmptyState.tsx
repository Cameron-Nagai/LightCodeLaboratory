import { FileJson, FolderOpen, Plus } from 'lucide-react';
import { useRef } from 'react';
import { useAppStore } from '../../store/useAppStore';

export function EmptyState() {
  const createProject = useAppStore((state) => state.createProject);
  const loadExampleProject = useAppStore((state) => state.loadExampleProject);
  const importProjectJson = useAppStore((state) => state.importProjectJson);
  const fileInput = useRef<HTMLInputElement>(null);

  const importFile = async (file: File | undefined) => {
    if (!file) return;
    const result = importProjectJson(await file.text());
    if (!result.success) window.alert(`Import failed: ${result.error}`);
  };

  return (
    <main className="flex min-h-full flex-1 items-center justify-center bg-slate-50 p-8 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <section className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300">
          <FolderOpen size={28} />
        </div>
        <h1 className="text-2xl font-semibold">Start an LED installation plan</h1>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
          Load the example roofline project to see live calculations immediately, start from a blank project, or import a saved JSON design.
        </p>
        <div className="mt-6 grid gap-3 sm:grid-cols-3">
          <button type="button" className="rounded-lg bg-sky-600 px-4 py-3 text-sm font-semibold text-white hover:bg-sky-500" onClick={() => loadExampleProject()}>
            Load Example Project
          </button>
          <button type="button" className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 px-4 py-3 text-sm font-medium hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800" onClick={() => createProject()}>
            <Plus size={16} /> New Blank Project
          </button>
          <button type="button" className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 px-4 py-3 text-sm font-medium hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800" onClick={() => fileInput.current?.click()}>
            <FileJson size={16} /> Import Project JSON
          </button>
        </div>
        <input ref={fileInput} type="file" accept="application/json,.json" className="hidden" onChange={(event) => {
          void importFile(event.target.files?.[0]);
          event.currentTarget.value = '';
        }} />
      </section>
    </main>
  );
}
