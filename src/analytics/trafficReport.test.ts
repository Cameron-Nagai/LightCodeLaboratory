import { readFileSync } from 'node:fs';
import type { D1Database, EmailMessageBuilder } from '@cloudflare/workers-types';
import { describe, expect, it, vi } from 'vitest';
import traffic from '../../worker/trafficReport';
import type { Usage } from './schema';

const { DatabaseSync } = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite');

function setup() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync('migrations/0003_usage.sql', 'utf8'));
  const send = vi.fn(async (_mail: Pick<EmailMessageBuilder, 'from' | 'text' | 'html'>) => ({ messageId: 'test' }));
  const env = {
    DB: {
      prepare: (sql: string) => ({
        bind: (...args: string[]) => ({ all: async () => ({ results: db.prepare(sql).all(...args) }) }),
      }),
    } as unknown as D1Database,
    REPORT_TO: 'owner@example.com',
    REPORT_EMAIL: { send },
  };
  const run = (time: string) => traffic.scheduled({
    scheduledTime: Date.parse(time), cron: '0 1,2 * * *', noRetry() {},
  }, env);
  const count = (ago: number, event: Usage['event'], total = 1) => {
    db.prepare(`INSERT INTO usage_daily VALUES (date('2027-04-15', ?), ?, 'guest', 'wide', ?)`)
      .run(`${-ago} days`, event, total);
  };
  return { db, run, send, count };
}

describe('daily planner traffic', () => {
  it('compares completed UTC days across New Year, excluding the current partial day', async () => {
    const { db, run, send } = setup();
    db.exec(`INSERT INTO usage_daily VALUES
      ('2026-12-30', 'landing_viewed', 'public', 'wide', 4),
      ('2026-12-31', 'landing_viewed', 'public', 'compact', 12),
      ('2026-12-31', 'landing_viewed', 'public', 'wide', 3),
      ('2026-12-31', 'workspace_opened', 'guest', 'compact', 6),
      ('2026-12-31', 'workspace_opened', 'account', 'wide', 2),
      ('2026-12-31', 'installer_pdf_exported', 'account', 'wide', 1),
      ('2026-12-31', 'plan_exported', 'guest', 'compact', 2),
      ('2027-01-01', 'landing_viewed', 'public', 'wide', 999)`);
    await run('2027-01-01T02:00:00Z');
    expect(send).toHaveBeenCalledWith(expect.objectContaining({
      to: 'owner@example.com',
      subject: expect.stringContaining('2026-12-31 UTC | Landing views: 15 | Workspace opens: 8'),
      text: expect.stringContaining('Landing views: 15 vs 4'),
      html: expect.stringContaining('Signed-in opens</td><td align="center"><b>2</b>'),
    }));
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringContaining('Export milestones: 3 vs 0') }));
    db.close();
  });

  it.each([['2026-03-08', 1], ['2026-11-01', 2]] as const)(
    'sends once at 6 PM Pacific on %s and distinguishes missing data from zero', async (day, hour) => {
      const { db, run, send } = setup();
      const midnight = Date.parse(`${day}T00:00:00Z`);
      for (const utc of [1, 2]) {
        await run(new Date(midnight + (24 + utc) * 3_600_000).toISOString());
        expect(send).toHaveBeenCalledTimes(utc >= hour ? 1 : 0);
      }
      expect(send).toHaveBeenCalledWith(expect.objectContaining({
        subject: expect.stringContaining(`${day} UTC | No events recorded`),
        text: expect.stringContaining('Landing views: - vs -'),
      }));
      db.close();
    },
  );

  it('fails the scheduled run instead of sending an empty report on a database error', async () => {
    const { db, run, send } = setup();
    db.close();
    await expect(run('2026-06-30T01:00:00Z')).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
  });

  it('uses every eligible starter, not just returners, and attributes outcomes to the correct cohort', async () => {
    const { db, run, send, count } = setup();
    count(7, 'design_started', 50);
    count(6, 'design_started', 30);
    count(6, 'reached_design_d1', 20);
    count(0, 'reached_design_d6', 30);
    count(0, 'reached_export_d7', 5);
    count(59, 'first_customer_design', 10);
    count(60, 'first_customer_design', 40);
    count(90, 'first_customer_design', 7);
    count(119, 'first_customer_design', 3);
    count(120, 'first_customer_design', 50);
    count(59, 'second_job_d0', 2);
    count(30, 'second_job_d30', 18);
    count(29, 'second_job_d31', 6);
    count(0, 'second_job_d60', 1);
    count(30, 'second_job_d60', 3);
    count(0, 'third_job_d90', 2);
    count(29, 'third_job_d90', 1);
    count(30, 'third_job_d90', 12);
    count(5, 'job_pricing_d55', 16);
    count(60, 'job_proposal_d0', 15);
    count(2, 'repeat_proposal_d58', 6);
    await run('2027-04-16T01:00:00Z');
    const { text, html } = send.mock.calls[0][0];
    expect(text).toContain('First design by day 7: 20 / 50 | 40%');
    expect(text).toContain('First deliverable by day 7: 5 / 50 | 10%');
    expect(text).toContain('Second job by day 30: 2 / 10 | 20%');
    expect(text).toContain('Second job by day 60: 25 / 40 | 62.5%');
    expect(text).toContain('Second job on days 31-60: 7 / 40 | 17.5%');
    expect(text).toContain('Third job by day 90: 3 / 10 | 30%');
    expect(text).toContain('Customized job pricing by day 60: 16 / 40 | 40%');
    expect(text).toContain('Proposal by day 60: 15 / 40 | 37.5%');
    expect(text).toContain('Proposals on two jobs by day 60: 6 / 40 | 15%');
    expect(html).toContain('62.5%');
    db.close();
  });

  it('counts each active browser once per rolling window and separates commercial work from raw exports', async () => {
    const { db, run, send, count } = setup();
    // One browser worked on all five dates; another started today.
    count(35, 'design_active_d30');
    count(8, 'design_active_d27');
    count(6, 'design_active_d2');
    count(1, 'design_active_d5');
    count(0, 'design_active_d1');
    count(0, 'design_active_d30');
    count(0, 'installer_active_d30');
    count(7, 'first_customer_design', 3);
    count(0, 'installer_return_d7');
    count(0, 'role_home', 2);
    count(0, 'role_owner');
    count(1, 'role_installer');
    count(0, 'customer_proposal');
    count(0, 'proposal_exported', 2);
    count(0, 'installer_pdf_exported');
    count(0, 'bom_exported');
    count(0, 'labor_rate_changed', 3);
    count(0, 'export_under_hour', 2);
    count(-1, 'role_owner', 999);
    await run('2027-04-16T01:00:00Z');
    const { text, html } = send.mock.calls[0][0];
    expect(text).toContain('Active designers: 2 vs 1 | 2 vs 1 | 2 vs 1');
    expect(text).toContain('Active installers: 1 vs 0 | 1 vs 0 | 1 vs 0');
    expect(text).toContain('Installer return on days 1-7: 1 / 3 | 33.3%*');
    expect(text).toContain('Second job by day 30: - | Collecting data');
    expect(text).toContain('Installer + owner share: 33% | 50% | 50%');
    expect(text).toContain('Jobs with a first proposal: 1 vs 0');
    expect(text).toContain('Export milestones: 4 vs 0');
    expect(text).toContain('Client proposals: 2 | 2 | 2');
    expect(text).toContain('Installer PDFs: 1 | 1 | 1');
    expect(text).toContain('Labor rate changed: 3 | 3 | 3');
    expect(text).toContain('Deliverable: 0 | 2 | 0');
    expect(html).toContain('Collecting data');
    expect(html).not.toContain('999');
    db.close();
  });
});
