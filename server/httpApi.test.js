import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { pathToFileURL } from 'node:url';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

test('dashboard HTTP with isolated SQLite, models and download queue', async t => {
  const root = fs.mkdtempSync(path.resolve('temp_test_api_'));
  const app = path.join(root, 'app');
  const modelsPath = path.join(root, 'models');
  fs.mkdirSync(modelsPath);
  let shutdown;
  let db;
  t.after(async () => {
    await shutdown?.();
    if (db?.isOpen) db.close();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  for (const name of ['server', 'src/utils', 'package.json']) {
    fs.cpSync(name, path.join(app, name), { recursive: true,
      filter: file => path.basename(file) !== 'config' && !file.endsWith('.test.js') });
  }
  Object.assign(process.env, { PORT: '0', LLAMA_OPEN_BROWSER: '0', LLAMA_DESKTOP: '0' });
  delete process.env.LLAMA_SERVER_EXECUTABLE;
  const load = name => import(pathToFileURL(path.join(app, 'server', name)));
  const entry = await load('index.js');
  shutdown = entry.shutdown;
  if (!entry.server.listening) await once(entry.server, 'listening');
  db = (await load('db.js')).getDb();
  const origin = 'http://127.0.0.1:' + entry.server.address().port;
  const secret = 'private-test-value';
  async function api(route, body, expected = 200, method = body === undefined ? 'GET' : 'POST', headers = {}) {
    const res = await fetch(origin + '/api/' + route, { method, headers: { 'Content-Type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body) });
    const text = await res.text();
    assert.equal(text.includes(secret), false, 'response contains credential');
    assert.equal(res.status, expected, route + ' ' + text.slice(0, 160));
    assert.match(res.headers.get('content-type'), /application\/json/);
    return JSON.parse(text);
  }
  await t.test('JSON errors, unknown API and origin checks', async () => {
    await api('config', '{"hfToken":"' + secret, 400);
    await api('config', { theme: 'x'.repeat(110000) }, 413);
    await api('config', [], 400);
    await api('missing', undefined, 404);
    await api('config', undefined, 403, 'GET', { Origin: 'https://example.org' });
  });
  await t.test('partial settings merge, credential redaction and atomic failure', async () => {
    const saved = await api('config', { modelsPath, hfMirror: 'https://example.org', hfToken: secret,
      routerConfig: { modelsMax: 2, modelsAutoload: false }, launchParams: { ctxSize: 4096 } });
    assert.equal(saved.config.hasHfToken, true);
    await api('config', { routerConfig: { sleepIdleSeconds: 90 } });
    await api('config', { hfToken: '', routerConfig: { modelsMax: 7 }, presets: [{ name: 123 }] }, 400);
    const { config } = await api('config');
    assert.equal(config.hasHfToken, true);
    assert.equal(config.routerConfig.modelsMax, 2);
    assert.equal(config.routerConfig.modelsAutoload, false);
    assert.equal(config.routerConfig.sleepIdleSeconds, 90);
    assert.equal(config.launchParams.ctxSize, 4096);
    assert.equal(config.modelsPath, modelsPath);
  });
  await t.test('preset create, edit and delete preserve other presets', async () => {
    await api('presets', { name: '   ' }, 400);
    const { preset } = await api('presets', { name: '测试预设', params: { ctxSize: 1024 } });
    await api('presets', { ...preset, name: '改名' });
    const { presets } = await api('presets');
    assert.equal(presets.find(p => p.id === preset.id).name, '改名');
    await api('presets/' + preset.id, undefined, 200, 'DELETE');
    assert.ok(!(await api('presets')).presets.some(p => p.id === preset.id));
  });
  await t.test('invalid launch requests leave settings and the process unchanged', async () => {
    const before = (await api('config')).config;
    await api('server/start', { executablePath: 'invalid' }, 400);
    await api('server/models/load', { models: [null] }, 400);
    await api('server/models/load', { models: ['bad.txt'] }, 400);
    await api('server/models/unload', { modelFilenames: [null] }, 400);
    await api('server/models/load', { modelFilename: 'model.gguf', params: { ctxSize: -1 } }, 400);
    await api('server/models/load', {}, 400);
    await api('server/models/unload', { all: true });
    assert.equal((await api('server/status')).status.status, 'STOPPED');
    assert.deepEqual((await api('server/models')).models, []);
    await api('server/stop', {});
    await api('test-chat', { messages: [] }, 503);
    assert.deepEqual((await api('config')).config, before);
  });
  await t.test('environment request validation, model and queue listing', async () => {
    await api('environment/check', { tag: 'invalid' }, 400);
    assert.equal((await api('environment')).state, 'idle');
    assert.deepEqual((await api('models')).models, []);
    await api('models/meta', { filename: 'no.gguf', apiAlias: 'alias' }, 404);
    assert.deepEqual((await api('download/jobs')).jobs, []);
    await api('download/start', {}, 400);
  });
  await t.test('local bookmark creation, edit and deletion without remote size lookup', async () => {
    const filename = 'fixture.gguf';
    const file = path.join(modelsPath, filename);
    fs.writeFileSync(file, 'size-only fixture');
    try {
      const bookmark = { repoId: 'local/fixture', filename, name: '收藏测试' };
      const created = await api('bookmarks', bookmark);
      const row = created.bookmarks.find(b => b.filename === filename);
      assert.ok(row?.id);
      const edited = await api('bookmarks', { ...bookmark, id: row.id, name: '更新' });
      assert.equal(edited.bookmarks.find(b => b.id === row.id).name, '更新');
      const deleted = await api('bookmarks/' + row.id, undefined, 200, 'DELETE');
      assert.ok(!deleted.bookmarks.some(b => b.id === row.id));
    } finally {
      fs.unlinkSync(file);
    }
  });
  if (process.env.LLAMA_HTTP_TEST_EXE) {
    await t.test('real engine environment API reports version and CLI feature set', async () => {
      const executablePath = process.env.LLAMA_HTTP_TEST_EXE;
      await api('environment/check', { executablePath }, 202);
      for (let i = 0; i < 180; i++) {
        await delay(500);
        const result = await api('environment');
        if (result.state === 'running') continue;
        assert.equal(result.state, 'ready', result.message);
        assert.ok(result.version);
        assert.match(result.buildTag, /^b\d+$/);
        assert.equal(result.compatibility.router, 'supported');
        t.diagnostic(result.version);
        return;
      }
      assert.fail('引擎检测超时');
    });
    if (process.env.LLAMA_HTTP_TEST_MODEL) {
      await t.test('HTTP router start, load, metadata, unload and stop on loopback', async () => {
        const executablePath = process.env.LLAMA_HTTP_TEST_EXE;
        const source = process.env.LLAMA_HTTP_TEST_MODEL;
        const filename = path.basename(source);
        assert.match(filename, /\.gguf$/i);
        fs.copyFileSync(source, path.join(modelsPath, filename), fs.constants.COPYFILE_EXCL);
        const socket = net.createServer();
        socket.listen(0, '127.0.0.1');
        await once(socket, 'listening');
        const port = socket.address().port;
        await new Promise(resolve => socket.close(resolve));
        const opts = { executablePath, host: '127.0.0.1', port };
        const launchParams = { nGpuLayers: 0, ctxSize: 512, batchSize: 512, parallel: 1, threads: 2 };
        await api('config', { serverMode: 'router', routerConfig: { sleepIdleSeconds: -1 } });
        await api('models/meta', { filename, apiAlias: 'api-check', launchParams });
        await api('server/start', { ...opts, routerOnly: true, mode: 'router' });
        await api('server/models/load', { ...opts, models: [{ filename, params: launchParams }] });
        const deadline = Date.now() + 90000;
        for (;;) {
          const { models, status } = await api('server/models');
          const model = models.find(m => m.id === 'api-check');
          if (model?.status === 'loaded') break;
          assert.ok(Date.now() < deadline && model?.status !== 'failed' && status.status !== 'ERROR',
            status.errorMsg || '模型加载失败或超时');
          await delay(300);
        }
        const unloaded = await api('server/models/unload', { modelFilename: filename });
        assert.deepEqual(unloaded.unloaded, ['api-check']);
        assert.equal(unloaded.status.loadedCount, 0);
        await api('server/stop', {});
        assert.equal((await api('server/status')).status.status, 'STOPPED');
        const { models } = await api('models');
        assert.equal(models[0].apiAlias, 'api-check');
        assert.equal(models[0].launchParams.ctxSize, 512);
      });
    }
  }
  await t.test('explicit credential removal and reset', async () => {
    assert.equal((await api('config', { hfToken: '' })).config.hasHfToken, false);
    assert.equal((await api('config/reset', {})).config.hasHfToken, false);
  });
});
