import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createClerkClient } from '@clerk/backend';
import { onRequest } from '../../../functions/api/workspace';
import { testLibraries, testProject } from '../../engine/__tests__/helpers';
import type { Workspace } from '../schema';

vi.mock('@clerk/backend', () => ({ createClerkClient: vi.fn() }));

const ORIGIN = 'https://planner.example.com';
const createClerkClientMock = vi.mocked(createClerkClient);

function workspace(): Workspace {
  return {
    projects: [testProject({ dcReturns: { '["run:run-1",null]': null } })],
    libraries: testLibraries(),
    theme: 'dark',
    unitSystem: 'imperial',
    activeProjectId: 'project-1',
  };
}

class FakeD1 {
  readonly rows = new Map<string, { revision: number; payload: string }>();
  prepareCount = 0;

  prepare(query: string) {
    this.prepareCount += 1;
    return {
      bind: (...args: unknown[]) => ({
        first: async () => {
          if (query === 'SELECT revision, payload FROM workspaces WHERE owner_id = ?') {
            const row = this.rows.get(String(args[0]));
            return row ? { revision: row.revision, payload: row.payload } : undefined;
          }
          if (query === 'INSERT INTO workspaces (owner_id, revision, payload) VALUES (?, 1, ?) ON CONFLICT(owner_id) DO NOTHING RETURNING revision') {
            const [ownerId, payload] = args.map(String);
            if (this.rows.has(ownerId)) return undefined;
            this.rows.set(ownerId, { revision: 1, payload });
            return { revision: 1 };
          }
          if (query === 'UPDATE workspaces SET payload = ?, revision = revision + 1, updated_at = CURRENT_TIMESTAMP WHERE owner_id = ? AND revision = ? RETURNING revision') {
            const [payload, ownerId, revision] = [String(args[0]), String(args[1]), Number(args[2])];
            const row = this.rows.get(ownerId);
            if (!row || row.revision !== revision) return undefined;
            row.payload = payload;
            row.revision += 1;
            return { revision: row.revision };
          }
          throw new Error(`Unexpected query: ${query}`);
        },
      }),
    };
  }
}

function env(db: FakeD1) {
  return {
    DB: db as never,
    CLERK_SECRET_KEY: 'test-secret',
    VITE_CLERK_PUBLISHABLE_KEY: 'pk_test_publishable',
    APP_ORIGIN: ORIGIN,
  };
}

function mockClerk({ authenticated = true, verified = true, userId = 'user-a', banned = false, locked = false, actor = false, pending = false } = {}) {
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
      sessionClaims: actor ? { act: { sub: 'impersonator' } } : {},
      sessionStatus: pending ? 'pending' : 'active',
    } : null,
  }));
  createClerkClientMock.mockReturnValue({ authenticateRequest, users: { getUser } } as never);
  return { authenticateRequest, getUser };
}

function request(method: 'GET' | 'PUT', userId = 'user-a', body?: string, origin: string | null = ORIGIN) {
  const headers = new Headers({
    Authorization: 'Bearer session-token',
    'X-Workspace-User': userId,
  });
  if (origin) headers.set('Origin', origin);
  if (body !== undefined) headers.set('Content-Type', 'application/json');
  return new Request(`${ORIGIN}/api/workspace`, { method, headers, body });
}

async function call(req: Request, db: FakeD1): Promise<Response> {
  return (onRequest as unknown as (context: { request: Request; env: ReturnType<typeof env> }) => Promise<Response>)({ request: req, env: env(db) });
}

describe('workspace Pages function', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('denies unauthenticated and unverified users before touching the database', async () => {
    const db = new FakeD1();
    mockClerk({ authenticated: false });
    const unauthenticated = await call(request('GET'), db);
    expect(unauthenticated.status).toBe(401);
    expect(db.prepareCount).toBe(0);

    mockClerk({ verified: false });
    const unverified = await call(request('GET'), db);
    expect(unverified.status).toBe(403);
    expect(db.prepareCount).toBe(0);
  });

  it('rejects cross-origin writes and account-switch header mismatches before database access', async () => {
    const db = new FakeD1();
    mockClerk();
    const payload = JSON.stringify({ revision: 0, workspace: workspace() });
    const crossOrigin = await call(request('PUT', 'user-a', payload, 'https://evil.example.com'), db);
    expect(crossOrigin.status).toBe(403);
    const mismatched = await call(request('PUT', 'user-b', payload), db);
    expect(mismatched.status).toBe(403);
    expect(db.prepareCount).toBe(0);
  });


  it('rejects impersonated, pending, banned, and locked sessions before database access', async () => {
    const db = new FakeD1();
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
    const db = new FakeD1();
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
    const db = new FakeD1();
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

  it('round trips a validated workspace and reports stale saves with 409 without overwriting', async () => {
    const db = new FakeD1();
    mockClerk();
    const first = await call(request('PUT', 'user-a', JSON.stringify({ revision: 0, workspace: workspace() })), db);
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ revision: 1 });

    const read = await call(request('GET'), db);
    expect(read.status).toBe(200);
    const body = await read.json() as { revision: number; workspace: Workspace };
    expect(body.revision).toBe(1);
    expect(body.workspace.projects[0].dcReturns).toEqual({ '["run:run-1",null]': null });
    expect(body.workspace.activeProjectId).toBe('project-1');
    expect(read.headers.get('Cache-Control')).toBe('private, no-store');

    const second = await call(request('PUT', 'user-a', JSON.stringify({ revision: 1, workspace: workspace() })), db);
    expect(await second.json()).toEqual({ revision: 2 });
    const stalePayload = JSON.stringify({ revision: 1, workspace: { ...workspace(), projects: [] } });
    const stale = await call(request('PUT', 'user-a', stalePayload), db);
    expect(stale.status).toBe(409);
    expect(db.rows.get('user-a')?.payload).not.toBe(JSON.stringify({ ...workspace(), projects: [] }));
  });

  it('isolates rows by verified user id rather than client supplied identity', async () => {
    const db = new FakeD1();
    mockClerk({ userId: 'user-a' });
    await call(request('PUT', 'user-a', JSON.stringify({ revision: 0, workspace: workspace() })), db);
    mockClerk({ userId: 'user-b' });
    const empty = await call(request('GET', 'user-b'), db);
    expect(await empty.json()).toEqual({ revision: 0, workspace: null });
    await call(request('PUT', 'user-b', JSON.stringify({ revision: 0, workspace: { ...workspace(), projects: [] } })), db);
    expect(db.rows.get('user-a')).toBeDefined();
    expect(db.rows.get('user-b')).toBeDefined();
    expect(JSON.parse(db.rows.get('user-a')!.payload).projects).toHaveLength(1);
    expect(JSON.parse(db.rows.get('user-b')!.payload).projects).toHaveLength(0);
  });

  it('rejects malformed and oversized bodies', async () => {
    const db = new FakeD1();
    mockClerk();
    const malformed = await call(request('PUT', 'user-a', '{'), db);
    expect(malformed.status).toBe(400);
    const valid = JSON.stringify({ revision: 0, workspace: workspace() });
    const oversized = await call(request('PUT', 'user-a', valid + ' '.repeat(1_510_001)), db);
    expect(oversized.status).toBe(413);
    expect(db.rows.size).toBe(0);
  });
});
