import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const IMPL_URL = new URL('./lib/host.js', import.meta.url);

async function loadImpl() {
  let href = IMPL_URL.href;
  try {
    const bytes = await readFile(IMPL_URL);
    const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
    href = `${IMPL_URL.href}?v=${hash}`;
  } catch {
    // Surface the real import error rather than silently reusing a stale module.
  }
  return await import(href);
}

export const inject = ['workspaceRegistry', 'storageDomain', 'webServer'];

export async function apply(ctx) {
  const mod = await loadImpl();
  await mod.apply(ctx);
}
