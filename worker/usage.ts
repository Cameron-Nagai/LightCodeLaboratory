import type { WorkspaceEnv } from '../functions/api/workspace';
import { usageSchema } from '../src/analytics/schema';
import { contentType, fromApp, readBody } from './http';

export async function recordUsage(request: Request, env: WorkspaceEnv): Promise<Response> {
  const respond = (status: number) => new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
  if (request.method !== 'POST') return respond(405);
  if (!fromApp(request, env.APP_ORIGIN)) return respond(403);
  if (request.headers.get('DNT') === '1' || request.headers.get('Sec-GPC') === '1') return respond(204);
  if (env.WORKSPACE_READ_ONLY === 'true' || !env.DB) return respond(503);
  if (new URL(request.url).search || contentType(request) !== 'application/json') return respond(400);
  const body = await readBody(request, 256);
  if (typeof body === 'number') return respond(body);
  let payload: unknown;
  try {
    payload = JSON.parse(new TextDecoder().decode(body));
  } catch {
    return respond(400);
  }
  const parsed = usageSchema.safeParse(payload);
  if (!parsed.success) return respond(400);
  const { event, mode, screen } = parsed.data;
  try {
    await env.DB.prepare(`INSERT INTO usage_daily (day, event, mode, screen, total)
      VALUES (date('now'), ?, ?, ?, 1)
      ON CONFLICT (day, event, mode, screen) DO UPDATE SET total = total + 1`)
      .bind(event, mode, screen).run();
    return respond(204);
  } catch {
    return respond(503);
  }
}
