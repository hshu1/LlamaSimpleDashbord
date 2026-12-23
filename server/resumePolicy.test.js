import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import { HfDownloader } from './hfDownloader.js';

test('全部继续保留临时 Token 和显式匿名选择', async t => {
  const localDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dashboard-tokens-'));
  t.after(() => fs.rmSync(localDir, { recursive: true, force: true }));
  const queue = new HfDownloader();
  queue.restoreQueue(localDir);
  const used = [];
  queue.spawnWorker = (_, endpoint, token) => used.push(token);
  for (const token of ['temporary', '', undefined]) {
    const job = await queue.startDownload({ repoId: 'org/model', filename: token + 'test.gguf',
      localDir, endpoint: 'https://a.example', token, tokenFor: () => 'previous' });
    await queue.pauseDownload(job.id);
  }
  used.length = 0;
  await queue.resumeAll(() => 'saved');
  assert.deepEqual(used, ['temporary', '', 'saved']);
  const rows = JSON.parse(fs.readFileSync(path.join(localDir, 'download-queue.json'), 'utf8'));
  assert(rows.every(row => !('token' in row)));
  const restored = new HfDownloader();
  restored.restoreQueue(localDir);
  restored.spawnWorker = queue.spawnWorker;
  used.length = 0;
  await restored.resumeAll(() => 'saved');
  assert.deepEqual(used, ['saved', '', 'saved']);
});

test('仅传任务 ID 的续传请求使用原镜像，显式切换镜像不携带旧凭据', async t => {
  // Isolate the test server's SQLite database and queue from the working installation.
  const root = fs.mkdtempSync(path.resolve('temp_test_resume_'));
  let close;
  t.after(async () => {
    await close?.();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  for (const name of ['server', 'src/utils', 'package.json']) {
    fs.cpSync(name, path.join(root, name), { recursive: true,
      filter: file => path.basename(file) !== 'config' && !file.endsWith('.test.js') });
  }
  Object.assign(process.env, { PORT: '0', LLAMA_OPEN_BROWSER: '0', LLAMA_DESKTOP: '0' });
  const load = file => import(pathToFileURL(path.join(root, 'server', file)));
  const { server, shutdown } = await load('index.js');
  if (!server.listening) await once(server, 'listening');
  const { getDb } = await load('db.js');
  close = async () => { await shutdown(); getDb().close(); };
  const { hfDownloader: queue } = await load('hfDownloader.js');
  const used = [];
  queue.spawnWorker = (_, endpoint, token) => used.push([endpoint, token]);
  const endpoint = 'https://original.example';
  const job = await queue.startDownload({ repoId: 'org/model', filename: 'test.gguf',
    localDir: root, endpoint, token: 'temporary' });
  for (const options of [{}, { endpoint: 'https://other.example' }]) {
    await queue.pauseDownload(job.id);
    const result = await fetch('http://127.0.0.1:' + server.address().port + '/api/download/resume', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jobId: job.id, ...options })
    });
    assert.equal(result.status, 200);
    assert.deepEqual(used.at(-1), options.endpoint ? [options.endpoint, ''] : [endpoint, 'temporary']);
  }
});
