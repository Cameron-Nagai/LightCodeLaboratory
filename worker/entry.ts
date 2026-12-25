import type { ExportedHandler, Fetcher, Response as CfResponse } from '@cloudflare/workers-types';
import { handleWorkspace, type WorkspaceEnv } from '../functions/api/workspace';
import { manageLinks, readDiagram } from './diagramLinks';
import { publicPage } from './publicPages';
import { recordUsage } from './usage';

type Env = WorkspaceEnv & { ASSETS: Fetcher };

export default {
  async fetch(request, env) {
    const incoming = request as unknown as Request;
    const page = publicPage(incoming);
    if (page) return page as unknown as CfResponse;
    const url = new URL(request.url);
    if (url.pathname === '/lew/api/workspace') return handleWorkspace(request, env);
    if (url.pathname === '/lew/api/usage') return await recordUsage(incoming, env) as unknown as CfResponse;
    if (url.pathname === '/lew/api/diagram-links') return await manageLinks(incoming, env) as unknown as CfResponse;
    if (url.pathname === '/lew/api/shared-diagram') return await readDiagram(incoming, env) as unknown as CfResponse;
    if (url.pathname === '/lew/share' || url.pathname === '/lew/share/') {
      if (!['GET', 'HEAD'].includes(request.method)) {
        return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } }) as unknown as CfResponse;
      }
      url.pathname = '/index.html';
      const html = await env.ASSETS.fetch(url.toString(), request) as unknown as Response;
      const response = new Response(html.body, html);
      response.headers.set('X-Robots-Tag', 'noindex, noarchive, noimageindex');
      response.headers.set('Referrer-Policy', 'no-referrer');
      response.headers.set('Content-Security-Policy', "default-src 'self'; img-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'");
      return response as unknown as CfResponse;
    }
    if (url.pathname === '/lew' || url.pathname === '/lew/') {
      url.pathname = '/index.html';
    } else if (url.pathname.startsWith('/lew/assets/')) {
      url.pathname = url.pathname.slice('/lew'.length);
    } else if (url.pathname.startsWith('/lew/')) {
      return new Response(null, { status: 404 }) as unknown as CfResponse;
    } else {
      // The wildcard route also matches names such as /LEWorkshop. Leave them at the origin.
      return fetch(request as unknown as Request) as unknown as Promise<CfResponse>;
    }
    return env.ASSETS.fetch(url.toString(), request);
  },
} satisfies ExportedHandler<Env>;
