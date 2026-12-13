import { createClerkClient } from '@clerk/backend';
import type { D1Database, PagesFunction, Response as CfResponse } from '@cloudflare/workers-types';
import { saveSchema, workspaceSchema, type WorkspaceReadResponse } from '../../src/cloud/schema';

interface Env {
  DB: D1Database;
  CLERK_SECRET_KEY: string;
  VITE_CLERK_PUBLISHABLE_KEY: string;
  APP_ORIGIN: string;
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

async function readLimited(request: Request, limit: number): Promise<{ text?: string; oversized: boolean }> {
  if (!request.body) return { text: '', oversized: false };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel().catch(() => undefined);
        return { oversized: true };
      }
      chunks.push(value);
    }
  } catch {
    return { oversized: false };
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { text: new TextDecoder().decode(bytes), oversized: false };
}

function bearerRequest(request: Request): Request {
  return new Request(request.url, { method: request.method, headers: { Authorization: request.headers.get('Authorization')! } });
}

export const onRequest: PagesFunction<Env> = async (context) => {
  const { env } = context;
  const request = context.request as unknown as Request;
  if (context.request.method === 'PUT') return failure(503);
  if (!env.DB || !env.CLERK_SECRET_KEY || !env.VITE_CLERK_PUBLISHABLE_KEY || !env.APP_ORIGIN) return failure(500);
  if (request.method !== 'GET' && request.method !== 'PUT') return failure(405);

  let appOrigin: string;
  try {
    appOrigin = new URL(env.APP_ORIGIN).origin;
    if (new URL(request.url).origin !== appOrigin) return failure(403);
  } catch {
    return failure(500);
  }
  const origin = request.headers.get('Origin');
  if (origin && origin !== appOrigin) return failure(403);
  if (request.method === 'PUT' && origin !== appOrigin) return failure(403);
  const authorization = request.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ') || authorization.length <= 7) return failure(401);

  try {
    const clerk = createClerkClient({
      secretKey: env.CLERK_SECRET_KEY,
      publishableKey: env.VITE_CLERK_PUBLISHABLE_KEY,
    });
    const state = await clerk.authenticateRequest(bearerRequest(request), {
      authorizedParties: [appOrigin],
      acceptsToken: 'session_token',
    });
    if (!state.isAuthenticated) return failure(401);
    const auth = state.toAuth();
    const userId = auth?.userId;
    if (!userId || !auth.sessionId) return failure(401);
    if (auth.actor || auth.sessionClaims?.act) return failure(403);
    if (auth.sessionStatus === 'pending') return failure(403);
    if (request.headers.get('X-Workspace-User') !== userId) return failure(403);

    const user = await clerk.users.getUser(userId);
    const verified = user.emailAddresses.some((email) => email.id === user.primaryEmailAddressId && email.verification?.status === 'verified');
    if (!verified || user.banned || user.locked) return failure(403);

    if (request.method === 'GET') {
      const row = await env.DB.prepare('SELECT revision, payload FROM workspaces WHERE owner_id = ?').bind(userId).first<{ revision: number; payload: string }>();
      if (!row) return json({ revision: 0, workspace: null } satisfies WorkspaceReadResponse);
      try {
        const decoded: unknown = JSON.parse(row.payload);
        const workspace = workspaceSchema.parse(decoded);
        return json({ revision: row.revision, workspace } satisfies WorkspaceReadResponse);
      } catch {
        return failure(500);
      }
    }

    const contentType = request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase();
    if (contentType !== 'application/json') return failure(400);
    const contentLength = Number(request.headers.get('Content-Length'));
    if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) return failure(413);
    const body = await readLimited(request, MAX_BODY_BYTES);
    if (body.oversized) return failure(413);
    if (body.text === undefined) return failure(400);

    let input: ReturnType<typeof saveSchema.parse>;
    try {
      input = saveSchema.parse(JSON.parse(body.text));
    } catch {
      return failure(400);
    }
    const payload = JSON.stringify(input.workspace);
    if (new TextEncoder().encode(payload).byteLength > MAX_WORKSPACE_BYTES) return failure(413);

    const row = input.revision === 0
      ? await env.DB.prepare('INSERT INTO workspaces (owner_id, revision, payload) VALUES (?, 1, ?) ON CONFLICT(owner_id) DO NOTHING RETURNING revision').bind(userId, payload).first<{ revision: number }>()
      : await env.DB.prepare('UPDATE workspaces SET payload = ?, revision = revision + 1, updated_at = CURRENT_TIMESTAMP WHERE owner_id = ? AND revision = ? RETURNING revision').bind(payload, userId, input.revision).first<{ revision: number }>();
    if (!row) return failure(409);
    return json({ revision: row.revision });
  } catch {
    return failure(500);
  }
};
