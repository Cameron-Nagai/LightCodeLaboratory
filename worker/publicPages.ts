import { overview } from '../src/cloud/overview';

const contact = '<a href="mailto:hello@lightcodelabs.studio">hello@lightcodelabs.studio</a>';
const effective = '<p class="date">Effective December 23, 2026</p>';

const pages = {
  about: {
    title: overview.title,
    body: `<p class="intro">${overview.intro}</p>
      <a class="launch" href="WORKSPACE_URL">Open workspace <span aria-hidden="true">&rarr;</span></a>
      ${overview.sections.map(({ title, text }) => `<h2>${title}</h2><p>${text}</p>`).join('')}`,
  },
  privacy: {
    title: 'Privacy policy',
    body: `${effective}
      <p>This policy covers the LED Engineering Workspace operated by LightCode Labs.</p>
      <h2>Guest projects</h2>
      <p>We store guest projects, hardware libraries and preferences in your browser on this site. Signing in does not automatically upload them. You can copy a project and its library into your account. Export anything you want to keep before clearing site data.</p>
      <h2>Sign-in and Google data</h2>
      <p>Clerk manages sign-in and sessions. If you choose Google, we request your Google account identifier, email address and basic profile information to identify you and sign you in. We use your verified account identity to control access to your workspace. We do not request access to Gmail messages or Google Drive files.</p>
      <h2>Feedback</h2>
      <p>When you send feedback, Web3Forms forwards your topic, message, app version and optional reply email to LightCode Labs. No project files are attached. Please leave sensitive information out of your message.</p>
      <h2>Cloud storage and service providers</h2>
      <p>Cloudflare hosts the workspace service. Its database stores account identifiers, projects, notes, hardware libraries, preferences and previous workspace versions for sync and recovery. Avoid including sensitive personal details in project notes.</p>
      <p>Clerk and Cloudflare process technical information such as IP addresses and browser details to provide authentication, security and hosting.</p>
      <h2>Retention and backups</h2>
      <p>We retain projects for both active and inactive accounts until you request deletion. On each save, automatic history keeps the ten most recent overwritten versions plus the first archived version per UTC day in the past seven days. Independent backups are retained for up to 90 days.</p>
      <h2>Access, correction and deletion</h2>
      <p>You can download your workspace from Backups. Deleting a sign-in account alone does not remove stored workspace data. To request access, correction or deletion of your account and workspace, email ${contact}. Do not send passwords or verification codes.</p>
      <p>We process deletion requests within 30 days. Copies may remain in independent backups until they expire. Clear site data separately to remove guest copies on your devices.</p>`,
  },
  terms: {
    title: 'Terms of service',
    body: `${effective}
      <h2>Planning estimates</h2>
      <p>LightCode Labs LED Engineering Workspace provides planning estimates, not certified electrical designs or approval to install equipment. Verify component ratings, wiring, protection and calculations against manufacturer documentation and applicable electrical codes. Have a qualified professional review the design before installation.</p>
      <h2>Account and project access</h2>
      <p>Use only accounts and project data you are authorized to use. Protect your sign-in credentials. Do not attempt to access another user&rsquo;s workspace or interfere with the service.</p>
      <h2>Keep independent copies</h2>
      <p>Export important work. Browser storage can be cleared and cloud history is limited. See the <a href="/lew/privacy">privacy policy</a> for storage and deletion details.</p>
      <p>For support or account questions, contact ${contact}.</p>`,
  },
};

export function publicPage(request: Request, externalPlanner?: string): Response | undefined {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/$/, '');
  if (/^\/LEW(?:\/|$)/.test(path) && ['GET', 'HEAD'].includes(request.method)) {
    url.pathname = url.pathname.replace(/^\/LEW/, '/lew');
    return Response.redirect(url, 308);
  }
  const key = path === '/lew/privacy' ? 'privacy' : path === '/lew/terms' ? 'terms'
    : path === '/lew/about' || (path === '/lew' && externalPlanner) ? 'about' : undefined;
  if (!key) return;
  if (!['GET', 'HEAD'].includes(request.method)) {
    return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
  }
  const { title, body } = pages[key];
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} | LightCode Labs</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:linear-gradient(150deg,#10283b,transparent 34rem),#09111c;color:#c9d7e3;font:1.06rem/1.65 "Avenir Next","Segoe UI",sans-serif}
.wrap{max-width:48rem;padding:0 clamp(20px,5vw,48px);margin:auto}
header,footer{display:flex;gap:16px;align-items:center;justify-content:space-between;flex-wrap:wrap;padding:26px 0;border-bottom:1px solid #334357}
a{color:#82dafa;text-underline-offset:4px;overflow-wrap:anywhere}
.brand,.launch{display:inline-flex;align-items:center;gap:12px;font-weight:700;color:white;text-decoration:none}
.brand:before{content:"";width:24px;height:24px;background:radial-gradient(circle,#74ebff 2px,transparent 3px) 0 0/8px 8px}
nav{display:flex;gap:20px;font-size:.94rem}
main{padding:clamp(40px,8vw,80px) 0}
small,.date{font: .8rem/1.6 "SFMono-Regular",Consolas,monospace;letter-spacing:.08em;color:#85cadf}
h1,h2{color:#f6fbff;letter-spacing:-.035em;line-height:1.1}
h1{font-size:clamp(2.25rem,7vw,4.35rem);margin:.35em 0}
h2{margin:2em 0 .5em;font-size:1.4rem}
p{margin:.5em 0 1em}.intro{font-size:1.3rem}
.launch{background:#78deff;color:#051728;border-radius:8px;padding:12px 20px;margin:10px 0}
.launch:hover{background:#aff1ff}footer{border-top:1px solid #334357;border-bottom:none;font-size:.92rem}
</style></head>
<body><div class="wrap"><header><a class="brand" href="/lew/about">LightCode Labs</a>
<nav><a href="/lew/privacy">Privacy policy</a><a href="/lew/terms">Terms of service</a></nav></header>
<main><small>${key === 'about' ? 'LIGHTCODE LABS / LEW' : 'LED ENGINEERING WORKSPACE'}</small>
<h1>${title}</h1>${body.replace('WORKSPACE_URL', externalPlanner ?? '/lew')}</main>
<footer><a href="/lew/about">Workspace overview</a>${contact}</footer></div></body></html>`;
  return new Response(request.method === 'HEAD' ? null : html, { headers: {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'public, max-age=60',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
  } });
}
