# Private accounts and Cloudflare deployment

Production now uses the `lightcodelabs.studio/lew` Worker, not Pages. Use the
[Worker runbook](docs/LEW_CUTOVER.md) for deployment and the
[product counts and diagram links checklist](docs/LEW_CUTOVER.md#product-counts-and-diagram-links)
for the new migrations. The Pages instructions below describe the original deployment.

LightCode Laboratory can run without an account: guest projects remain in browser `localStorage` on the current device. Optional sign-in adds one private cloud workspace per Clerk user. The Worker can publish a separate PNG snapshot by explicit request. A viewer never receives project JSON or access to the account.

## 1. Clerk authentication setup

1. Create a Clerk application at <https://dashboard.clerk.com/>.
2. In **User & authentication** settings, require a primary email address and use Clerk's managed **email verification code** flow for sign-up and sign-in. Do not build or store passwords in this application.
3. Enable Google as a social provider. For production, choose custom OAuth credentials and enter the Google client ID and secret **only in the Clerk dashboard**, never in this repository.
4. In the Google Cloud console, use the authorized redirect URI exactly as shown by the Clerk dashboard for the Clerk application/domain.
5. Configure the production Clerk domain/DNS custom domain and the application home/allowed URLs. Complete Clerk production-instance checks and turn test/development mode off before real use.
6. Review [Clerk pricing](https://clerk.com/pricing), especially current free-tier retained-user, session, and feature limits. Also review [Cloudflare developer platform pricing](https://www.cloudflare.com/plans/developer-platform/), [Pages limits](https://developers.cloudflare.com/pages/platform/limits/), and [D1 limits](https://developers.cloudflare.com/d1/platform/limits/).
7. Users must have a verified primary email address. The Pages Function independently checks this server-side before every workspace read or write and also rejects banned, locked, impersonated, or pending sessions.

## 2. Production Cloudflare Pages setup

Use Cloudflare Pages **Git integration**, not a static direct upload, so the frontend build and `functions/` directory are deployed together.

1. Create a Cloudflare Pages project connected to the repository.
2. Set the production build command to:

   ```bash
   npm run build
   ```

3. Set the build output directory to:

   ```text
   dist
   ```

4. Create a production D1 database, for example `lightcode-workspaces`.
5. In the Pages project dashboard, add the production D1 binding. The binding name must be exactly:

   ```text
   DB
   ```

   The database display name does not have to be `DB`; bind `DB` to the actual production database.
6. Configure separate preview and production databases, Clerk instances/keys, and `APP_ORIGIN` values. Do not test against real user data.
7. Keep production bindings, environment variables, build settings, and custom domains in the Cloudflare Pages dashboard. The checked-in `wrangler.example.jsonc` is only a template for local/disposable CLI use, not the production deployment configuration.
8. Enable the `nodejs_compat` compatibility flag for the Pages project and keep the compatibility date current.

## 3. Production environment variables

Configure these in the Cloudflare Pages dashboard for the matching production or preview environment. Never commit real values.

| Name | Where needed | Public? | Required shape |
|---|---|---:|---|
| `VITE_CLERK_PUBLISHABLE_KEY` | Vite build time and Pages Functions runtime | Yes | Clerk publishable key for the matching environment |
| `CLERK_SECRET_KEY` | Pages Functions runtime only | **No — secret** | Clerk secret key for the matching environment |
| `APP_ORIGIN` | Pages Functions runtime | Yes | Exact canonical origin, including scheme and port when present, with no trailing slash or path |
| `WORKSPACE_READ_ONLY` | Pages Functions runtime, optional | Yes | Exact string `true` blocks writes before database access |
| `DISABLE_ACCOUNT_CREATION` | Pages Functions runtime, optional | Yes | Exact string `true` blocks provisioning of new account mappings |

Production example:

```text
APP_ORIGIN=https://planner.example.com
```

A preview deployment must use its exact canonical preview origin rather than the production origin. If the origin is wrong or differs only by port, workspace requests fail closed.

## 4. Local/disposable Wrangler configuration

`wrangler.example.jsonc` is checked in without secrets. Copy it to an ignored local file before use:

```bash
cp wrangler.example.jsonc wrangler.local.jsonc
```

Edit `wrangler.local.jsonc`:

- for purely local disposable use, `database_id` may be the zero UUID `00000000-0000-0000-0000-000000000000`;
- before running any remote migration, replace it with the real D1 database id from the Cloudflare dashboard.

Both `wrangler.local.jsonc` and `wrangler.jsonc` are ignored so machine-specific database ids are not committed. Do not put secrets in either file.

### Apply migrations to a disposable local D1 database

Run from the repository root:

```bash
mkdir -p .wrangler/local-d1
npx wrangler d1 migrations apply DB \
  --local \
  --config wrangler.local.jsonc \
  --persist-to .wrangler/local-d1
```

This does not contact live D1. It applies the checked-in migrations to local SQLite state under the ignored `.wrangler/` directory.

### Apply migrations to the remote production database

Only after reviewing the SQL and confirming that `wrangler.local.jsonc` contains the production database id, run:

```bash
npx wrangler d1 migrations apply DB \
  --remote \
  --config wrangler.local.jsonc
```

Do not use `-y` for the first remote run; read the prompt carefully. This command contacts the live remote database. Use a preview database and preview config first.

## 5. Local full-stack testing with disposable data

The public Clerk key is needed in two separate places locally:

1. `.env.local`, because Vite inlines `VITE_CLERK_PUBLISHABLE_KEY` into the frontend at build time;
2. `.dev.vars`, because Pages Functions read runtime environment variables and do not use the Vite build-time file.

Use a development/test Clerk instance and disposable users only:

```bash
cat > .env.local <<'EOF'
VITE_CLERK_PUBLISHABLE_KEY=replace_with_development_publishable_key
EOF

cat > .dev.vars <<'EOF'
VITE_CLERK_PUBLISHABLE_KEY=replace_with_development_publishable_key
CLERK_SECRET_KEY=replace_with_development_secret_key
APP_ORIGIN=http://localhost:8788
EOF
```

`APP_ORIGIN` must exactly match the local origin, including the port. For the commands below that is `http://localhost:8788`, with no trailing slash.

Build and serve Pages locally:

```bash
npm run build
cp wrangler.local.jsonc wrangler.jsonc
npx wrangler pages dev dist --port 8788 --persist-to .wrangler/local-d1
```

Wrangler Pages currently rejects custom `--config` paths for `pages dev`; the temporary ignored `wrangler.jsonc` copy lets local Pages development use the same database/compatibility settings. It is local-only and is not a production deployment config. Alternatively, pass the same local options directly:

```bash
npx wrangler pages dev dist \
  --port 8788 \
  --d1 DB \
  --compatibility-flags nodejs_compat \
  --persist-to .wrangler/local-d1
```

Open `http://localhost:8788`. Do not use production user data locally.

## 6. Cloudflare access and rate limiting

1. Restrict the application to the canonical custom domain represented by `APP_ORIGIN`.
2. Add a Cloudflare rate-limiting rule for `/api/workspace`. Start conservatively for a single-user workspace sync API, observe normal autosave traffic, and block or challenge obvious abuse.
3. Do not add permissive CORS rules. The API intentionally returns no CORS headers and accepts only same-origin requests with an exact `Origin` header for writes.
4. Keep Cloudflare access logs and analytics configured according to your privacy requirements.

## 7. Data scope, ownership, retention, and deletion

The workspace stores only application-entered planning data: project definitions, custom component libraries, theme, units, and active project id. It does not intentionally store authentication tokens, passwords, provider session identifiers in the payload, email addresses in the payload, or public/shared project data. The workspace payload is limited to 1.5 MB, so very large or numerous projects may not fit.

After `migrations/0002_accounts_history.sql` is applied, ownership uses three separate concepts:

- `accounts.account_id`: permanent random internal account id;
- `accounts.issuer` + `accounts.subject`: the exact trusted Clerk issuer and subject currently bound to that account;
- `workspaces.owner_id`: immutable physical storage key. It is a legacy Clerk id only for pre-migration rows; newly provisioned accounts use random UUIDs.

No public identity linking and no automatic email-based account joins are supported. Changing issuer ownership requires the controlled offline runbook in [docs/ACCOUNT_MIGRATION.md](docs/ACCOUNT_MIGRATION.md). Applying 0002 initially backfills pre-existing rows as `legacy:unbound`; the API intentionally fails closed until an operator binds those rows to the exact trusted existing issuer using the runbook. This binding step is mandatory, not optional.

`workspace_history` stores automatic bounded snapshots created only by successful revision-checked saves. Retention is the 10 most recent overwritten revisions plus the first archived revision per UTC day inside the trailing seven days. This is application history, not a complete backup system. Cloudflare D1 Time Travel is separate platform protection, and operators should make an independent encrypted export before risky maintenance such as issuer migration. None of these mechanisms is foolproof.

Deleting a Clerk user does not automatically delete D1 data or disable existing diagram links. When processing a verified deletion request, include the matching account mapping, workspace, workspace history and hosted diagrams. `diagram_links` references `accounts.account_id` with `ON DELETE CASCADE`; verify the matching links are gone. `usage_daily` has no user or account identifiers. Workspace exports and restores do not include or modify either table. Keep independent backups only for the published retention period.

## 8. Workspace backups and version recovery

Signed-in users can open **Backups** in the header to:

- download the full current workspace, including unsynced local edits;
- validate and restore a versioned workspace backup file;
- list automatic cloud history snapshots;
- preview a snapshot and either restore the entire workspace or explicitly recover one selected project with its full library backup.

Restores use normal revision-checked sync and never use the snapshot revision as authority. They require confirmation because they can replace projects, shared libraries, and preferences. Project-only recovery uses the existing import confirmation flow. These tools do not manipulate the guest workspace and do not send destructive remote requests.

## 9. Guest fallback and migration

If `VITE_CLERK_PUBLISHABLE_KEY` is absent at build time, the app remains fully local/guest-only and makes no account network requests. If sign-in is enabled, signed-out users still use the local guest workspace.

Signing in never uploads guest projects automatically. A signed-in user must explicitly choose **Copy local**, select one local project, and confirm the copy. That action imports the project and its full library backup into the private account workspace; the local guest copy is left unchanged.

## 10. Conflict behavior

Workspace saves are revision-checked. If another browser or session saves first, automatic saving stops with a conflict warning. The user should export a JSON backup before reloading or choosing how to reconcile changes. The application does not overwrite the newer remote copy automatically.
