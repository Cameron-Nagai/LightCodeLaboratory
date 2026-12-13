#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const MAX_SQL_BYTES = 95_000;

function fail(message) {
  throw new Error(`Invalid account migration manifest: ${message}`);
}

function httpsOrigin(value, field) {
  if (typeof value !== 'string') fail(`${field} must be an HTTPS origin`);
  let url;
  try {
    url = new URL(value);
  } catch {
    fail(`${field} must be an HTTPS origin`);
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || value !== url.origin) {
    fail(`${field} must be a canonical HTTPS origin with no path, credentials, query, fragment, or trailing slash`);
  }
  return value;
}

function sqlQuote(value) {
  return `'${value.replaceAll("'", "''")}'`;
}

export function planAccountMigrationSql(manifest) {
  if (typeof manifest !== 'object' || manifest === null || Array.isArray(manifest)) fail('manifest must be an object');
  const keys = Object.keys(manifest).sort();
  if (keys.join(',') !== 'fromIssuer,links,toIssuer') fail('manifest may contain only fromIssuer, toIssuer, and links');
  const fromIssuer = httpsOrigin(manifest.fromIssuer, 'fromIssuer');
  const toIssuer = httpsOrigin(manifest.toIssuer, 'toIssuer');
  if (fromIssuer === toIssuer) fail('fromIssuer and toIssuer must differ');
  if (!Array.isArray(manifest.links) || manifest.links.length === 0) fail('links must be a non-empty array');

  const accountIds = new Set();
  const oldSubjects = new Set();
  const newSubjects = new Set();
  const links = manifest.links.map((link, index) => {
    if (typeof link !== 'object' || link === null || Array.isArray(link)) fail(`links[${index}] must be an object`);
    const linkKeys = Object.keys(link).sort();
    if (linkKeys.join(',') !== 'accountId,fromSubject,revision,toSubject') fail(`links[${index}] has missing or unknown fields`);
    if (typeof link.accountId !== 'string' || !/^[0-9a-f]{32}$/.test(link.accountId)) fail(`links[${index}].accountId must be 32 lowercase hexadecimal characters`);
    if (typeof link.fromSubject !== 'string' || !/^user_[A-Za-z0-9]+$/.test(link.fromSubject)) fail(`links[${index}].fromSubject is malformed`);
    if (typeof link.toSubject !== 'string' || !/^user_[A-Za-z0-9]+$/.test(link.toSubject)) fail(`links[${index}].toSubject is malformed`);
    if (!Number.isSafeInteger(link.revision) || link.revision < 1) fail(`links[${index}].revision must be a positive safe integer`);
    if (accountIds.has(link.accountId)) fail('duplicate accountId');
    if (oldSubjects.has(link.fromSubject)) fail('duplicate fromSubject');
    if (newSubjects.has(link.toSubject)) fail('duplicate toSubject');
    accountIds.add(link.accountId);
    oldSubjects.add(link.fromSubject);
    newSubjects.add(link.toSubject);
    return link;
  });

  const values = links.map((link) => `(${sqlQuote(link.accountId)},${sqlQuote(link.fromSubject)},${sqlQuote(link.toSubject)},${link.revision})`).join(',');
  const sql = `WITH links(id,old_sub,new_sub,rev) AS (VALUES ${values}), ready(ok) AS MATERIALIZED (SELECT (SELECT count(*) FROM accounts)=(SELECT count(*) FROM links) AND (SELECT count(*) FROM workspaces)=(SELECT count(*) FROM links) AND (SELECT count(*) FROM links l JOIN accounts a ON a.account_id=l.id AND a.subject=l.old_sub AND a.issuer=${sqlQuote(fromIssuer)} JOIN workspaces w ON w.owner_id=a.storage_key AND w.revision=l.rev)=(SELECT count(*) FROM links)) UPDATE accounts SET issuer=${sqlQuote(toIssuer)},subject=(SELECT new_sub FROM links WHERE id=accounts.account_id) WHERE (SELECT ok FROM ready) AND issuer=${sqlQuote(fromIssuer)} RETURNING account_id;`;
  if (new TextEncoder().encode(sql).byteLength > MAX_SQL_BYTES) fail('generated SQL exceeds 95k UTF-8 bytes');
  return sql;
}

function usage() {
  console.error('Usage: node scripts/plan-account-migration.mjs <manifest.json>');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const path = process.argv[2];
    if (!path || process.argv.length !== 3) {
      usage();
      process.exit(2);
    }
    const manifest = JSON.parse(readFileSync(path, 'utf8'));
    process.stdout.write(`${planAccountMigrationSql(manifest)}\n`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
