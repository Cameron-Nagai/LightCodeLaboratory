import { legalEffectiveDate, termsVersion } from '../src/cloud/legalVersion';
import { overview } from '../src/cloud/overview';

const contact = '<a href="mailto:hello@lightcodelabs.studio">hello@lightcodelabs.studio</a>';
const effective = `<p class="date">Effective ${legalEffectiveDate}</p>`;
const operator = 'Cameron Nagai, doing business as LightCode Labs';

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
      <p>This policy covers the LED Engineering Workspace, operated by ${operator}.</p>
      <h2>Guest projects</h2>
      <p>We store guest projects, hardware libraries and preferences in your browser on this site. Signing in does not automatically upload them. You can copy a project and its library into your account. Export anything you want to keep before clearing site data.</p>
      <p>We use browser storage to remember the version of the terms you accepted and when. This record is separate for guests and each signed-in account on this browser. It includes your account identifier if signed in. Clearing site data removes these records and local projects.</p>
      <h2>Product usage counts</h2>
      <p>To understand which features people use, we count actions such as opening the workspace, choosing sign-in, creating a project, adding a strip, viewing or exporting a plan, saving to the cloud and sharing or viewing a diagram. We keep daily totals by action, public/guest/account mode and compact/wide screen size. These counts contain no project contents, names, prices, URLs, share tokens, IP addresses, user IDs or individual event histories. We keep the totals for trend analysis without a fixed expiry.</p>
      <p>We use tab storage to avoid counting the same action repeatedly in one day and remember the date you last opened a workspace in this browser to count returns on a later day. We do not send that date or create an analytics identifier.</p>
      <p>Turn off <strong>Anonymous usage stats</strong> on the welcome screen, in the workspace footer or in the diagram viewer. You can also <a href="/lew?analytics=off">open the workspace with usage stats off</a>. This stops future product counts from this browser and removes the last-open date. We remember the choice until you turn stats back on or clear site data. We also honor Do Not Track and Global Privacy Control for these counts. This setting does not control Cloudflare&rsquo;s separate website traffic, performance or security measurements.</p>
      <h2>Sign-in and Google data</h2>
      <p>Clerk manages sign-in and sessions, and sets the cookies needed to keep you signed in. If you choose Google, we request your Google account identifier, email address and basic profile information to identify you and sign you in. We use your verified account identity to control access to your workspace. We do not request access to Gmail messages or Google Drive files.</p>
      <h2>Feedback</h2>
      <p>When you send feedback, Web3Forms forwards your topic, message, app version and optional reply email to LightCode Labs. No project files are attached. Please leave sensitive information out of your message.</p>
      <h2>Cloud storage and service providers</h2>
      <p>Cloudflare hosts the workspace service. Its database stores account identifiers, projects, notes, hardware libraries, preferences and previous workspace versions for sync and recovery. Avoid including sensitive personal details in project notes.</p>
      <p>Clerk and Cloudflare process technical information such as IP addresses and browser details to provide authentication, security and hosting.</p>
      <p>Projects can include client names, site details, equipment addresses, prices and labor rates. Project backup files include your full hardware library. Review exports before sharing them. Supplier links take you to other sites with their own privacy practices.</p>
      <h2>Sharing wiring diagrams</h2>
      <p>We prepare a PNG preview in your browser. Check every visible label and hardware detail for private information. Sharing the file directly does not create a hosted link. Any app you send it to has its own privacy practices.</p>
      <p>When you choose <strong>Create read-only link</strong>, we store that image separately in Cloudflare with a random link token, internal account and project identifiers, view type and creation time. Anyone with the link can view, save and forward the image without signing in. The link does not open your editable project, library, quote or account.</p>
      <p>Links stay active until revoked or removed with your stored account data. Editing or deleting a project, signing out, or deleting only your sign-in account does not revoke them. Use <strong>Account &gt; Shared diagrams</strong> to revoke a link. This removes the hosted snapshot from the live database. It cannot recall images people have already opened or copied. Backup copies may remain until they expire.</p>
      <h2>Retention and backups</h2>
      <p>We retain projects for both active and inactive accounts until you request deletion. On each save, automatic history keeps the ten most recent overwritten versions plus the first archived version per UTC day in the past seven days. Independent backups are retained for up to 90 days.</p>
      <p>Removing a project from the current workspace does not erase earlier snapshots. History is pruned on subsequent saves, so older versions may remain while an account is inactive. Retention describes our storage practices, not a guarantee that lost work can be recovered.</p>
      <h2>Access, correction and deletion</h2>
      <p>You can download your workspace from Backups. Deleting a sign-in account alone does not remove stored workspace data. To request access, correction or deletion of your account and workspace, email ${contact}. Do not send passwords or verification codes.</p>
      <p>We process deletion requests within 30 days. Copies may remain in independent backups until they expire. Clear site data separately to remove guest copies on your devices.</p>
      <h2>Advertising and sale of data</h2>
      <p>We do not sell your personal information or share it for advertising. The workspace has no advertising trackers.</p>
      <h2>Children</h2>
      <p>The workspace is not directed to children under 13, and we do not knowingly collect their personal information. If you believe a child has sent us personal information, email ${contact} and we will delete it.</p>
      <h2>Changes to this policy</h2>
      <p>We post updates here with a revised effective date. For material changes, we will notify account holders in the workspace or by email and provide advance notice or obtain consent where required by law.</p>`,
  },
  terms: {
    title: 'Terms of service',
    body: `${effective}
      <p class="date">Terms version ${termsVersion}</p>
      <p>These terms apply to the LED Engineering Workspace, operated by ${operator} (&ldquo;we&rdquo; or &ldquo;us&rdquo;). They apply to guest and account use. If you accept for an organization, you confirm you have authority to bind it. If you do not agree, do not use the workspace.</p>
      <h2>Planning estimates</h2>
      <p>LightCode Labs LED Engineering Workspace provides planning estimates, not certified electrical designs or approval to install equipment. Verify component ratings, wiring, protection and calculations against manufacturer documentation and applicable electrical codes. Have a qualified professional review the design before installation.</p>
      <p><strong>Electrical work can cause fire, shock, serious injury, death or property damage. Never rely solely on a calculation, diagram, automated assignment or the absence of a warning to build or energize a system.</strong></p>
      <p>Have a qualified professional independently verify the inputs, wire and fuse sizes, power injection, voltage drop, supply and circuit loads, grounding and actual site conditions. The workspace does not inspect equipment or check every failure mode. Pass these limitations on to anyone using your plans.</p>
      <p>Product specifications, prices and supplier links may be incomplete or out of date. Check them before you order parts or send a quote. You are responsible for the designs, quotes, purchases, permits and installations you base on the workspace.</p>
      <h2>Account and project access</h2>
      <p>Use only accounts and project data you are authorized to use. Protect your sign-in credentials. Do not attempt to access another user&rsquo;s workspace or interfere with the service.</p>
      <h2>Software and permitted use</h2>
      <p>We and our licensors retain our rights in the software, interface, calculation code, templates and documentation. You receive a limited, nonexclusive, nontransferable right to use the workspace under these terms, including for client work. You may distribute your exported plans and quotes for your projects.</p>
      <p>Do not copy, redistribute, sublicense, resell or reverse engineer the software or bypass access or usage limits, except as allowed by applicable law or the licenses covering third-party components.</p>
      <h2>Your projects</h2>
      <p>You retain your rights in the material you create or upload. You must have permission to use and submit client information and other third-party content. You authorize us and our service providers to store, copy and process that material only to operate, secure, back up and support the workspace.</p>
      <h2>Sharing wiring diagrams</h2>
      <p>Only share diagrams you have permission to distribute. Check the preview before creating a link. You authorize us to display the snapshot to anyone with the link, without sign-in, until it is revoked or removed. Do not use diagram links to host unrelated or unlawful material.</p>
      <p>Shared images are planning estimates, not approvals or live plans. Changes to a project do not update or revoke its links. Revoke outdated links in <strong>Account &gt; Shared diagrams</strong> and tell recipients when a plan changes. Recipients may keep copies even after revocation.</p>
      <h2>Feedback</h2>
      <p>If you voluntarily suggest improvements, you give us a nonexclusive, worldwide, perpetual, royalty-free license to use, adapt and incorporate those suggestions without payment or attribution. This does not give us rights to publish your projects or personal information.</p>
      <h2>Keep independent copies</h2>
      <p>Export important work. Browser storage can be cleared and cloud history is limited. See the <a href="/lew/privacy">privacy policy</a> for storage and deletion details.</p>
      <p>We cannot guarantee uninterrupted access, successful saves, recovery of deleted files or compatibility with future versions. Browser limits, network failures and outages at our providers can interrupt sync. Check your save status and keep separate exports.</p>
      <h2>Free and paid features</h2>
      <p>We may introduce subscriptions or change which features are free, including limits on projects, storage, exports and collaboration. Free access today does not guarantee future free access. We will not enroll you in a paid plan or charge you without your authorization. Changes are subject to applicable law and any paid commitments we make to you.</p>
      <h2>Changes to the service</h2>
      <p>We may change, suspend or discontinue any part of the workspace. We may suspend accounts that break these terms or put the service or other users at risk. If we plan to shut the workspace down, we will give account holders reasonable notice where possible so they can export their projects. You can stop using the workspace at any time.</p>
      <h2>No warranty</h2>
      <p><strong>To the fullest extent the law allows, the workspace is provided &ldquo;as is&rdquo; and &ldquo;as available&rdquo;, without warranties of any kind, express or implied. This includes any implied warranty of merchantability, fitness for a particular purpose or non-infringement, and any warranty that calculations, product data or exports are accurate or complete.</strong></p>
      <h2>Limit of liability</h2>
      <p><strong>To the fullest extent permitted by law, we are not liable for any loss or damage arising from your use of the workspace, your inability to use it or your reliance on its calculations, diagrams or exports. This exclusion includes direct and indirect damages, property damage, rework costs, lost profits and lost data, including losses caused by our ordinary negligence.</strong></p>
      <p>This exclusion does not apply to fraud, willful misconduct, gross negligence or any liability that applicable law does not allow us to exclude. You retain all rights and remedies that cannot legally be waived.</p>
      <h2>Third-party claims against us</h2>
      <p>If you use the workspace for business, to the extent permitted by law you agree to reimburse us for damages and reasonable legal costs from third-party claims only to the extent caused by your unlawful use, infringement of others&rsquo; rights or negligent installation work. This does not cover our own fault. We will promptly notify you of a claim and give you a reasonable opportunity to participate in its defense.</p>
      <h2>Governing law</h2>
      <p>California law governs these terms, without regard to its conflict-of-law rules. Disputes must be brought in the state or federal courts in California, unless the law gives you the right to bring them elsewhere.</p>
      <p>If a provision is unenforceable, the remaining provisions continue to apply to the extent permitted by law.</p>
      <h2>Changes to these terms</h2>
      <p>We post revisions here with a new effective date. We will present material changes for acceptance before you continue using the workspace under the revised terms and provide any additional notice required by law.</p>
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
<link rel="icon" type="image/png" sizes="192x192" href="/lew/assets/lightcode-beaker.png">
<link rel="icon" type="image/svg+xml" sizes="any" href="/lew/assets/lightcode-beaker.svg">
<link rel="apple-touch-icon" href="/lew/assets/lightcode-beaker.png">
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
    'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
  } });
}
