# LightCode Labs /lew cutover

## Live configuration (December 23, 2026)

The cutover is complete. The production planner is the `lightcode-lew`
Worker, using `lightcode-lew-production` and the production Clerk instance.
Keep the Clerk secret in the Worker's encrypted secrets. Never copy it to GitHub.

### Automatic releases

Push to `main`, or run **Actions > Deploy LED workspace > Run workflow** on
`main`. The workflow runs the tests, typechecks and builds the app, checks
the live Worker bindings, then publishes the exact uploaded version. It keeps
the existing Worker variables, secrets and routes. It does not run D1 migrations.
Complete the [one-time rollout](#product-counts-and-diagram-links) before pushing a version that uses the new tables.
It checks that the live HTML matches the build and anonymous workspace requests
still return 401. If a post-deploy check fails, inspect the live version in
Cloudflare before retrying; a failed check does not roll back traffic.

Under **Settings > Environments > lew-production**, allow only the `main`
branch. Set environment variables `CLOUDFLARE_ACCOUNT_ID`, `LEW_D1_ID` (the
production database UUID), and `VITE_CLERK_PUBLISHABLE_KEY` (production public
key). Set `VITE_WEB3FORMS_KEY` to the same public form key used by the rental
site. Web3Forms controls the recipient. For local and manual builds, set it
in the ignored `.env.local` file. Never use a private API token in a `VITE_`
variable. Set the environment **secret** `CLOUDFLARE_API_TOKEN` to a dedicated
Cloudflare API token with Workers Scripts Edit for the production account,
restricted to `lightcode-lew` where supported. Do not grant DNS, Pages, D1
management or zone route permissions. If a token expires, replace the secret
and rerun the workflow for the latest `main` commit.

### Manual recovery

To release manually from this checkout, use the production build key from the
local Worker config. Check all bindings and write locks before deploying:

```sh
export VITE_CLERK_PUBLISHABLE_KEY="$(node -p "JSON.parse(require('fs').readFileSync('wrangler.lew.local.jsonc','utf8')).vars.VITE_CLERK_PUBLISHABLE_KEY")"
test "${VITE_CLERK_PUBLISHABLE_KEY#pk_live_}" != "$VITE_CLERK_PUBLISHABLE_KEY" &&
  npm run build:lew &&
  npx wrangler deploy --config wrangler.lew.local.jsonc
```

The old Pages project redirects to `/lew`. Keep all three retirement flags
enabled there: `LEW_REDIRECT`, `WORKSPACE_READ_ONLY`, `DISABLE_ACCOUNT_CREATION`.
The original `lightcode-workspaces` database is a frozen rollback copy, not
the live database. Never point the new Worker at it. A rollback after writes
resume requires the reverse migration procedure, not simply a binding change.

## Product counts and diagram links

### One-time rollout

1. Review the revised privacy policy and terms, confirm the actual effective
   date and give any required notices before release. Changing `termsVersion`
   prompts guests and signed-in users to accept again. The December 23 text is
   archived in Git at `6571368f955dcce2a0849d3453486f17556cfe94`
   (`worker/publicPages.ts` and `src/cloud/legalVersion.ts`).
2. Rehearse on disposable D1 first. Check the production backup, migration
   history and ignored `wrangler.lew.local.jsonc` binding. **Only** `0003_usage.sql`
   and `0004_diagram_links.sql` should be pending on `lightcode-lew-production`.
   If older migrations appear, stop and reconcile the migration ledger; never
   rerun account provisioning or backfill. No new secrets or bindings are needed.

   ```sh
   npx wrangler d1 migrations list DB --remote --config wrangler.lew.local.jsonc
   # Only after approval, before the first push to main:
   npx wrangler d1 migrations apply DB --remote --config wrangler.lew.local.jsonc
   ```

3. Keep `/lew/api/*` out of edge caches and request-body logging. Rate-limit
   `/lew/api/usage`, `/lew/api/shared-diagram` and `/lew/api/diagram-links`
   at the edge; never log authorization or diagram-token headers.
   `WORKSPACE_READ_ONLY=true` stops product counts and link mutations as well as saves.
4. After deploying, check anonymous `/lew/api/workspace` and `/lew/api/diagram-links`
   still return 401. With a disposable account, preview both diagram views, create
   a link and open it signed out on mobile. Check labels, zoom, PNG download and
   the planner link. Revoke under **Account > Shared diagrams**, reload the public
   page and confirm the image request returns 404. A missing migration makes the
   corresponding API unavailable; do not relax authentication to fix it.

### Owner report

Use `npm run usage:report` with an authorized Wrangler login and the local
production config, or run `SELECT * FROM usage_last_7_days ORDER BY total DESC;`
in the production D1 console. This covers today (partial) and six preceding UTC
days. There is no public reporting endpoint. For daily detail:

```sql
SELECT day, event, mode, screen, total FROM usage_daily
WHERE day >= date('now', '-6 days') ORDER BY day DESC, event, mode, screen;
```

- The production `/lew/` build sends only an allowlisted event, mode (`public`,
  `guest`, `account`) and screen group (`compact` under 1024 CSS pixels, otherwise
  `wide`). D1 increments a daily counter, not a stream of identifiable visits.
  See `src/analytics/schema.ts` for the event list.
- Traffic, commercial setting changes, exports and reopens count at most once per
  browser tab, mode and UTC day, not once per person or action. `signin_selected` and `signup_selected` are clicks,
  not completed registrations. `workspace_opened` in account mode requires a
  successful private load. `first_cloud_save` is a confirmed revision 1.
  `second_project_created` counts creating or duplicating with one existing
  project, which may be the example. `returning_browser` uses the last workspace
  open date stored locally. Compare `shared_diagram_viewed` with
  `shared_planner_selected` for interest, not attribution to particular links.
- To exclude testing from the first event, start at
  `https://lightcodelabs.studio/lew?analytics=off` on each browser profile. Use
  **Anonymous usage stats** on a normal URL to toggle it again. Clearing site
  data clears the preference **and guest projects**. Switching counts off instead
  clears the local answers and progress markers but keeps projects. DNT, Global Privacy Control,
  WebDriver and blocked storage also suppress tracking. This does not filter
  separate Cloudflare Web Analytics or HTTP traffic. Counts are best effort:
  opt-outs, multiple tabs, network failures and fabricated events affect totals.

### Anonymous design and installer metrics

- Project Setup asks a skippable role question once per browser outside the
  example. The installer group is **professional installer** or **installation
  business owner**, not everyone who exports a quote. Only that group gets the
  optional per-project question about a new customer installation. Skipping
  does not send a role. Percentages describe respondents, not all visitors.
- The first non-example project open starts the activation clock. A meaningful
  design requires a nonempty addressable or PWM strip and design work: configuring
  a strip or hardware, connecting a cable, adding another strip, or exporting
  after adding a strip. Opening, renaming, importing or copying alone is not
  enough. A design without validation errors may still have warnings. Timing
  buckets measure elapsed time, not time actively editing.
- Each project explicitly marked **New job** counts once when it qualifies.
  A copy can qualify with new work and a new answer. Revisions, multiple exports
  for the same job and reloads never add another job. A customer proposal is
  counted on the first successful proposal export for a qualified job; general
  export counters still include examples. Customized job pricing counts an
  installer once for editing labor, markup, tax, deposit or BOM prices on a
  qualifying job. Commercial events never include values, links or client details.
- `lew:usage:designs` holds browser-local flags keyed by the existing project
  IDs, answers, first-open minute and activity days. These are not part of
  workspace saves, exports or analytics requests. Same-browser guest and
  account use share progress. Different devices, clearing storage and shared
  browsers mean these are **browser estimates**, not people or companies.
- `src/analytics/milestones.ts` defines the finite `_dN` counter names. For
  active designers and installers `N` is the gap since the prior active UTC
  day, capped at 30 (also used for first activity). Count a browser only on
  its first day in a window, when the previous day of activity falls outside.
  Installer activity requires work on a qualifying job. Do not sum daily
  active counts to estimate the number of browsers active in a month.
- For outcomes, the counter day minus `N` is the start day. The denominator
  includes **all** starts on the most recent 30 UTC dates old enough for that
  outcome, even if the browser never returned. First design and first output
  use `design_started`; installer outcomes use `first_customer_design`. Day 0
  counts for distinct same-day jobs, but a return requires another day. Days
  31-60 are a subset of the 60-day sample. The 30-day rate uses a more recent
  sample. No eligible starts displays "Collecting data", not a zero rate.

### Daily traffic email

`worker/trafficReport.ts` is a separate scheduled Worker with no HTTP route,
not part of the planner deployment. It reads only the last 120 completed UTC
days of `usage_daily` (90 days plus 30 eligible start dates). It compares daily
traffic and shows 1-, 7- and 30-day activity versus the preceding periods.
Cloudflare triggers it at
01:00 and 02:00 UTC; only the run at 18:00 America/Los_Angeles sends mail.
Missing days show dashes. See the counter limitations above: this is planner
usage, not site-wide requests or unique visitors.

There is no new D1 migration or tracking service. Review the privacy effective
date and notice before release. Deploy the planner and its allowlist together;
then update the separate reporting Worker. The existing schedule, mail bindings
and DNS do not need to change. No historical projects are mined or backfilled.

1. Copy `wrangler.traffic.example.jsonc` to the ignored
   `wrangler.traffic.local.jsonc`. Use the production D1 ID and put the same
   verified recipient in `REPORT_TO` and `destination_address`. The binding
   restricts delivery to that one address. Check the build without sending:
   `npx wrangler deploy --dry-run --config wrangler.traffic.local.jsonc`.
2. With owner approval, onboard only `reports.lightcodelabs.studio` in
   Cloudflare Email Sending. Verify its DNS status and the recipient under
   Destination Addresses. Do not enable inbound Email Routing on the apex
   or replace the existing Zoho MX records.
3. With approval to start daily mail, run
   `npx wrangler deploy --config wrangler.traffic.local.jsonc` and verify
   the cron in Cloudflare. Check scheduled invocation failures in Workers
   and delivery in Email Sending. To pause, remove the cron trigger from
   `lightcode-traffic-report` in Cloudflare. Redeploying this config re-enables it.

### Snapshot lifecycle

Guests can send or download a local image. Creating a link requires a verified
owner and a project saved to that account. The preview is the actual PNG,
not a project backup. The server accepts up to 1,500,000 bytes per snapshot
and 10 active links per account. Custom labels are visible. The random token
in `/lew/share#<token>` is a bearer capability; keep it out of tickets and logs.
The viewer sends it in `X-Diagram-Token` to fetch only the PNG, without Clerk.

Editing, restoring or deleting a project never changes a published snapshot.
Revoking deletes the live row, not prior copies. Database backups include active
links; protect them like workspace data. Before restoring any backup to service,
reconcile revocations and account deletions to avoid republishing old images.
Rolling back to a Worker without sharing disables access but does not remove rows.

## Original migration checklist

The current `lightcodelaboratory` Pages project owns the old URL. Keep it for
rollback and guest recovery. The new Worker serves only the planner at
`https://lightcodelabs.studio/lew` and `/lew/`, its `/lew/assets/` files and
`/lew/api/workspace`. The existing GitHub Pages rental site stays at `/`.
Cloudflare Pages itself does not deploy the Worker; GitHub Actions does.

Before the app cutover, `wrangler.public.jsonc` deploys a public-only version
of `lightcode-lew` without D1 or Clerk bindings. It serves the overview at
`/lew` and `/lew/about`. After cutover use only the full Worker configuration:
the overview remains at `/lew/about` alongside `/lew/privacy` and `/lew/terms`.
Never redeploy the public-only config over the live workspace.

Honor the published policy: process deletion requests within 30 days, keep
active and inactive projects until deletion is requested, and track independent
exports for removal within 90 days, including copies outside this checkout.
Before publishing revisions, review existing commitments, archive the previous
text and confirm the release dates (`legalEffectiveDate` for terms and
`privacyEffectiveDate` for privacy in `src/cloud/legalVersion.ts`). Send any
required advance notices separately. Change `termsVersion` for revised terms
and release the Worker and app together so the agreement screen links to the
matching text. Browser storage is not a server-side record.

Terms `2026-12-24.1` and the corresponding agreement screen are archived at
`a30fc1cae76d20d066a430aa4238a60410a43852` (`worker/publicPages.ts`,
`src/cloud/legalVersion.ts` and `src/components/common/TermsGate.tsx`).
Update `termsChanges` with each new version; returning users see it as **What changed**.

## Before changing DNS

1. Keep Porkbun as registrar. Export the complete Porkbun DNS zone before
   changing nameservers. Add the domain to Cloudflare in the account with D1.
   Reconcile all records against the export, including GitHub Pages apex A/AAAA,
   `www` CNAME, verification records, Zoho MX, SPF, DKIM, DMARC, CAA and any
   other services. Do not rely on Cloudflare's automatic scan. Mail records
   must stay DNS-only. Check DNSSEC/DS before changing delegation.
2. With approval, switch to the assigned Cloudflare nameservers at Porkbun.
   Verify the existing website, `www`, HTTPS and mail before enabling the
   proxy. Ensure a valid origin certificate and Cloudflare edge certificate,
   use Full (strict), then proxy the apex so the Worker route can run.
   Do not point the entire apex at the planner. Retain the old DNS zone.
3. Treat the rental site and planner as a single security boundary: scripts
   served at `/` share the origin, browser storage and potentially session
   access with `/lew`. Review third-party scripts and any root service worker.
   Do not cache `/lew/api/*`; rate-limit the new workspace endpoint.

## Verify identity and storage

The live Pages build used a Clerk **development** instance at inspection.
Inventory Clerk users separately: accounts without a first cloud save may
exist only in Clerk. Verify the actual Pages production `DB` binding, then
repeat this read-only check before and after cutover:

```sql
SELECT (SELECT count(*) FROM accounts) AS accounts,
       count(*) AS workspaces,
       sum(json_array_length(w.payload,'$.projects')) AS projects,
       (SELECT count(*) FROM workspace_history) AS snapshots,
       count(*) - count(a.account_id) AS orphans
FROM workspaces w LEFT JOIN accounts a ON a.storage_key=w.owner_id;
SELECT issuer,count(*) AS mappings FROM accounts GROUP BY issuer;
```

Stop for orphans, unbound accounts or unexpected issuers. Counts alone do
not prove ownership. Confirm each owner's project list and history privately.

- **Same Clerk instance, issuer and subjects:** an origin change alone needs
  no SQL changes. Reuse the same D1 binding. Do not rerun migrations or copy
  workspaces. This can separate domain testing from the production Clerk
  switch; a development instance is not a production identity solution.
- **Production Clerk or any changed issuer:** follow
  [ACCOUNT_MIGRATION.md](ACCOUNT_MIGRATION.md), sections 2-3 and 5-9 for an
  already bound database. Include all Clerk users in the provider transition,
  but only verified D1 account mappings in the SQL manifest. Never match by
  email alone. Rehearse on an isolated restored copy and bind the new Worker
  to the validated migrated copy, not the original. Do not enable account
  creation to work around a missing mapping.

Configure Clerk's allowed origin as `https://lightcodelabs.studio`, app home
and sign-in/sign-out returns under `/lew/`, and use the exact OAuth callback
provided by Clerk in Google. Users will need to sign in again.

## Deploy and verify

1. Deploy the updated Pages code **without** `LEW_REDIRECT`. Confirm the old
   site still works. Ask users to finish syncing and export full workspace
   backups. Guest projects and unsynced changes do not move with DNS.
2. Copy `wrangler.lew.example.jsonc` to ignored `wrangler.lew.local.jsonc`.
   Set the verified database name/ID and matching Clerk publishable key.
   Keep both write locks `true`. Configure `CLERK_SECRET_KEY` as a Worker
   secret via Cloudflare, never a Vite variable or a checked-in file.
   Set `VITE_CLERK_PUBLISHABLE_KEY` in the build environment as well; the
   Worker runtime variable alone does not enable the frontend.
3. Build and check the package. A missing build key creates a guest-only app.

   ```sh
   : "${VITE_CLERK_PUBLISHABLE_KEY:?Set the matching Clerk public build key}"
   npm run build:lew
   npx wrangler deploy --dry-run --config wrangler.lew.local.jsonc
   ```

4. Before the final move freeze writes and provisioning on Pages and any
   other deployments; verify the freeze. Record a new D1 Time Travel bookmark
   and make a fresh encrypted, independently stored export per the runbook.
   Do not rely on old migration exports. Complete any required issuer migration.
5. After approval deploy with `npx wrangler deploy --config wrangler.lew.local.jsonc`.
   Check `/` and `www`, `/lew` and `/lew/`, assets, sign-in, sign-out, sign-in
   again, all project names, libraries, revisions and backup previews. Test
   both email and Google if enabled. Verify foreign origins are rejected.
   If a returning user sees an empty workspace, stop and check issuer, subject
   and DB binding. Never save an empty replacement.
6. After validation set `LEW_REDIRECT=true` on **production Pages only** and
   redeploy Pages. Verify the old home returns an uncached 302 to `/lew`
   without forwarding login parameters. Its old API must return 410, not
   redirect authenticated requests. Restrict old deployment aliases too.
   `https://lightcodelaboratory.pages.dev/?recover=local` opens the old
   browser's guest storage for JSON export; import at the new URL.
7. Set Worker `WORKSPACE_READ_ONLY` to `false`, redeploy, verify a controlled
   save and reload, then reopen provisioning only after all mappings check
   out. Use `build:lew` and deploy the Worker for subsequent releases.

## Rollback

Before reopening writes, disable the Worker route, unset `LEW_REDIRECT` and
redeploy the old Pages configuration with the original Clerk and DB bindings.
Verify ownership before removing the old locks. After new writes, freeze and
back up first. If the issuer changed, use section 8 of the account runbook;
never overwrite new revisions with an old export. A planner rollback does
not require changing working DNS or mail records.
