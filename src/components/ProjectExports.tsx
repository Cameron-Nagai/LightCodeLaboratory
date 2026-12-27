import { useMemo, useState } from 'react';
import { ClipboardList, FileText, Wrench } from 'lucide-react';
import type { ProjectPlan } from '../engine';
import { generatePlainTextPatchList, generateWledJsonConfig } from '../export/configExport';
import { designDraft } from '../export/notice';
import { generateBomCsv, generatePatchTableCsv, textFile } from '../export/csvExport';
import { defaultScope, documentTitles, fileBase, type DocumentKind } from '../export/templates';
import { useAppStore } from '../store/useAppStore';
import type { Project } from '../types/models';
import { ExportPreview, type ExportRequest } from './ExportPreview';
import { QuoteField } from './QuoteField';
import { usePhoneLayout } from './layout/usePhoneLayout';

const documents = {
  proposal: { icon: FileText, event: 'proposal_exported', description: 'Customer-facing scope, lighting areas, installed price and deposit. No cost breakdown or technical notes.' },
  estimate: { icon: ClipboardList, event: 'bom_exported', description: 'Internal only. Includes material costs, suppliers, markup, labor and estimated gross profit.' },
  installation: { icon: Wrench, event: 'installer_pdf_exported', description: 'Crew instructions, wiring, patch and power tables, parts and paired cable labels. No pricing.' },
} as const;
const files = {
  'bom-csv': { title: 'Bill of Materials', format: 'CSV', description: 'Includes prices, suppliers and quote totals. For internal use.' },
  'patch-csv': { title: 'Patch Table', format: 'CSV', description: 'Controller addresses, ports, channels and pixel ranges.' },
  'wled-json': { title: 'WLED Config Stub', format: 'JSON', description: 'Planning stub only. Verify pins and controller settings before use.' },
  'patch-txt': { title: 'Plain-Text Patch List', format: 'TXT', artwork: 'original', description: 'Controller addresses and port assignments. Text templates change the layout, not the patch.' },
  'backup-json': { title: 'Project Backup', format: 'JSON', description: 'Includes this project and your full hardware library, including prices and private notes.' },
} as const;
const documentKinds = Object.keys(documents) as DocumentKind[];
export type ProjectExportKind = DocumentKind | keyof typeof files;

export function ProjectExportItems({ open }: { open: (kind: ProjectExportKind) => void }) {
  const heading = 'px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400';
  const badge = 'ml-auto font-mono text-[10px] text-slate-500 dark:text-slate-400';
  return <>
    <div className={heading}>Documents</div>
    {documentKinds.map(kind => {
      const Icon = documents[kind].icon;
      return <button type="button" key={kind} aria-haspopup="dialog" onClick={() => open(kind)}>
        <Icon size={16} />{documentTitles[kind]}<span className={badge}>PDF</span>
      </button>;
    })}
    <hr />
    <div className={heading}>Data &amp; backup</div>
    {(Object.keys(files) as (keyof typeof files)[]).map(kind =>
      <button type="button" key={kind} aria-haspopup="dialog" onClick={() => open(kind)}>
        {files[kind].title}<span className={badge}>{files[kind].format}</span>
      </button>)}
  </>;
}

function QuoteSettings({ kind, project, plan }: {
  kind: 'proposal' | 'estimate' | 'bom-csv'; project: Project; plan: ProjectPlan;
}) {
  const update = useAppStore(state => state.updateProject);
  const phone = usePhoneLayout();
  const { taxAmount, depositAmount } = plan.bom.summary;
  return <>
    <section className="preview-terms">
      <h4>Payment terms</h4>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <QuoteField project={project} field="taxPercent" amount={taxAmount} />
        <QuoteField project={project} field="depositPercent" amount={depositAmount} />
      </div>
      {kind === 'proposal' && <label className="preview-check">
        <input type="checkbox" checked={project.includeCustomerSignature !== false}
          onChange={event => update(project.id, { includeCustomerSignature: event.target.checked })} />
        Include customer signature and date
      </label>}
      <p>Pricing changes update BOM &amp; Quote.</p>
      {kind === 'proposal' && <p>This is not a complete home improvement contract. Check local contract and deposit rules. California limits home improvement down payments to $1,000 or 10%, whichever is less.</p>}
    </section>
    <details key={kind} open={!phone && kind !== 'proposal'}>
      <summary>Pricing inputs</summary>
      <div className="grid grid-cols-2 items-end gap-x-3">
        {kind !== 'bom-csv' && <label>Currency
          <select value={project.currency} onChange={event => update(project.id, { currency: event.target.value as Project['currency'] })}>
            <option>USD</option><option>CAD</option><option>EUR</option><option>GBP</option>
          </select>
        </label>}
        <QuoteField project={project} field="markupPercent" />
        <QuoteField project={project} field="laborHours" />
        <QuoteField project={project} field="laborRate" />
      </div>
      {kind === 'estimate' && <>
        <QuoteField project={project} field="laborCostRate" />
        <p>Blank assumes the bill rate. This affects profit, not the customer price.</p>
      </>}
      {kind === 'proposal' && <p>Labor and markup affect the total but are not listed on the proposal.</p>}
      {kind !== 'bom-csv' && <p>Changing currency does not convert prices.</p>}
    </details>
  </>;
}

function DocumentDetails({ kind, project }: { kind: DocumentKind; project: Project }) {
  const update = useAppStore(state => state.updateProject);
  const phone = usePhoneLayout();
  // Fixed at opening, so typing the missing name does not collapse the section.
  const [open] = useState(!phone || (kind === 'proposal' && !project.preparedBy?.trim()));
  return <details open={open}>
    <summary>Document details</summary>
    <label>Prepared by
      <input value={project.preparedBy ?? ''} placeholder="Your business name" maxLength={80} required={kind === 'proposal'}
        onChange={event => update(project.id, { preparedBy: event.target.value })} />
    </label>
    {kind === 'proposal' && <label>Scope of work
      <textarea value={project.proposalScope ?? ''} placeholder={defaultScope} rows={5}
        onChange={event => update(project.id, { proposalScope: event.target.value })} />
      <span>Leave blank for the standard scope. Site notes stay private.</span>
    </label>}
    {kind === 'installation' && <label>Crew instructions
      <textarea value={project.crewInstructions ?? ''} placeholder="Access, locations or instructions for the crew" rows={4}
        onChange={event => update(project.id, { crewInstructions: event.target.value })} />
      <span>Site and purchasing notes are not included.</span>
    </label>}
    <p>Changes are saved with this project.</p>
  </details>;
}

export function ProjectExportPreview({ initial, project, plan, close }: {
  initial: ProjectExportKind; project: Project; plan: ProjectPlan; close: () => void;
}) {
  const [kind, setKind] = useState(initial);
  const libraries = useAppStore(state => state.libraries);
  const unitSystem = useAppStore(state => state.unitSystem);
  const backup = useAppStore(state => state.exportProjectJson);
  const recordUsage = useAppStore(state => state.recordUsage);
  const request = useMemo<ExportRequest>(() => {
    // Backups restore the editable project, including its errors, so they are not marked as drafts.
    const draft = kind === 'backup-json' ? undefined : designDraft(plan);
    if (kind === 'proposal' || kind === 'estimate' || kind === 'installation') {
      return {
        title: documentTitles[kind], format: 'PDF', description: documents[kind].description, draft,
        generate: async ({ template }) => {
          const { projectDocument } = await import('../export/pdfExport');
          return projectDocument(kind, template, { project, plan, libraries, unitSystem });
        },
        downloaded: () => recordUsage(documents[kind].event, project.id),
      };
    }
    const base = fileBase(project.name);
    return {
      ...files[kind], draft,
      generate: ({ template, original }) => {
        if (kind === 'bom-csv') return textFile(`${base}-bom.csv`, generateBomCsv(project, plan), 'text/csv');
        if (kind === 'patch-csv') return textFile(`${base}-patch-table.csv`, generatePatchTableCsv(project, plan), 'text/csv');
        if (kind === 'patch-txt') return textFile(`${base}-patch-list.txt`, generatePlainTextPatchList(project, plan, original ? undefined : template));
        if (kind === 'wled-json') return textFile(`${base}-wled-stub.json`, generateWledJsonConfig(project, plan, libraries), 'application/json');
        const json = backup(project.id);
        if (!json) throw new Error('Project backup unavailable.');
        return textFile(`${base}.json`, json, 'application/json');
      },
      downloaded: () => {
        if (kind === 'backup-json') recordUsage('backup_exported', project.id);
        else recordUsage(kind === 'bom-csv' ? 'bom_exported' : 'patch_exported', project.id);
      },
    };
  }, [kind, project, plan, libraries, unitSystem, backup, recordUsage]);

  const quote = (kind === 'proposal' || kind === 'estimate' || kind === 'bom-csv')
    ? <QuoteSettings kind={kind} project={project} plan={plan} /> : undefined;
  if (kind !== 'proposal' && kind !== 'estimate' && kind !== 'installation') return <ExportPreview request={request} close={close} details={quote} />;
  return <ExportPreview request={request} close={close}
    picker={<label>Document
      <select value={kind} onChange={event => setKind(event.target.value as DocumentKind)}>
        {documentKinds.map(value => <option key={value} value={value}>{documentTitles[value]}</option>)}
      </select>
    </label>}
    details={<>{quote}<DocumentDetails key={kind} kind={kind} project={project} /></>} />;
}
