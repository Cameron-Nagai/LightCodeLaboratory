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
Before publishing revisions, review existing commitments and required notices,
archive the previous text, and update `legalEffectiveDate` in `src/cloud/legalVersion.ts`.
Change `termsVersion` for revised terms to prompt for acceptance again. Browser
storage is not a server-side record. Send any required advance notices separately.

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
