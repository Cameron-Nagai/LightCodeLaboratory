import { createClerkClient } from '@clerk/backend';
import type { D1Database, PagesFunction, Response as CfResponse, Request as CfRequest } from '@cloudflare/workers-types';
import { saveSchema, workspaceSchema, type WorkspaceReadResponse } from '../../src/cloud/schema';
import { contentType, fromApp, readBody } from '../../worker/http';

export interface WorkspaceEnv {
  DB: D1Database;
  CLERK_SECRET_KEY: string;
  VITE_CLERK_PUBLISHABLE_KEY: string;
  APP_ORIGIN: string;
  WORKSPACE_READ_ONLY?: string;
  DISABLE_ACCOUNT_CREATION?: string;
}

const MAX_WORKSPACE_BYTES = 1_500_000;
const MAX_BODY_BYTES = 1_510_000;

function json(body: unknown, status = 200): CfResponse {
  return Response.json(body, {
    status,
    headers: {
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  }) as unknown as CfResponse;
}

function failure(status: number): CfResponse {
  return json({ error: 'workspace unavailable' }, status);
}

function bearerRequest(request: Request): Request {
  return new Request(request.url, { method: request.method, headers: { Authorization: request.headers.get('Authorization')! } });
}

function canonicalHttpsOrigin(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return undefined;
    if (value !== url.origin) return undefined;
    return url.origin;
  } catch {
    return undefined;
  }
}

type HistoryRequest =
  | { mode: 'none' }
  | { mode: 'list' }
  | { mode: 'detail'; revision: number }
  | { mode: 'invalid' };

function historyRequest(request: Request): HistoryRequest {
  const params = new URL(request.url).searchParams;
  const keys = [...new Set(params.keys())];
  if (keys.length === 0) return { mode: 'none' };
  if (keys.length !== 1 || keys[0] !== 'history' || params.getAll('history').length !== 1) return { mode: 'invalid' };
  const value = params.get('history');
  if (value === 'list') return { mode: 'list' };
  if (!/^[1-9]\d*$/.test(value ?? '')) return { mode: 'invalid' };
  const revision = Number(value);
  if (!Number.isSafeInteger(revision) || revision < 1) return { mode: 'invalid' };
  return { mode: 'detail', revision };
}

export const onRequest: PagesFunction<WorkspaceEnv & { LEW_REDIRECT?: string }> = ({ request, env }) =>
  env.LEW_REDIRECT === 'true' ? failure(410) : handleWorkspace(request, env);

export async function verifiedWorkspaceUser(request: Request, env: WorkspaceEnv) {
  if (!env.DB || !env.CLERK_SECRET_KEY || !env.VITE_CLERK_PUBLISHABLE_KEY || !env.APP_ORIGIN) return 500;
  if (!fromApp(request, env.APP_ORIGIN)) return 403;
  const authorization = request.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ') || authorization.length <= 7) return 401;

  const clerk = createClerkClient({
    secretKey: env.CLERK_SECRET_KEY,
    publishableKey: env.VITE_CLERK_PUBLISHABLE_KEY,
  });
  const state = await clerk.authenticateRequest(bearerRequest(request), {
    authorizedParties: [env.APP_ORIGIN],
    acceptsToken: 'session_token',
  });
  if (!state.isAuthenticated) return 401;
  const auth = state.toAuth();
  const userId = auth?.userId;
  if (!userId || !auth.sessionId) return 401;
  if (auth.actor || auth.sessionClaims?.act || auth.sessionStatus === 'pending') return 403;
  if (request.headers.get('X-Workspace-User') !== userId) return 403;
  const issuer = canonicalHttpsOrigin(auth.sessionClaims?.iss);
  if (!issuer) return 403;

  const user = await clerk.users.getUser(userId);
  const verified = user.emailAddresses.some((email) => email.id === user.primaryEmailAddressId && email.verification?.status === 'verified');
  if (!verified || user.banned || user.locked) return 403;
  if (request.method !== 'GET' && env.WORKSPACE_READ_ONLY === 'true') return 503;
  return { issuer, userId };
}

export async function workspaceAccount(env: WorkspaceEnv, { issuer, userId }: { issuer: string; userId: string }) {
  const blocked = await env.DB.prepare('SELECT 1 AS blocked FROM accounts WHERE issuer=\'legacy:unbound\' LIMIT 1').first();
  if (blocked) return 503;
  const account = await env.DB.prepare('SELECT account_id,storage_key FROM accounts WHERE issuer=? AND subject=?')
    .bind(issuer, userId).first<{ account_id: string; storage_key: string }>();
  if (!account && env.DISABLE_ACCOUNT_CREATION === 'true') return 403;
  return account;
}

export async function handleWorkspace(incoming: CfRequest, env: WorkspaceEnv) {
  const request = incoming as unknown as Request;
  if (request.method !== 'GET' && request.method !== 'PUT') return failure(405);

  try {
    const identity = await verifiedWorkspaceUser(request, env);
    if (typeof identity === 'number') return failure(identity);
    const { issuer, userId } = identity;
    const history = historyRequest(request);
    if (history.mode === 'invalid' || (request.method === 'PUT' && history.mode !== 'none')) return failure(400);

    let input: ReturnType<typeof saveSchema.parse> | undefined;
    if (request.method === 'PUT') {
      if (contentType(request) !== 'application/json') return failure(400);
      const body = await readBody(request, MAX_BODY_BYTES);
      if (typeof body === 'number') return failure(body);
      try {
        input = saveSchema.parse(JSON.parse(new TextDecoder().decode(body)));
      } catch {
        return failure(400);
      }
    }

    let payload: string | undefined;
    if (input) {
      payload = JSON.stringify(input.workspace);
      if (new TextEncoder().encode(payload).byteLength > MAX_WORKSPACE_BYTES) return failure(413);
    }

    const account = await workspaceAccount(env, identity);
    if (typeof account === 'number') return failure(account);

    if (!account && request.method === 'GET') {
      if (history.mode === 'list') return json({ versions: [] });
      if (history.mode === 'detail') return failure(404);
      return json({ revision: 0, workspace: null } satisfies WorkspaceReadResponse);
    }

    if (!account) {
      if (!input || input.revision !== 0 || payload === undefined) return failure(403);
      const storageKey = crypto.randomUUID();
      const [, inserted] = await env.DB.batch([
        env.DB.prepare('INSERT INTO accounts(storage_key,issuer,subject) VALUES(?,?,?) ON CONFLICT(issuer,subject) DO NOTHING').bind(storageKey, issuer, userId),
        env.DB.prepare('INSERT INTO workspaces(owner_id,revision,payload) SELECT storage_key,1,? FROM accounts WHERE issuer=? AND subject=? AND storage_key=? RETURNING revision').bind(payload, issuer, userId, storageKey),
      ]);
      return inserted.results.length === 1 ? json({ revision: 1 }) : failure(409);
    }

    if (request.method === 'GET') {
      if (history.mode === 'list') {
        const rows = await env.DB.prepare('SELECT h.revision,h.saved_at,h.archived_at FROM workspace_history h JOIN accounts a ON h.storage_key=a.storage_key WHERE a.issuer=? AND a.subject=? AND a.account_id=? ORDER BY h.revision DESC LIMIT 18').bind(issuer, userId, account.account_id).all();
        return json({ versions: rows.results ?? [] });
      }
      if (history.mode === 'detail') {
        const row = await env.DB.prepare('SELECT h.revision,h.payload FROM workspace_history h JOIN accounts a ON h.storage_key=a.storage_key WHERE a.issuer=? AND a.subject=? AND a.account_id=? AND h.revision=?').bind(issuer, userId, account.account_id, history.revision).first<{ revision: number; payload: string }>();
        if (!row) return failure(404);
        try {
          const workspace = workspaceSchema.parse(JSON.parse(row.payload));
          return json({ revision: row.revision, workspace } satisfies WorkspaceReadResponse);
        } catch {
          return failure(500);
        }
      }

      const row = await env.DB.prepare('SELECT w.revision,w.payload FROM workspaces w JOIN accounts a ON a.storage_key=w.owner_id WHERE a.issuer=? AND a.subject=? AND a.account_id=?').bind(issuer, userId, account.account_id).first<{ revision: number; payload: string }>();
      if (!row) return json({ revision: 0, workspace: null } satisfies WorkspaceReadResponse);
      try {
        const workspace = workspaceSchema.parse(JSON.parse(row.payload));
        return json({ revision: row.revision, workspace } satisfies WorkspaceReadResponse);
      } catch {
        return failure(500);
      }
    }

    if (!input || payload === undefined) return failure(400);

    const row = input.revision === 0
      ? await env.DB.prepare('INSERT INTO workspaces(owner_id,revision,payload) SELECT storage_key,1,? FROM accounts WHERE issuer=? AND subject=? AND account_id=? ON CONFLICT(owner_id) DO NOTHING RETURNING revision').bind(payload, issuer, userId, account.account_id).first<{ revision: number }>()
      : await env.DB.prepare('UPDATE workspaces SET payload=?,revision=revision+1,updated_at=CURRENT_TIMESTAMP WHERE owner_id=(SELECT storage_key FROM accounts WHERE issuer=? AND subject=? AND account_id=?) AND revision=? RETURNING revision').bind(payload, issuer, userId, account.account_id, input.revision).first<{ revision: number }>();
    if (!row) return failure(409);
    return json({ revision: row.revision });
  } catch {
    return failure(500);
  }
};
