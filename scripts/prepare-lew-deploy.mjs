import { readFile, writeFile } from 'node:fs/promises';

const { CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN, LEW_D1_ID, VITE_CLERK_PUBLISHABLE_KEY } = process.env;
if (!CLOUDFLARE_API_TOKEN) throw new Error('Set CLOUDFLARE_API_TOKEN in the lew-production GitHub environment.');
if (!/^[a-f0-9]{32}$/.test(CLOUDFLARE_ACCOUNT_ID ?? '') || !/^[a-f0-9-]{36}$/.test(LEW_D1_ID ?? '')) {
  throw new Error('Missing or invalid Cloudflare account or production D1 ID.');
}

const config = JSON.parse(await readFile('wrangler.lew.example.jsonc', 'utf8'));
if (config.name !== 'lightcode-lew' || config.d1_databases[0].database_name !== 'lightcode-lew-production') {
  throw new Error('Unexpected Worker or database target.');
}
const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${CLOUDFLARE_ACCOUNT_ID}/workers/scripts/${config.name}/settings`, {
  headers: { Authorization: `Bearer ${CLOUDFLARE_API_TOKEN}` },
  redirect: 'error',
});
if (!response.ok) throw new Error(`Cannot check live Worker settings (HTTP ${response.status}).`);
const { result } = await response.json();
const bindings = new Map(result.bindings.map(binding => [binding.name, binding]));
if (bindings.get('DB')?.type !== 'd1' || bindings.get('DB').id !== LEW_D1_ID ||
    bindings.get('CLERK_SECRET_KEY')?.type !== 'secret_text' ||
    bindings.get('APP_ORIGIN')?.text !== 'https://lightcodelabs.studio' ||
    !VITE_CLERK_PUBLISHABLE_KEY?.startsWith('pk_live_') ||
    bindings.get('VITE_CLERK_PUBLISHABLE_KEY')?.text !== VITE_CLERK_PUBLISHABLE_KEY) {
  throw new Error('Live production bindings do not match the expected database, origin or Clerk configuration.');
}

// Keep the live flags, secrets and triggers. The example contains migration-only write locks.
delete config.vars;
delete config.routes;
config.d1_databases[0].database_id = LEW_D1_ID;
await writeFile('wrangler.lew.ci.jsonc', JSON.stringify(config, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
