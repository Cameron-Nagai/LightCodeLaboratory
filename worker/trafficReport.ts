import type { D1Database, ExportedHandler, SendEmail } from '@cloudflare/workers-types';
import { dayEvents, roles, type Metric } from '../src/analytics/milestones';
import type { Usage } from '../src/analytics/schema';

interface Env {
  DB: D1Database;
  REPORT_EMAIL: SendEmail;
  REPORT_TO: string;
}

type Counter = Usage & { ago: number; total: number };
type Event = Usage['event'];
type Value = string | number;
type Cell = Value | { current: Value; prior: Value };
interface Section {
  title: string;
  columns: string[];
  rows: [string, ...Cell[]][];
  note?: string;
}
const offsets: ReadonlyMap<string, { metric: Metric; days: number }> = dayEvents;

const pacificHour = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Los_Angeles', hour: '2-digit', hourCycle: 'h23',
});

function period(rows: Counter[], length: number, end = 0) {
  const totals = new Map<Event, number>();
  const days = new Set<number>();
  let designers = 0;
  let installers = 0;
  let exports = 0;
  for (const row of rows) {
    if (row.ago < end || row.ago >= end + length) continue;
    days.add(row.ago);
    totals.set(row.event, (totals.get(row.event) ?? 0) + row.total);
    if (row.event.endsWith('_exported')) exports += row.total;
    const gap = offsets.get(row.event);
    // Only the first activity in this period has its preceding day outside it.
    if (!gap || row.ago + gap.days < end + length) continue;
    if (gap.metric === 'design_active') designers += row.total;
    if (gap.metric === 'installer_active') installers += row.total;
  }
  const count = (event: Event) => totals.get(event) ?? 0;
  const responses = roles.reduce((sum, [event]) => sum + count(event), 0);
  const pros = count('role_installer') + count('role_owner');
  return { count, designers, installers, exports, responses, pros, coverage: days.size };
}
type Period = ReturnType<typeof period>;

function traffic(rows: Counter[], { count, exports }: Period, ago: number) {
  const split = (event: Event, group: Usage['mode'] | Usage['screen']) =>
    rows.reduce((sum, row) => row.ago === ago && row.event === event && (group === row.mode || group === row.screen)
      ? sum + row.total : sum, 0);
  return {
    'Landing views': count('landing_viewed'),
    'Compact landing views': split('landing_viewed', 'compact'),
    'Wide landing views': split('landing_viewed', 'wide'),
    'Start Designing Free clicks': count('design_selected'),
    'Explore Example clicks': count('example_selected'),
    'Workspace opens': count('workspace_opened'),
    'Guest opens': split('workspace_opened', 'guest'),
    'Signed-in opens': split('workspace_opened', 'account'),
    'Returning browsers': count('returning_browser'),
    'Projects created': count('project_created'),
    'Started from example': count('project_created_from_example'),
    'Wiring diagram views': count('diagram_viewed'),
    'Shared diagram views': count('shared_diagram_viewed'),
    'Export milestones': exports,
  };
}

function outcomes(rows: Counter[]): Section {
  // All starters, including those who never return, enter the denominator.
  // Match each success to its original start day, not the day it was recorded.
  function rate(label: string, metric: Metric, horizon: number, min = 0): [string, string, string] {
    const start = metric === 'reached_design' || metric === 'reached_export' ? 'design_started' : 'first_customer_design';
    const eligible = (ago: number) => ago >= horizon && ago < horizon + 30;
    let total = 0;
    let hits = 0;
    for (const row of rows) {
      if (row.event === start && eligible(row.ago)) total += row.total;
      const result = offsets.get(row.event);
      if (result?.metric === metric && result.days >= min && result.days <= horizon && eligible(row.ago + result.days)) {
        hits += row.total;
      }
    }
    if (!total) return [label, '-', 'Collecting data'];
    const percent = hits > total ? 'Incomplete data' : `${Number((100 * hits / total).toFixed(1))}%${total < 10 ? '*' : ''}`;
    return [label, `${hits} / ${total}`, percent];
  }
  return {
    title: 'Activation and repeat work', columns: ['Reached / eligible', 'Rate'],
    rows: [
      rate('First design by day 7', 'reached_design', 7),
      rate('First deliverable by day 7', 'reached_export', 7),
      rate('Installer return on days 1-7', 'installer_return', 7),
      rate('Second job by day 30', 'second_job', 30),
      rate('Second job by day 60', 'second_job', 60),
      rate('Second job on days 31-60', 'second_job', 60, 31),
      rate('Third job by day 90', 'third_job', 90),
      rate('Customized job pricing by day 60', 'job_pricing', 60),
      rate('Proposal by day 60', 'job_proposal', 60),
      rate('Proposals on two jobs by day 60', 'repeat_proposal', 60),
    ],
    note: 'Each row uses the latest 30 start dates with a full observation window. The first two start at the first non-example project open; the rest start at the first customer design. Days 31-60 are part of the 60-day total. * Fewer than 10 eligible browsers.',
  };
}

function report(day: string, previous: string, rows: Counter[]) {
  const [today, week, month] = [1, 7, 30].map(length => period(rows, length));
  const [yesterday, lastWeek, lastMonth] = [1, 7, 30].map(length => period(rows, length, length));
  const current = traffic(rows, today, 0);
  const prior = traffic(rows, yesterday, 1);
  const heading = today.coverage ? `Landing views: ${current['Landing views']} | Workspace opens: ${current['Workspace opens']}` : 'No events recorded';
  const subject = `LightCode Labs | ${day} UTC | ${heading}`;
  const windows = [today, week, month];
  const previousWindows = [yesterday, lastWeek, lastMonth];
  const columns = ['Day', '7 days', '30 days'];
  const values = (label: string, read: (p: Period) => Value): Section['rows'][number] =>
    [label, ...windows.map(p => p.coverage ? read(p) : '-')];
  const trend = (label: string, read: (p: Period) => number): Section['rows'][number] =>
    [label, ...windows.map((p, i) => {
      const prev = previousWindows[i];
      return { current: p.coverage ? read(p) : '-', prior: prev.coverage ? read(prev) : '-' };
    })];
  const counts = (events: [string, Event][]) => events.map(([label, event]) => values(label, p => p.count(event)));
  const sections: Section[] = [
    {
      title: 'Pro signals', columns,
      rows: [
        trend('Active designers', p => p.designers),
        trend('Active installers', p => p.installers),
        trend('First customer designs', p => p.count('first_customer_design')),
        trend('New customer jobs', p => p.count('customer_design')),
        trend('Jobs from copies', p => p.count('template_job')),
        trend('Jobs with a first proposal', p => p.count('customer_proposal')),
      ],
      note: `Compared with the preceding period. Active counts estimate browsers doing design work, not people. Installers are self-reported installers or business owners working on explicitly marked new jobs. Data on ${week.coverage}/7 and ${month.coverage}/30 days; new metrics are not backfilled.`,
    },
    outcomes(rows),
    {
      title: 'Planner traffic (UTC)', columns: [day, previous],
      rows: (Object.keys(current) as (keyof typeof current)[]).map(key =>
        [key, today.coverage ? current[key] : '-', yesterday.coverage ? prior[key] : '-']),
    },
    {
      title: 'Optional role responses', columns,
      rows: [
        ...roles.map(([event, label]) => values(label, p => p.count(event))),
        values('Installer + owner share', p => p.responses ? `${Math.round(p.pros / p.responses * 100)}%` : '-'),
      ],
      note: 'Share of respondents only. Skips and unanswered questions are not roles.',
    },
    {
      title: 'Design milestones', columns,
      rows: counts([
        ['First non-example project opened', 'design_started'], ['First strip', 'first_strip'],
        ['First controller', 'first_controller'], ['First PSU', 'first_psu'], ['First cable', 'first_cable'],
        ['First meaningful design', 'first_design'], ['First design without errors', 'first_clean_design'],
        ['First deliverable', 'first_deliverable'], ['Design reopened on another day', 'design_reopened'],
      ]),
      note: 'A design needs an LED strip plus work such as configuration, wiring, another strip or a deliverable. A copy, rename or backup alone does not qualify.',
    },
    {
      title: 'Time to first milestone (30 days)', columns: ['Under 15 min', '15-59 min', '1 hr+'],
      rows: [
        ['Design', ...(['design_under_15m', 'design_under_hour', 'design_later'] as const).map(event => month.coverage ? month.count(event) : '-')],
        ['Deliverable', ...(['export_under_15m', 'export_under_hour', 'export_later'] as const).map(event => month.coverage ? month.count(event) : '-')],
      ],
      note: 'Elapsed time since opening a non-example project, not time spent actively working.',
    },
    {
      title: 'Commercial settings', columns,
      rows: counts([
        ['Labor hours changed', 'labor_hours_changed'], ['Labor rate changed', 'labor_rate_changed'],
        ['Markup changed', 'markup_changed'], ['Tax changed', 'tax_changed'], ['Deposit changed', 'deposit_changed'],
        ['BOM prices changed', 'bom_price_changed'], ['Catalog prices changed', 'catalog_price_changed'],
        ['Supplier link changed', 'supplier_link_changed'], ['Cloud save with 2+ strip projects', 'multi_project_save'],
      ]),
    },
    {
      title: 'Exports and sharing', columns,
      rows: counts([
        ['Client proposals', 'proposal_exported'], ['Installer PDFs', 'installer_pdf_exported'],
        ['BOM exports', 'bom_exported'], ['Wiring diagrams', 'diagram_exported'], ['Plans', 'plan_exported'],
        ['Patch files', 'patch_exported'], ['Project backups', 'backup_exported'],
        ['Images shared or copied', 'image_shared'], ['Hosted links created', 'link_created'],
      ]),
      note: 'All export milestones include examples. A job proposal in Pro signals counts only the first successful proposal for a qualifying job.',
    },
  ];
  const note = 'Anonymous planner counts, not unique visitors. Traffic, setting changes, reopens and exports count once per tab, mode and UTC day. First milestones and jobs are deduplicated within each browser. Opt-outs, device changes, shared browsers and network errors affect totals. Compact means under 1024 CSS pixels. A dash means no data.';
  const plain = (cell: Cell) => typeof cell === 'object' ? `${cell.current} vs ${cell.prior}` : cell;
  const text = [subject, ...sections.flatMap(section => {
    const separator = section.columns[0] === day ? ' vs ' : ' | ';
    return ['', `${section.title}: ${section.columns.join(separator)}`,
      ...section.rows.map(([label, ...cells]) => `${label}: ${cells.map(plain).join(separator)}`),
      ...(section.note ? [section.note] : [])];
  }), '', note].join('\n');
  // Only fixed labels, ISO dates and numeric aggregates enter the email.
  const cellHtml = (cell: Cell, i: number) => {
    const content = typeof cell === 'object'
      ? `<b>${cell.current}</b><br><span style="color:#526478;font-size:11px;white-space:nowrap">vs ${cell.prior}</span>`
      : i === 0 ? `<b>${cell}</b>` : cell;
    return `<td align="center">${content}</td>`;
  };
  const html = `<div style="max-width:620px;margin:auto;font:15px/1.5 sans-serif;color:#13253b">
    <div style="background:#13253b;color:white;padding:16px;border-top:4px solid #0891b2">
      <strong style="color:#9de6f4;font-size:13px;letter-spacing:1px">LIGHTCODE LABS / DAILY TRAFFIC</strong>
      <div style="margin-top:4px">${day} UTC</div>
      ${today.coverage ? `<table width="100%" style="margin-top:12px;color:white;font-size:13px"><tr>
        <td width="50%">Landing views<br><b style="font-size:26px">${current['Landing views']}</b></td>
        <td>Workspace opens<br><b style="font-size:26px">${current['Workspace opens']}</b></td>
      </tr></table>` : '<p>No events recorded</p>'}
    </div>
    ${sections.map(({ title, columns, rows, note }) => `
      <h3 style="color:#03668b;margin:22px 0 6px">${title}</h3>
      <table cellpadding="6" cellspacing="0" style="width:100%;font-size:13px">
        <tr style="background:#13253b;color:white"><th align="left">Metric</th>${columns.map(label => `<th>${label}</th>`).join('')}</tr>
        ${rows.map(([label, ...cells], i) => `<tr style="background:${i % 2 ? '#eef6fb' : '#fff'}">
          <td>${label}</td>${cells.map(cellHtml).join('')}</tr>`).join('')}
      </table>
      ${note ? `<p style="color:#526478;font-size:12px;margin:6px 0">${note}</p>` : ''}`).join('')}
    <p style="color:#526478;font-size:13px">${note}</p></div>`;
  return { subject, text, html };
}

export default {
  async scheduled({ scheduledTime }, env) {
    // 18:00 Pacific falls at 01:00 or 02:00 UTC the next day.
    if (pacificHour.format(scheduledTime) !== '18') return;
    const utcDay = (ago: number) => new Date(scheduledTime - ago * 86_400_000).toISOString().slice(0, 10);
    const day = utcDay(1);
    const previous = utcDay(2);
    const { results } = await env.DB.prepare(
      `SELECT CAST(julianday(?) - julianday(day) AS INTEGER) AS ago, event, mode, screen, total
       FROM usage_daily WHERE day BETWEEN ? AND ?`,
    ).bind(day, utcDay(120), day).all<Counter>();
    await env.REPORT_EMAIL.send({
      from: { name: 'LightCode Labs', email: 'traffic@reports.lightcodelabs.studio' },
      to: env.REPORT_TO,
      ...report(day, previous, results),
    });
  },
} satisfies ExportedHandler<Env>;
