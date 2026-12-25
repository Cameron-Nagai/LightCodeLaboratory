import { verifiedWorkspaceUser, workspaceAccount, type WorkspaceEnv } from '../functions/api/workspace';
import { diagramToken, diagramView, maxImageBytes, maxLinks } from '../src/sharing/schema';
import { contentType, fromApp, readBody } from './http';

const headers = {
  'Cache-Control': 'private, no-store',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, noarchive, noimageindex',
};
const empty = (status: number) => new Response(null, { status, headers });

// Accept only a bounded, single-frame PNG. Never serve uploaded markup, SVG, or project data.
function isPng(bytes: Uint8Array) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 57 || data.getUint32(0) !== 0x89504e47 || data.getUint32(4) !== 0x0d0a1a0a
    || data.getUint32(8) !== 13 || data.getUint32(12) !== 0x49484452) return false;
  const width = data.getUint32(16), height = data.getUint32(20);
  if (!width || !height || width > 8192 || height > 8192 || width * height > 16_777_216) return false;
  if (![1, 2, 4, 8, 16].includes(bytes[24]) || ![0, 2, 3, 4, 6].includes(bytes[25])
    || bytes[26] !== 0 || bytes[27] !== 0 || bytes[28] > 1) return false;
  let pixels = false;
  for (let offset = 33; offset + 12 <= bytes.length;) {
    const size = data.getUint32(offset);
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    offset += 12 + size;
    if (type === 'IEND') return pixels && !size && offset === bytes.length;
    if (type === 'IDAT') pixels ||= size > 0;
    else if (!['PLTE', 'tRNS', 'sRGB', 'gAMA', 'cHRM', 'pHYs', 'iCCP', 'sBIT'].includes(type)) return false;
  }
  return false;
}

export async function readDiagram(request: Request, env: WorkspaceEnv): Promise<Response> {
  if (request.method !== 'GET') return empty(405);
  if (!fromApp(request, env.APP_ORIGIN)) return empty(403);
  const token = diagramToken.safeParse(request.headers.get('X-Diagram-Token'));
  if (!token.success || new URL(request.url).search) return empty(404);
  try {
    const row = await env.DB.prepare('SELECT image FROM diagram_links WHERE id = ?')
      .bind(token.data).first<{ image: number[] }>();
    if (!row) return empty(404);
    return new Response(new Uint8Array(row.image), { headers: {
      ...headers,
      'Content-Type': 'image/png',
      'Content-Disposition': 'inline; filename="wiring-diagram.png"',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    } });
  } catch {
    return empty(503);
  }
}

export async function manageLinks(request: Request, env: WorkspaceEnv): Promise<Response> {
  if (!['GET', 'POST', 'DELETE'].includes(request.method)) return empty(405);
  if (new URL(request.url).search) return empty(400);
  try {
    const identity = await verifiedWorkspaceUser(request, env);
    if (typeof identity === 'number') return empty(identity);
    const owner = await workspaceAccount(env, identity);
    if (typeof owner === 'number') return empty(owner);

    if (request.method === 'GET') {
      if (!owner) return Response.json([], { headers });
      const links = await env.DB.prepare(`SELECT id, project_id AS projectId, view, created_at AS createdAt
        FROM diagram_links WHERE account_id = ? ORDER BY created_at DESC`).bind(owner.account_id).all();
      return Response.json(links.results, { headers });
    }
    if (request.method === 'DELETE') {
      const token = diagramToken.safeParse(request.headers.get('X-Diagram-Token'));
      if (!owner || !token.success) return empty(404);
      const result = await env.DB.prepare('DELETE FROM diagram_links WHERE id = ? AND account_id = ?')
        .bind(token.data, owner.account_id).run();
      return empty(result.meta.changes ? 204 : 404);
    }

    if (!owner) return empty(409);
    if (contentType(request) !== 'image/png') return empty(415);
    const view = diagramView.safeParse(request.headers.get('X-Diagram-View'));
    let projectId: string;
    try {
      projectId = decodeURIComponent(request.headers.get('X-Diagram-Project') ?? '');
    } catch {
      return empty(400);
    }
    if (!view.success || !projectId || projectId.length > 256) return empty(400);
    const image = await readBody(request, maxImageBytes);
    if (typeof image === 'number') return empty(image);
    if (!isPng(image)) return empty(400);
    const saved = await env.DB.prepare(`SELECT 1 FROM workspaces w, json_each(w.payload, '$.projects') p
      WHERE w.owner_id = ? AND json_extract(p.value, '$.id') = ? LIMIT 1`).bind(owner.storage_key, projectId).first();
    if (!saved) return empty(409);

    // Keep the quota check and insert atomic even if two tabs publish simultaneously.
    const link = await env.DB.prepare(`INSERT INTO diagram_links (id, account_id, project_id, view, image)
      SELECT ?, ?, ?, ?, ? WHERE (SELECT count(*) FROM diagram_links WHERE account_id = ?) < ?
      RETURNING id, project_id AS projectId, view, created_at AS createdAt`)
      .bind(crypto.randomUUID(), owner.account_id, projectId, view.data, image, owner.account_id, maxLinks).first();
    return link ? Response.json(link, { status: 201, headers }) : empty(429);
  } catch {
    return empty(503);
  }
}
