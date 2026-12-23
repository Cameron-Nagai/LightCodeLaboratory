import type { PagesFunction, Response as CfResponse } from '@cloudflare/workers-types';

export const onRequest: PagesFunction<{ LEW_REDIRECT?: string }> = ({ request, env, next }) => {
  const url = new URL(request.url);
  if (env.LEW_REDIRECT !== 'true' || url.hostname !== 'lightcodelaboratory.pages.dev'
    || url.searchParams.get('recover') === 'local' || !['GET', 'HEAD'].includes(request.method)) return next();
  // Don't forward old sign-in parameters or cache a permanent move during cutover.
  return new Response(null, {
    status: 302,
    headers: { Location: 'https://lightcodelabs.studio/lew', 'Cache-Control': 'no-store' },
  }) as unknown as CfResponse;
};
