# Account migration, backup, and rollback runbook

This runbook is operator-only. There is no online administrator route and no automatic matching by email address. It cannot make migration foolproof; it is intended to make writes stop safely, make validation explicit, and preserve a rollback path.

## 1. Permanent account model and retention

`migrations/0002_accounts_history.sql` is mandatory before the new workspace API is enabled.

- `workspaces.owner_id` remains the immutable physical storage key. For newly provisioned accounts it is a random UUID and is never used as an external identity.
- `accounts.account_id` is the permanent internal account id. It is random 32-character lowercase hexadecimal and is never derived from an email address.
- `accounts.issuer` + `accounts.subject` bind that internal account to exactly one trusted Clerk issuer and subject. Rebinding is allowed only through the controlled offline procedure below.
- Legacy rows are initially backfilled as `issuer='legacy:unbound'` and the API fails closed until they are deliberately bound to the exact trusted issuer.
- `require_account` rejects any later direct workspace insert that does not already have an account mapping. This includes late writes from old application code after 0002; it is not a substitute for freezing old deployments.
- `workspace_history` is written atomically by the `archive_workspace` trigger only when a compare-and-save update succeeds.
- Automatic application history is bounded: the 10 most recent archived revisions are retained, plus the first archived revision for each UTC day inside the trailing seven days. Pruning happens on writes.
- Cloudflare D1 Time Travel is a separate platform backup. On the current free tier it is limited; review the current D1 documentation before relying on it. For the design target here, treat seven days as the expected free-tier window, not a guarantee.
- Before cutover, create an independent encrypted offsite export of the frozen database. D1 Time Travel and application history are not substitutes for that export.

## 2. Freeze writes

1. Announce a maintenance window internally.
2. Enable `WORKSPACE_READ_ONLY=true` on the old and new Pages deployments if already configured.
3. Disable or take down the old deployed API so old code cannot write after the freeze. A variable alone is insufficient if an old deployment ignores it.
4. Confirm no client has an unsaved-conflict workflow in progress. Users should export JSON backups locally before the freeze.
5. Do not provision new accounts during migration. Set `DISABLE_ACCOUNT_CREATION=true` while switching.

## 3. Independent backup before any change

Before running `0002` or changing bindings:

1. Create a D1 Time Travel bookmark/point-in-time reference according to the current Cloudflare dashboard/CLI procedure.
2. Export the frozen database through a secured operator-only path.
3. Encrypt the export before storing it offsite. Keep it in an ignored local operator directory such as `.account-migration/` until encrypted and moved.
4. Record row counts and checksums sufficiently to compare the restored copy later. Do not put user payloads in tickets or chat.

## 4. Apply 0002 to the original development database

Apply migrations only during the freeze:

```bash
npx wrangler d1 migrations apply DB \
  --remote \
  --config wrangler.local.jsonc
```

The migration backfills existing rows as unbound legacy accounts. Verify this state:

```sql
SELECT a.account_id,a.issuer,a.subject,w.revision,length(CAST(w.payload AS BLOB)) AS bytes
FROM accounts a LEFT JOIN workspaces w ON w.owner_id=a.storage_key
ORDER BY a.account_id;
```

After 0002 is active, late direct inserts by old application code are rejected by `require_account`. The freeze is still mandatory because rejection alone does not coordinate deployments or prevent confusing client failures. Before binding or exporting for cutover, verify that no orphan exists:

```sql
SELECT COUNT(*) AS orphans
FROM workspaces w
LEFT JOIN accounts a ON a.storage_key=w.owner_id
WHERE a.account_id IS NULL;
```

The result must be exactly zero. If it is not zero, stop and reconcile how the row bypassed the trigger; do not hide it with a blank fallback. In the exceptional repair case where an operator intentionally accepts an orphan created before trigger installation, the only permitted backfill shape is:

```sql
INSERT INTO accounts(storage_key,issuer,subject)
SELECT w.owner_id,'legacy:unbound',w.owner_id
FROM workspaces w
LEFT JOIN accounts a ON a.storage_key=w.owner_id
WHERE a.account_id IS NULL;
```

Do not bind by email. Bind legacy rows only to the exact trusted existing Clerk issuer after independently verifying that it is the issuer already present in legitimate development session tokens, for example:

```sql
UPDATE accounts
SET issuer='https://source.clerk.accounts.dev'
WHERE issuer='legacy:unbound';
```

Use the canonical HTTPS origin exactly as Clerk issues it, with no trailing slash, path, query, credentials, or fragment. If multiple development issuers existed, stop and resolve ownership manually; do not merge them automatically.

After binding, verify representative access and row counts, keep writes frozen, and create a **new post-0002, post-binding frozen export**. Preserve existing `account_id` values, storage keys, mappings, workspaces, history, constraints, and triggers intact. Never regenerate account ids or re-run 0002 as a way to reconstruct ownership.

## 5. Rehearse on an isolated copy

Never rehearse or cut over directly on the only production copy.

Distinguish the two operations:

- **First 0002 rollout:** the pre-0002 frozen export is only a rollback backup. Apply 0002 and bind legacy rows on the frozen original database, verify them, then create the post-0002/post-binding export described above.
- **Future Clerk issuer switch:** repeat sections 2 and 3 immediately before cutover. Skip section 4 if already bound. Use a **fresh export of the current frozen database**, not the initial rollout backup or an earlier rehearsal copy. Rebuild the manifest against this export. Compare the copy against the frozen source, not just the manifest. If writes resumed at any point, stop and repeat the freeze, export, and verification.

Restore the export intact to a dedicated isolated D1 copy, including history, mappings, constraints, and triggers. A correct export already includes trigger definitions. If an operator manually reconstructs a clean copy rather than using a faithful D1 restore, table rows for `accounts` and `workspaces` MUST be loaded before creating `require_account` or `archive_workspace`; otherwise legitimate restored rows can be rejected or archived incorrectly. Never use that manual ordering loophole to bypass the freeze on a live database.

Before rehearsing, verify:

```sql
SELECT COUNT(*) AS orphans
FROM workspaces w
LEFT JOIN accounts a ON a.storage_key=w.owner_id
WHERE a.account_id IS NULL;
```

The result must be exactly zero.

Then:

1. Run the migration planner offline and inspect its SQL before executing it on the copy.
2. Compare before/after:
   - exact account count;
   - exact workspace count;
   - each `account_id`;
   - each storage key;
   - each current revision;
   - payload byte length and payload equality/hash;
   - history row count and sampled payload equality/hash.
3. Exercise the actual API against the isolated copy with test sessions/tokens for both issuers. Use fixture workspaces with distinct user-specific project names and verify:
   - before cutover, each source subject can read only its own named projects and history;
   - after cutover, each destination subject reads the same named projects and history;
   - the old issuer/subject can no longer read the migrated workspace;
   - after a rehearsed rollback, the original issuer/subject access and distinct project names/history are restored and destination access is removed.
4. Expected migration result count is exactly the number of manifest links. Zero rows means STOP: the atomic guard found a mismatch and no rows should have been updated.
5. Any extra account, missing link, or workspace also makes the guard fail. Do not force the migration.

## 6. Build the migration manifest

Create a manifest only in ignored `.account-migration/`, using values independently verified through trusted provider import or proof of control of both accounts. Never infer ownership merely because two accounts share an email address.

Shape:

```json
{
  "fromIssuer": "https://source.clerk.accounts.dev",
  "toIssuer": "https://production.clerk.example.com",
  "links": [
    {
      "accountId": "0123456789abcdef0123456789abcdef",
      "fromSubject": "user_src1",
      "toSubject": "user_dst1",
      "revision": 7
    }
  ]
}
```

Rules enforced by `scripts/plan-account-migration.mjs`:

- two different canonical HTTPS origins;
- account ids are 32 lowercase hexadecimal characters;
- subjects match Clerk `user_...` form;
- revisions are positive safe integers;
- links are non-empty and unique;
- source subjects are unique and destination subjects are unique; the same subject string may deliberately exist under different issuers;
- generated SQL is capped at 95k UTF-8 bytes.

Generate SQL without touching any database:

```bash
node scripts/plan-account-migration.mjs .account-migration/manifest.json \
  > .account-migration/cutover.sql
```

Inspect `cutover.sql`. It contains no credentials, but it does contain account identifiers; keep it in the ignored directory. The generated statement has this atomic shape, with trusted canonical manifest values substituted exactly:

```sql
WITH links(id,old_sub,new_sub,rev) AS (VALUES ...), ready(ok) AS MATERIALIZED (SELECT (SELECT count(*) FROM accounts)=(SELECT count(*) FROM links) AND (SELECT count(*) FROM workspaces)=(SELECT count(*) FROM links) AND (SELECT count(*) FROM links l JOIN accounts a ON a.account_id=l.id AND a.subject=l.old_sub AND a.issuer='FROM' JOIN workspaces w ON w.owner_id=a.storage_key AND w.revision=l.rev)=(SELECT count(*) FROM links)) UPDATE accounts SET issuer='TO',subject=(SELECT new_sub FROM links WHERE id=accounts.account_id) WHERE (SELECT ok FROM ready) AND issuer='FROM' RETURNING account_id;
```

Do not weaken the exact-count guards or execute a hand-edited variant. If the statement does not match the manifest and database state exactly, zero rows are returned and the correct response is STOP.

## 7. Production cutover on the isolated restored copy

1. Confirm writes are still frozen everywhere.
2. Confirm the destination issuer is the exact production Clerk issuer for the active canonical domain.
3. Refuse the cutover if the destination already has workspace data unless that data is part of an explicitly rehearsed merge plan. The supplied atomic statement is not a merge tool.
4. Apply `cutover.sql` only to the dedicated restored copy through the operator-approved D1 execution path.
5. Verify the returned count exactly equals the manifest count. Zero means STOP.
6. Re-run comparisons for row counts, revisions, payload bytes/equality, and history retention.
7. Point only the new production deployment/database binding at the migrated copy after validation.
8. Keep old deployments disabled. Do not allow development identity tokens to access production data: after migration, rows are bound only to the production issuer/subject pairs in the manifest.
9. Reopen writes gradually by first disabling `WORKSPACE_READ_ONLY` on the validated production deployment, then disabling `DISABLE_ACCOUNT_CREATION` only when new account provisioning is intentionally allowed.
10. Monitor for orphans using the zero-count query above. The database trigger rejects late orphan inserts, and the API fails closed with 503 if any legacy-unbound account remains rather than silently falling back to a blank workspace.

## 8. Rollback

### Before reopening writes

Restore the frozen pre-migration copy and point the deployment back to it. This is the clean rollback because no post-cutover user changes exist.

### After reopening writes

Do not overwrite post-cutover changes with the frozen copy. Instead:

1. freeze writes again;
2. export the current migrated copy;
3. create a fresh reverse manifest using the current revisions and exact current account ids/subjects;
4. reverse source and destination issuers;
5. rehearse on another isolated copy;
6. apply and validate exactly as for forward migration.

Rollback does not automatically recreate accounts that never completed a first save. The current API provisions the account and first workspace in one D1 batch, so an interrupted first save should not create an empty account; legacy copies, failed manual repairs, or pre-batch deployments may still contain one. Treat an empty account as an operational edge case: either complete the first save through the normal revision-0 API path or remove that empty account row manually after proving it has no workspace/history. Do not delete rows with payload or history.

## 9. Operator safety checklist

- [ ] Old API writes disabled, not merely discouraged.
- [ ] `WORKSPACE_READ_ONLY=true` where supported.
- [ ] `DISABLE_ACCOUNT_CREATION=true` during switching.
- [ ] Frozen independent encrypted export exists offsite.
- [ ] D1 Time Travel point identified.
- [ ] Migration rehearsed on isolated copy.
- [ ] No email-only matching.
- [ ] Exact counts/revisions/payloads compared.
- [ ] Returned migration count equals expected count; zero means STOP.
- [ ] Production issuer and active canonical domain verified.
- [ ] Old deployments remain disabled after cutover.
- [ ] Rollback copy remains available until the retention decision is documented.
