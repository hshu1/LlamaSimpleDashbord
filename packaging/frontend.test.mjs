import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function fixture(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir().includes('#') ? process.cwd() : os.tmpdir(), 'dashboard-build-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  for (const dir of ['src', 'node_modules']) fs.mkdirSync(path.join(cwd, dir));
  fs.writeFileSync(path.join(cwd, 'index.html'), '<script type="module" src="/src/main.js"></script>');
  fs.writeFileSync(path.join(cwd, 'src/main.js'), 'console.log(import.meta.env.PROD ? "prod-build" : "dev-build")');
  const script = fileURLToPath(new URL('./frontend.mjs', import.meta.url));
  const run = (NODE_ENV, extra = {}) => {
    const env = { ...process.env, NODE_ENV, ...extra };
    delete env.VITE_USER_NODE_ENV;
    return execFileSync(process.execPath, [script, '--if-needed'], { cwd, encoding: 'utf8', env });
  };
  const assets = path.join(cwd, 'dist/assets');
  const js = () => fs.readFileSync(path.join(assets, fs.readdirSync(assets).find(f => f.endsWith('.js'))), 'utf8');
  return { cwd, run, js };
}

test('切换 NODE_ENV 会重建，重复使用相同环境会跳过', t => {
  const { run, js } = fixture(t);
  run('development');
  assert.match(js(), /dev-build/);
  run('production');
  assert.match(js(), /prod-build/);
  assert.match(run('production'), /跳过构建/);
});

test('Vite 读取 .env.production 后写入的环境变量不影响下次缓存命中', t => {
  const { cwd, run } = fixture(t);
  const file = path.join(cwd, '.env.production');
  fs.writeFileSync(file, 'NODE_ENV=development\n');
  assert.match(run('production'), /构建完成/);
  assert.match(run('production'), /跳过构建/);
  fs.appendFileSync(file, 'VITE_LABEL=one\n');
  assert.match(run('production'), /构建完成/);
  assert.match(run('production'), /跳过构建/);
  assert.match(run('production', { VITE_LABEL: 'two' }), /构建完成/);
  assert.match(run('production', { VITE_LABEL: 'two' }), /跳过构建/);
});
