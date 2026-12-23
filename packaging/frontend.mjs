import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

function fingerprint(env) {
  const hash = createHash('sha256');
  hash.update(JSON.stringify(['NODE_ENV', env.NODE_ENV ?? 'production']));
  function include(name) {
    hash.update(JSON.stringify([name, createHash('sha256').update(readFileSync(name)).digest('hex')]));
  }
  function tree(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a,b) => a.name.localeCompare(b.name))) {
      const file = join(dir, entry.name);
      if (entry.isDirectory()) tree(file);
      else include(file);
    }
  }
  tree('src');
  if (existsSync('public')) tree('public');
  for (const name of ['package.json', 'package-lock.json', 'vite.config.js', 'index.html',
    '.env', '.env.local', '.env.production', '.env.production.local']) {
    if (existsSync(name)) include(name);
  }
  for (const key of Object.keys(env).filter(k => k.startsWith('VITE_')).sort()) {
    hash.update(JSON.stringify([key, env[key]]));
  }
  tree('dist');
  return hash.digest('hex');
}

export async function prepareFrontend(ifNeeded, onBuild = () => {}) {
  // Vite may set VITE_USER_NODE_ENV while loading .env.production.
  // Compare and save with the same caller-provided environment.
  const env = { ...process.env };
  const stamp = 'node_modules/.dashboard-build';
  if (ifNeeded && existsSync('dist/index.html') && existsSync(stamp) &&
      readFileSync(stamp, 'utf8') === fingerprint(env)) return false;
  onBuild();
  const { build } = await import('vite');
  await build({ logLevel: 'warn' });
  writeFileSync(stamp, fingerprint(env));
  return true;
}

function sameFile(a, b) {
  const normalize = file => {
    const target = existsSync(file) ? realpathSync(file) : resolve(file);
    return process.platform === 'win32' ? target.toLowerCase() : target;
  };
  return normalize(a) === normalize(b);
}

if (process.argv[1] && sameFile(fileURLToPath(import.meta.url), process.argv[1])) {
  const built = await prepareFrontend(process.argv.includes('--if-needed'));
  console.log(built ? '前端构建完成。' : '前端资源已是最新，跳过构建。');
}
