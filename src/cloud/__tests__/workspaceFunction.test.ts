import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createClerkClient } from '@clerk/backend';
import { onRequest } from '../../../functions/api/workspace';
import { onRequest as legacyHome } from '../../../functions/index';
import lew from '../../../worker/entry';
import { testLibraries, testProject } from '../../engine/__tests__/helpers';
import { maxImageBytes, maxLinks, type DiagramLink } from '../../sharing/schema';
import type { Workspace } from '../schema';
// @ts-expect-error the checked-in migration planner is executable Node ESM without TypeScript declarations
import { planAccountMigrationSql } from '../../../scripts/plan-account-migration.mjs';

type DatabaseSync = import('node:sqlite').DatabaseSync;
const { DatabaseSync } = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite');

vi.mock('@clerk/backend', () => ({ createClerkClient: vi.fn() }));

const ORIGIN = 'https://planner.example.com';
const ISSUER = 'https://source.clerk.accounts.dev';
const OTHER_ISSUER = 'https://other.clerk.accounts.dev';
const createClerkClientMock = vi.mocked(createClerkClient);
const migrationDir = path.resolve(process.cwd(), 'migrations');

function workspace(projectCount = 1): Workspace {
  return {
    projects: Array.from({ length: projectCount }, (_, index) => testProject({
      id: index === 0 ? 'project-1' : `project-${index + 1}`,
      name: index === 0 ? 'Test Project' : `Project ${index + 1}`,
      dcReturns: index === 0 ? { '["run:run-1",null]': null } : undefined,
    })),
    libraries: testLibraries(),
    theme: 'dark',
    unitSystem: 'imperial',
    activeProjectId: 'project-1',
  };
}

type BindValue = string | number | Uint8Array | null;

class SQLiteStatement {
  constructor(private readonly db: DatabaseSync, readonly sql: string, readonly args: BindValue[] = []) {}

  bind(...args: BindValue[]) {
    return new SQLiteStatement(this.db, this.sql, args);
  }

  allRows<T>(): T[] {
    return this.db.prepare(this.sql).all(...this.args) as T[];
  }

  async first<T>(): Promise<T | null> {
    const row = this.db.prepare(this.sql).get(...this.args) as T | undefined;
    return row ?? null;
  }

  async all<T>(): Promise<{ results: T[] }> {
    return { results: this.db.prepare(this.sql).all(...this.args) as T[] };
  }

  async run() {
    const info = this.db.prepare(this.sql).run(...this.args);
    return { success: true, meta: { changes: info.changes, last_row_id: info.lastInsertRowid } };
  }
}

class SQLiteD1 {
  prepareCount = 0;

  constructor(readonly sqlite: DatabaseSync) {}

  prepare(sql: string) {
    this.prepareCount += 1;
    return new SQLiteStatement(this.sqlite, sql);
  }

  async batch(statements: SQLiteStatement[]) {
    this.sqlite.exec('BEGIN');
    try {
      const results = statements.map((statement) => ({
        results: statement.allRows(),
        success: true,
        meta: {},
      }));
      this.sqlite.exec('COMMIT');
      return results;
    } catch (error) {
      this.sqlite.exec('ROLLBACK');
      throw error;
    }
  }
}

function applyMigration(sqlite: DatabaseSync, file: string) {
  sqlite.exec(readFileSync(path.join(migrationDir, file), 'utf8'));
}

function database({ legacy = false }: { legacy?: boolean } = {}) {
  const sqlite = new DatabaseSync(':memory:');
  applyMigration(sqlite, '0001_workspaces.sql');
  if (legacy) {
    sqlite.prepare('INSERT INTO workspaces(owner_id,revision,payload) VALUES(?,?,?)').run('user-legacy', 1, JSON.stringify(workspace()));
  }
  applyMigration(sqlite, '0002_accounts_history.sql');
  applyMigration(sqlite, '0003_usage.sql');
  applyMigration(sqlite, '0004_diagram_links.sql');
  return new SQLiteD1(sqlite);
}

function env(db: SQLiteD1, extra: Record<string, string> = {}) {
  return {
    DB: db as never,
    CLERK_SECRET_KEY: 'test-secret',
    VITE_CLERK_PUBLISHABLE_KEY: 'pk_test_publishable',
    APP_ORIGIN: ORIGIN,
    ...extra,
  };
}

function mockClerk({
  authenticated = true,
  verified = true,
  userId = 'user-a',
  issuer = ISSUER,
  banned = false,
  locked = false,
  actor = false,
  pending = false,
} = {}) {
  const getUser = vi.fn(async () => ({
    primaryEmailAddressId: 'email-1',
    emailAddresses: [{ id: 'email-1', verification: { status: verified ? 'verified' : 'unverified' } }],
    banned,
    locked,
  }));
  const authenticateRequest = vi.fn(async (_request: Request) => ({
    isAuthenticated: authenticated,
    toAuth: () => authenticated ? {
      userId,
      sessionId: `session-${userId}`,
      actor: actor ? { sub: 'impersonator' } : null,
      sessionClaims: {
        iss: issuer,
        ...(actor ? { act: { sub: 'impersonator' } } : {}),
      },
      sessionStatus: pending ? 'pending' : 'active',
    } : null,
  }));
  createClerkClientMock.mockReturnValue({ authenticateRequest, users: { getUser } } as never);
  return { authenticateRequest, getUser };
}

function request(method: 'GET' | 'PUT', userId = 'user-a', body?: string, origin: string | null = ORIGIN, suffix = '') {
  const headers = new Headers({
    Authorization: 'Bearer session-token',
    'X-Workspace-User': userId,
  });
  if (origin) headers.set('Origin', origin);
  if (body !== undefined) headers.set('Content-Type', 'application/json');
  return new Request(`${ORIGIN}/api/workspace${suffix}`, { method, headers, body });
}

async function call(req: Request, db: SQLiteD1, extra: Record<string, string> = {}): Promise<Response> {
  return (onRequest as unknown as (context: { request: Request; env: ReturnType<typeof env> }) => Promise<Response>)({ request: req, env: env(db, extra) });
}

async function save(db: SQLiteD1, revision: number, data = workspace()) {
  return call(request('PUT', 'user-a', JSON.stringify({ revision, workspace: data })), db);
}

function scalar<T>(db: SQLiteD1, sql: string, ...args: BindValue[]): T | undefined {
  return db.sqlite.prepare(sql).get(...args) as T | undefined;
}

describe('anonymous product counts', () => {
  it('only increments fixed daily buckets and never exposes a read or arbitrary metadata endpoint', async () => {
    const db = database();
    const payload = { event: 'diagram_viewed', mode: 'guest', screen: 'wide' };
    const post = (body: unknown, origin = ORIGIN, extra = {}) => lew.fetch(
      new Request(`${ORIGIN}/lew/api/usage`, {
        method: 'POST', body: JSON.stringify(body), headers: { Origin: origin, 'Content-Type': 'application/json' },
      }) as never, { ...env(db, extra), ASSETS: {} as never },
    );
    expect((await post(payload, 'https://elsewhere.example')).status).toBe(403);
    expect((await post(payload, ORIGIN, { WORKSPACE_READ_ONLY: 'true' })).status).toBe(503);
    expect((await post({ ...payload, event: 'custom' })).status).toBe(400);
    expect((await post({ ...payload, project: 'not allowed' })).status).toBe(400);
    expect((await post({ ...payload, event: 'second_job_d61' })).status).toBe(400);
    expect((await post({ ...payload, event: 'role_installer', client: 'private' })).status).toBe(400);
    expect((await post({ ...payload, event: 'design_active_d0' })).status).toBe(400);
    expect((await post('x'.repeat(257))).status).toBe(413);
    for (const header of ['DNT', 'Sec-GPC']) {
      const response = await lew.fetch(new Request(`${ORIGIN}/lew/api/usage`, {
        method: 'POST', body: JSON.stringify(payload), headers: { Origin: ORIGIN, 'Content-Type': 'application/json', [header]: '1' },
      }) as never, { ...env(db), ASSETS: {} as never });
      expect(response.status).toBe(204);
    }
    expect((await lew.fetch(new Request(`${ORIGIN}/lew/api/usage`) as never, { ...env(db), ASSETS: {} as never })).status).toBe(405);
    expect(db.prepareCount).toBe(0);
    expect((await post(payload)).status).toBe(204);
    expect((await post(payload)).status).toBe(204);
    expect((await post({ ...payload, mode: 'account', screen: 'compact' })).status).toBe(204);
    expect(db.sqlite.prepare('SELECT * FROM usage_last_7_days').all()).toEqual([
      { event: 'diagram_viewed', total: 3, public: 0, guest: 2, account: 1, wide: 2, compact: 1 },
    ]);
    expect((await post({ ...payload, event: 'second_job_d60' })).status).toBe(204);
    expect(scalar(db, "SELECT total FROM usage_daily WHERE event='second_job_d60'")).toEqual({ total: 1 });
    expect(scalar(db, 'SELECT count(*) AS n FROM accounts')).toEqual({ n: 0 });
  });
});

describe('read-only wiring diagrams', () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const ownerHeaders = {
    Origin: ORIGIN, Authorization: 'Bearer session-token', 'X-Workspace-User': 'user-a',
    'X-Diagram-Project': 'project-1', 'X-Diagram-View': 'schematic', 'Content-Type': 'image/png',
  };
  function api(db: SQLiteD1, path: string, init?: RequestInit, extra?: Record<string, string>) {
    return lew.fetch(new Request(`${ORIGIN}/lew/api/${path}`, init) as never, { ...env(db, extra), ASSETS: {} as never });
  }
  const publish = (db: SQLiteD1, headers = ownerHeaders, body: BodyInit = png) =>
    api(db, 'diagram-links', { method: 'POST', headers, body });
  const view = (db: SQLiteD1, id: string) => api(db, 'shared-diagram', { headers: { 'X-Diagram-Token': id } });

  it('rejects malformed, cross-origin and write requests to the viewer without querying D1', async () => {
    const db = database();
    const headers = { 'X-Diagram-Token': crypto.randomUUID() };
    expect((await view(db, 'invalid')).status).toBe(404);
    expect((await api(db, 'shared-diagram', { method: 'POST', headers })).status).toBe(405);
    expect((await api(db, 'shared-diagram', { headers: { ...headers, Origin: 'https://elsewhere.example' } })).status).toBe(403);
    expect((await api(db, 'workspace', { headers })).status).toBe(401);
    expect((await api(db, 'diagram-links', { headers })).status).toBe(401);
    expect(db.prepareCount).toBe(0);
  });

  it('serves only a PNG to viewers, isolates the owner by issuer and revokes immediately', async () => {
    const db = database();
    mockClerk();
    expect((await publish(db)).status).toBe(409);
    await save(db, 0);
    const created = await publish(db);
    expect(created.status).toBe(201);
    const link = await created.json() as DiagramLink;
    expect(link).toMatchObject({ view: 'schematic', projectId: 'project-1', id: expect.any(String) });
    expect((await save(db, 1, { ...workspace(), projects: [] })).status).toBe(200);
    expect(await (await api(db, 'diagram-links', { headers: ownerHeaders })).json()).toEqual([link]);
    const revoke = () => api(db, 'diagram-links', { method: 'DELETE', headers: { ...ownerHeaders, 'X-Diagram-Token': link.id } });

    mockClerk({ issuer: OTHER_ISSUER });
    await save(db, 0);
    expect(await (await api(db, 'diagram-links', { headers: ownerHeaders })).json()).toEqual([]);
    expect((await revoke()).status).toBe(404);
    mockClerk({ authenticated: false });
    const image = await view(db, link.id);
    expect(image.status).toBe(200);
    expect(image.headers.get('Content-Type')).toBe('image/png');
    expect(image.headers.get('Cache-Control')).toContain('no-store');
    expect(Buffer.from(await image.arrayBuffer())).toEqual(png);
    expect((await api(db, `shared-diagram?token=${link.id}`)).status).toBe(404);
    expect((await api(db, 'diagram-links', { headers: ownerHeaders })).status).toBe(401);
    expect((await revoke()).status).toBe(401);

    mockClerk();
    expect((await revoke()).status).toBe(204);
    expect((await view(db, link.id)).status).toBe(404);
    expect(scalar(db, 'SELECT count(*) AS n FROM workspaces')).toEqual({ n: 2 });
  });

  it('rejects unauthorised or unsafe uploads and caps active links without displacing an existing snapshot', async () => {
    const db = database();
    mockClerk();
    await save(db, 0);
    expect((await publish(db, { ...ownerHeaders, Origin: 'https://other.example' })).status).toBe(403);
    expect((await publish(db, { ...ownerHeaders, 'X-Diagram-Project': 'not-saved' })).status).toBe(409);
    expect((await publish(db, { ...ownerHeaders, 'Content-Type': 'image/svg+xml' })).status).toBe(415);
    expect((await publish(db, ownerHeaders, '<svg/>')).status).toBe(400);
    const oversizedDimensions = Buffer.from(png);
    oversizedDimensions.writeUInt32BE(100_000, 16);
    expect((await publish(db, ownerHeaders, oversizedDimensions)).status).toBe(400);
    expect((await publish(db, ownerHeaders, Buffer.concat([png, Buffer.from('secret')]))).status).toBe(400);
    expect((await publish(db, ownerHeaders, new Uint8Array(maxImageBytes + 1))).status).toBe(413);
    expect((await api(db, 'diagram-links', { method: 'POST', headers: ownerHeaders, body: png },
      { WORKSPACE_READ_ONLY: 'true' })).status).toBe(503);
    mockClerk({ verified: false });
    expect((await publish(db)).status).toBe(403);
    mockClerk();
    const first = await (await publish(db)).json() as DiagramLink;
    for (let i = 1; i < maxLinks; i++) expect((await publish(db)).status).toBe(201);
    expect((await publish(db)).status).toBe(429);
    expect((await view(db, first.id)).status).toBe(200);
  });
});

describe('workspace Pages function', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('opens the same workspace and history under /lew without provisioning or accepting old-origin writes', async () => {
    const db = database();
    mockClerk();
    expect((await save(db, 0)).status).toBe(200);
    expect((await save(db, 1, workspace(2))).status).toBe(200);
    const origin = 'https://lightcodelabs.studio';
    const read = (suffix = '') => lew.fetch(
      new Request(`${origin}/lew/api/workspace${suffix}`, { headers: request('GET', 'user-a', undefined, origin).headers }) as never,
      { ...env(db, { APP_ORIGIN: origin, WORKSPACE_READ_ONLY: 'true', DISABLE_ACCOUNT_CREATION: 'true' }), ASSETS: {} as never },
    );
    expect(await (await read()).json()).toMatchObject({ revision: 2, workspace: { projects: [{}, {}] } });
    expect(await (await read('?history=1')).json()).toMatchObject({ revision: 1 });
    expect((await call(request('PUT'), db, { APP_ORIGIN: origin })).status).toBe(403);
    expect((await call(request('PUT'), db, { LEW_REDIRECT: 'true' })).status).toBe(410);
    expect(scalar(db, 'SELECT count(*) AS n FROM accounts')).toEqual({ n: 1 });
  });

  it('redirects only the retired Pages home and leaves local project recovery available', async () => {
    const old = 'https://lightcodelaboratory.pages.dev/';
    const visit = (url: string, enabled = 'true') => legacyHome({
      request: new Request(url), env: { LEW_REDIRECT: enabled }, next: () => new Response('app'),
    } as never);
    expect((await visit(old, 'false')).status).toBe(200);
    expect((await visit(`${old}?recover=local`)).status).toBe(200);
    expect((await visit('https://preview.lightcodelaboratory.pages.dev/')).status).toBe(200);
    const redirect = await visit(`${old}?code=old-login`);
    expect(redirect.status).toBe(302);
    expect(redirect.headers.get('Location')).toBe('https://lightcodelabs.studio/lew');
  });

  it('denies unauthenticated and unverified users before touching the database', async () => {
    const db = database();
    mockClerk({ authenticated: false });
    const unauthenticated = await call(request('GET'), db);
    expect(unauthenticated.status).toBe(401);
    expect(db.prepareCount).toBe(0);

    mockClerk({ verified: false });
    const unverified = await call(request('GET'), db);
    expect(unverified.status).toBe(403);
    expect(db.prepareCount).toBe(0);
  });

  it('rejects invalid issuer claims before database access', async () => {
    const db = database();
    mockClerk({ issuer: 'http://insecure.example.com' });
    expect((await call(request('GET'), db)).status).toBe(403);
    mockClerk({ issuer: 'https://issuer.example.com/path' });
    expect((await call(request('GET'), db)).status).toBe(403);
    expect(db.prepareCount).toBe(0);
  });

  it('rejects cross-origin writes and account-switch header mismatches before database access', async () => {
    const db = database();
    mockClerk();
    const payload = JSON.stringify({ revision: 0, workspace: workspace() });
    const crossOrigin = await call(request('PUT', 'user-a', payload, 'https://evil.example.com'), db);
    expect(crossOrigin.status).toBe(403);
    const mismatched = await call(request('PUT', 'user-b', payload), db);
    expect(mismatched.status).toBe(403);
    expect(db.prepareCount).toBe(0);
  });

  it('rejects impersonated, pending, banned, and locked sessions before database access', async () => {
    const db = database();
    mockClerk({ actor: true });
    expect((await call(request('GET'), db)).status).toBe(403);
    mockClerk({ pending: true });
    expect((await call(request('GET'), db)).status).toBe(403);
    mockClerk({ banned: true });
    expect((await call(request('GET'), db)).status).toBe(403);
    mockClerk({ locked: true });
    expect((await call(request('GET'), db)).status).toBe(403);
    expect(db.prepareCount).toBe(0);
  });

  it('rejects missing write Origin and cookie-only authentication before database access', async () => {
    const db = database();
    mockClerk();
    const payload = JSON.stringify({ revision: 0, workspace: workspace() });
    expect((await call(request('PUT', 'user-a', payload, null), db)).status).toBe(403);

    const cookieOnly = new Request(`${ORIGIN}/api/workspace`, {
      method: 'GET',
      headers: { Cookie: '__session=cookie-token', 'X-Workspace-User': 'user-a' },
    });
    expect((await call(cookieOnly, db)).status).toBe(401);
    expect(db.prepareCount).toBe(0);
  });

  it('forwards only the bearer authorization header to Clerk authentication', async () => {
    const db = database();
    const { authenticateRequest } = mockClerk();
    const headers = new Headers({
      Authorization: 'Bearer session-token',
      'X-Workspace-User': 'user-a',
      Cookie: 'secret-cookie=must-not-forward',
      'X-Arbitrary': 'must-not-forward',
    });
    const req = new Request(`${ORIGIN}/api/workspace`, { method: 'GET', headers });
    expect((await call(req, db)).status).toBe(200);
    const forwarded = authenticateRequest.mock.calls[0][0] as Request;
    expect(forwarded.headers.get('Authorization')).toBe('Bearer session-token');
    expect(forwarded.headers.get('Cookie')).toBeNull();
    expect(forwarded.headers.get('X-Arbitrary')).toBeNull();
    expect([...forwarded.headers.keys()]).toEqual(['authorization']);
  });

  it('provisions with a random storage key, round trips data, and never exposes it as authority', async () => {
    const db = database();
    mockClerk();
    expect((await call(request('GET'), db)).status).toBe(200);
    expect(scalar<{ n: number }>(db, 'SELECT count(*) AS n FROM accounts')?.n).toBe(0);

    const first = await save(db, 0);
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ revision: 1 });
    const account = scalar<{ storage_key: string; account_id: string; issuer: string; subject: string }>(db, 'SELECT storage_key,account_id,issuer,subject FROM accounts');
    expect(account?.storage_key).toMatch(/^[0-9a-f-]{36}$/);
    expect(account?.storage_key).not.toBe('user-a');
    expect(account?.account_id).toMatch(/^[0-9a-f]{32}$/);
    expect(account?.issuer).toBe(ISSUER);
    expect(account?.subject).toBe('user-a');

    const read = await call(request('GET'), db);
    const body = await read.json() as { revision: number; workspace: Workspace };
    expect(body.revision).toBe(1);
    expect(body.workspace.projects[0].dcReturns).toEqual({ '["run:run-1",null]': null });
    expect(read.headers.get('Cache-Control')).toBe('private, no-store');

    expect(await (await save(db, 1)).json()).toEqual({ revision: 2 });
    const stale = await save(db, 1, { ...workspace(), projects: [] });
    expect(stale.status).toBe(409);
    expect(JSON.parse(String(scalar<{ payload: string }>(db, 'SELECT payload FROM workspaces')?.payload)).projects).toHaveLength(1);
  });

  it('isolates the same subject across different verified issuers', async () => {
    const db = database();
    mockClerk({ issuer: ISSUER });
    await save(db, 0);
    mockClerk({ issuer: OTHER_ISSUER });
    const empty = await call(request('GET'), db);
    expect(await empty.json()).toEqual({ revision: 0, workspace: null });
    await save(db, 0, { ...workspace(), projects: [] });
    const rows = db.sqlite.prepare('SELECT issuer,subject,payload FROM accounts JOIN workspaces ON workspaces.owner_id=accounts.storage_key ORDER BY issuer').all() as { issuer: string; subject: string; payload: string }[];
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((row) => row.issuer))).toEqual(new Set([ISSUER, OTHER_ISSUER]));
    expect(new Set(rows.map((row) => row.subject))).toEqual(new Set(['user-a']));
    expect(rows.map((row) => JSON.parse(row.payload).projects.length).sort()).toEqual([0, 1]);
  });

  it('backfills legacy rows and fails closed until unbound legacy data is migrated', async () => {
    const db = database({ legacy: true });
    const legacy = scalar<{ issuer: string; subject: string; storage_key: string }>(db, 'SELECT issuer,subject,storage_key FROM accounts');
    expect(legacy).toEqual({ issuer: 'legacy:unbound', subject: 'user-legacy', storage_key: 'user-legacy' });
    mockClerk();
    expect((await call(request('GET'), db)).status).toBe(503);
    expect((await save(db, 0)).status).toBe(503);
    expect(scalar<{ n: number }>(db, 'SELECT count(*) AS n FROM accounts WHERE issuer=?', ISSUER)?.n).toBe(0);
  });

  it('database trigger blocks late orphan workspace rows from old code', () => {
    const db = database();
    expect(() => db.sqlite.prepare('INSERT INTO workspaces(owner_id,revision,payload) VALUES(?,?,?)').run('orphan', 1, JSON.stringify(workspace()))).toThrow('Missing account');
    expect(scalar<{ n: number }>(db, 'SELECT count(*) AS n FROM workspaces WHERE owner_id=?', 'orphan')?.n).toBe(0);
  });

  it('rolls back account mapping when atomic first workspace insert fails', async () => {
    const db = database();
    db.sqlite.exec("CREATE TRIGGER fail_insert BEFORE INSERT ON workspaces BEGIN SELECT RAISE(ABORT,'test'); END;");
    mockClerk();
    expect((await save(db, 0)).status).toBe(500);
    expect(scalar<{ n: number }>(db, 'SELECT count(*) AS n FROM accounts')?.n).toBe(0);
    expect(scalar<{ n: number }>(db, 'SELECT count(*) AS n FROM workspaces')?.n).toBe(0);
  });

  it('supports read-only and account-creation-disabled modes', async () => {
    const db = database();
    mockClerk();
    expect((await save(db, 0)).status).toBe(200);

    const readOnlyCount = db.prepareCount;
    const blocked = await call(request('PUT', 'user-a', JSON.stringify({ revision: 1, workspace: workspace() })), db, { WORKSPACE_READ_ONLY: 'true' });
    expect(blocked.status).toBe(503);
    expect(db.prepareCount).toBe(readOnlyCount);

    const emptyDb = database();
    mockClerk({ userId: 'new-user' });
    expect((await call(request('GET', 'new-user'), emptyDb, { DISABLE_ACCOUNT_CREATION: 'true' })).status).toBe(403);
    expect((await call(request('PUT', 'new-user', JSON.stringify({ revision: 0, workspace: workspace() })), emptyDb, { DISABLE_ACCOUNT_CREATION: 'true' })).status).toBe(403);
    expect(scalar<{ n: number }>(emptyDb, 'SELECT count(*) AS n FROM accounts')?.n).toBe(0);
  });

  it('serves bounded owner-only history and does not archive rejected CAS writes', async () => {
    const db = database();
    mockClerk();
    expect((await call(request('GET', 'user-a', undefined, ORIGIN, '?history=list'), db).then((res) => res.json()))).toEqual({ versions: [] });
    expect((await call(request('GET', 'user-a', undefined, ORIGIN, '?history=1'), db)).status).toBe(404);

    await save(db, 0);
    for (let revision = 1; revision <= 13; revision += 1) {
      expect((await save(db, revision, { ...workspace(), activeProjectId: `project-1` })).status).toBe(200);
    }
    expect((await save(db, 1)).status).toBe(409);

    const listResponse = await call(request('GET', 'user-a', undefined, ORIGIN, '?history=list'), db);
    const list = await listResponse.json() as { versions: { revision: number }[] };
    expect(list.versions.length).toBeGreaterThan(0);
    expect(list.versions.length).toBeLessThanOrEqual(11);
    expect(list.versions[0].revision).toBe(13);
    expect(list.versions.some((version) => version.revision === 1)).toBe(true);
    const count = scalar<{ n: number }>(db, 'SELECT count(*) AS n FROM workspace_history')?.n;
    expect(count).toBe(list.versions.length);
    expect(count).toBeLessThanOrEqual(11);

    const detail = await call(request('GET', 'user-a', undefined, ORIGIN, `?history=${list.versions[0].revision}`), db);
    expect(detail.status).toBe(200);
    const detailBody = await detail.json() as { revision: number; workspace: Workspace };
    expect(detailBody.revision).toBe(list.versions[0].revision);
    expect(detailBody.workspace.projects).toHaveLength(1);

    mockClerk({ userId: 'user-b' });
    expect(await (await call(request('GET', 'user-b', undefined, ORIGIN, '?history=list'), db).then((res) => res.json()))).toEqual({ versions: [] });
    expect((await call(request('GET', 'user-b', undefined, ORIGIN, `?history=${list.versions[0].revision}`), db)).status).toBe(404);
  });

  it('rejects malformed history suffixes and malformed payloads fail closed', async () => {
    const db = database();
    mockClerk();
    await save(db, 0);
    expect((await call(request('GET', 'user-a', undefined, ORIGIN, '?history=0'), db)).status).toBe(400);
    expect((await call(request('GET', 'user-a', undefined, ORIGIN, '?history=listx'), db)).status).toBe(400);
    expect((await call(request('PUT', 'user-a', JSON.stringify({ revision: 1, workspace: workspace() }), ORIGIN, '?unexpected=1'), db)).status).toBe(400);

    db.sqlite.prepare("UPDATE workspaces SET payload='{}' WHERE owner_id=(SELECT storage_key FROM accounts)").run();
    expect((await call(request('GET'), db)).status).toBe(500);
  });

  it('applies planner SQL atomically for two users preserving payload/history and reverses it', async () => {
    const db = database();
    const insert = db.sqlite.prepare('INSERT INTO accounts(account_id,storage_key,issuer,subject) VALUES(?,?,?,?)');
    const id1 = '0123456789abcdef0123456789abcdef';
    const id2 = 'fedcba9876543210fedcba9876543210';
    insert.run(id1, 'storage-1', ISSUER, 'user_a1');
    insert.run(id2, 'storage-2', ISSUER, 'user_a2');
    const workspaceInsert = db.sqlite.prepare('INSERT INTO workspaces(owner_id,revision,payload) VALUES(?,?,?)');
    const payload1 = JSON.stringify(workspace());
    const payload2 = JSON.stringify({ ...workspace(), theme: 'light' as const });
    workspaceInsert.run('storage-1', 7, payload1);
    workspaceInsert.run('storage-2', 4, payload2);
    db.sqlite.prepare('INSERT INTO workspace_history(storage_key,revision,payload,saved_at) VALUES(?,?,?,?)').run('storage-1', 6, payload1, '2026-01-01 00:00:00');

    const manifest = {
      fromIssuer: ISSUER,
      toIssuer: OTHER_ISSUER,
      links: [
        { accountId: id1, fromSubject: 'user_a1', toSubject: 'user_b1', revision: 7 },
        { accountId: id2, fromSubject: 'user_a2', toSubject: 'user_b2', revision: 4 },
      ],
    };
    const sql = planAccountMigrationSql(manifest);
    const migrated = db.sqlite.prepare(sql).all() as { account_id: string }[];
    expect(migrated.map((row) => row.account_id).sort()).toEqual([id1, id2].sort());
    const after = db.sqlite.prepare('SELECT account_id,issuer,subject,storage_key FROM accounts ORDER BY account_id').all() as { account_id: string; issuer: string; subject: string; storage_key: string }[];
    expect(after.every((row) => row.issuer === OTHER_ISSUER)).toBe(true);
    expect(after.map((row) => row.subject).sort()).toEqual(['user_b1', 'user_b2']);
    expect(scalar<{ payload: string }>(db, 'SELECT payload FROM workspaces WHERE owner_id=?', 'storage-1')?.payload).toBe(payload1);
    expect(scalar<{ payload: string }>(db, 'SELECT payload FROM workspaces WHERE owner_id=?', 'storage-2')?.payload).toBe(payload2);
    expect(scalar<{ n: number }>(db, 'SELECT count(*) AS n FROM workspace_history WHERE storage_key=?', 'storage-1')?.n).toBe(1);

    const reverse = planAccountMigrationSql({
      fromIssuer: OTHER_ISSUER,
      toIssuer: ISSUER,
      links: [
        { accountId: id1, fromSubject: 'user_b1', toSubject: 'user_a1', revision: 7 },
        { accountId: id2, fromSubject: 'user_b2', toSubject: 'user_a2', revision: 4 },
      ],
    });
    expect((db.sqlite.prepare(reverse).all() as { account_id: string }[]).length).toBe(2);
    expect(scalar<{ issuer: string; subject: string }>(db, 'SELECT issuer,subject FROM accounts WHERE account_id=?', id1)).toEqual({ issuer: ISSUER, subject: 'user_a1' });
  });

  it('emits planner SQL on stdout without database access', () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), 'lightcode-planner-test-'));
    try {
      const manifestPath = path.join(directory, 'manifest.json');
      writeFileSync(manifestPath, JSON.stringify({
        fromIssuer: ISSUER,
        toIssuer: OTHER_ISSUER,
        links: [{ accountId: '0123456789abcdef0123456789abcdef', fromSubject: 'user_a1', toSubject: 'user_b1', revision: 7 }],
      }));
      const output = execFileSync(process.execPath, [path.resolve('scripts/plan-account-migration.mjs'), manifestPath], { encoding: 'utf8' });
      expect(output).toContain('WITH links(id,old_sub,new_sub,rev) AS (VALUES');
      expect(output).toContain('RETURNING account_id;');
      expect(new TextEncoder().encode(output).byteLength).toBeLessThan(95_000);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('refuses stale, incomplete, and duplicate migration links', () => {
    const base = {
      fromIssuer: ISSUER,
      toIssuer: OTHER_ISSUER,
      links: [{ accountId: '0123456789abcdef0123456789abcdef', fromSubject: 'user_a', toSubject: 'user_b', revision: 2 }],
    };
    expect(() => planAccountMigrationSql({
      ...base,
      links: [{ ...base.links[0], fromSubject: 'user_same1', toSubject: 'user_same1' }],
    })).not.toThrow();
    expect(() => planAccountMigrationSql({ ...base, links: [{ accountId: base.links[0].accountId, fromSubject: 'user_a', toSubject: 'user_b' }] })).toThrow('missing or unknown');
    expect(() => planAccountMigrationSql({ ...base, links: [base.links[0], { ...base.links[0], revision: 3 }] })).toThrow('duplicate');

    const db = database();
    db.sqlite.prepare('INSERT INTO accounts(account_id,storage_key,issuer,subject) VALUES(?,?,?,?)').run(base.links[0].accountId, 'storage-stale', ISSUER, 'user_a');
    db.sqlite.prepare('INSERT INTO workspaces(owner_id,revision,payload) VALUES(?,?,?)').run('storage-stale', 3, JSON.stringify(workspace()));
    const sql = planAccountMigrationSql(base);
    expect(db.sqlite.prepare(sql).all()).toEqual([]);
    expect(scalar<{ issuer: string; subject: string }>(db, 'SELECT issuer,subject FROM accounts')).toEqual({ issuer: ISSUER, subject: 'user_a' });
  });

  it('refuses a migration manifest missing a link for another existing account', () => {
    const db = database();
    const insertAccount = db.sqlite.prepare('INSERT INTO accounts(account_id,storage_key,issuer,subject) VALUES(?,?,?,?)');
    insertAccount.run('0123456789abcdef0123456789abcdef', 'storage-a', ISSUER, 'user_a');
    insertAccount.run('fedcba9876543210fedcba9876543210', 'storage-b', ISSUER, 'user_b');
    const insertWorkspace = db.sqlite.prepare('INSERT INTO workspaces(owner_id,revision,payload) VALUES(?,?,?)');
    insertWorkspace.run('storage-a', 2, JSON.stringify(workspace()));
    insertWorkspace.run('storage-b', 3, JSON.stringify(workspace()));
    const sql = planAccountMigrationSql({
      fromIssuer: ISSUER,
      toIssuer: OTHER_ISSUER,
      links: [{ accountId: '0123456789abcdef0123456789abcdef', fromSubject: 'user_a', toSubject: 'user_c', revision: 2 }],
    });
    expect(db.sqlite.prepare(sql).all()).toEqual([]);
    expect(scalar<{ n: number }>(db, 'SELECT count(*) AS n FROM accounts WHERE issuer=?', ISSUER)?.n).toBe(2);
  });

  it('rejects malformed and oversized bodies', async () => {
    const db = database();
    mockClerk();
    const malformed = await call(request('PUT', 'user-a', '{'), db);
    expect(malformed.status).toBe(400);
    const emptyLibraries = { leds: [], controllers: [], powerSupplies: [], distros: [], receivers: [], accessories: [] };
    const largeWorkspace = {
      ...workspace(),
      projects: [testProject({ siteNotes: 'x'.repeat(1_499_000) })],
      libraries: emptyLibraries,
    };
    const largeBody = JSON.stringify({ revision: 0, workspace: largeWorkspace });
    expect(new TextEncoder().encode(largeBody).byteLength).toBeLessThan(1_510_000);
    const tooLargeWorkspace = await call(request('PUT', 'user-a', largeBody), db);
    expect(tooLargeWorkspace.status).toBe(413);
    expect(scalar<{ n: number }>(db, 'SELECT count(*) AS n FROM accounts')?.n).toBe(0);

    const valid = JSON.stringify({ revision: 0, workspace: workspace() });
    const oversized = await call(request('PUT', 'user-a', valid + ' '.repeat(1_510_001)), db);
    expect(oversized.status).toBe(413);
    expect(scalar<{ n: number }>(db, 'SELECT count(*) AS n FROM workspaces')?.n).toBe(0);
    expect(scalar<{ n: number }>(db, 'SELECT count(*) AS n FROM accounts')?.n).toBe(0);
  });
});
