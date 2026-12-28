import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { LlamaManager } from '../server/llamaManager.js';
import { memory, portNumber } from './gpuHelpers.mjs';

test('32K CUDA prefill and alternating chat / embedding with one resident slot', async t => {
  const { LLAMA_TEST_EXE: executablePath, LLAMA_TEST_MODEL: chat, LLAMA_TEST_EMBED: embed } = process.env;
  assert.ok([executablePath, chat, embed].every(p => p && fs.existsSync(p)), '请指定推理引擎、生成模型和向量模型');
  process.env.LLAMA_ARG_LOG_VERBOSITY = '4';
  process.env.LLAMA_LOG_VERBOSITY = '4';
  const models = [chat, embed].map((fullPath, i) => ({
    filename: path.basename(fullPath), fullPath, apiAlias: i ? 'vector' : 'chat',
    launchParams: { ctxSize: i ? 512 : 32768, batchSize: i ? 512 : 256 }
  }));
  const manager = new LlamaManager();
  const port = await portNumber();
  const routerConfig = { modelsMax: 1, modelsAutoload: false };
  const params = { nGpuLayers: 99, threads: 4, parallel: 1, flashAttn: true };
  const base = memory();
  assert.ok(base.free > Math.max(...models.map(m => fs.statSync(m.fullPath).size / 1048576)) + 1536, '显存余量不足');
  console.log('baseline', base);
  let longTest = true;
  let peak = base.used;
  let minFree = base.free;
  function sample() {
    const { used, free } = memory();
    peak = Math.max(peak, used);
    minFree = Math.min(minFree, free);
    assert.ok(free >= 512, '低于 512 MiB 安全余量');
    return used;
  }
  async function request(route, body) {
    let timer;
    const monitor = new Promise((_, reject) => {
      timer = setInterval(() => {
        try { sample(); } catch (err) { reject(err); }
      }, 1500);
    });
    try {
      return await Promise.race([manager.httpJsonRequest('POST', route, body, 300000), monitor]);
    } finally {
      clearInterval(timer);
    }
  }
  async function checkRelease() {
    let stable = 0;
    for (let i = 0; i < 30; i++) {
      await delay(500);
      const used = sample();
      stable = used <= base.used + 128 ? stable + 1 : 0;
      if (stable === 3) return used;
    }
    assert.fail('显存未回落到基线附近');
  }
  t.after(async () => { if (manager.process) await manager.stopServer(); });
  manager.on('log', e => { if (/offloaded|KV buffer size|加载模型 .*失败/.test(e.content)) console.log(e.content); });
  try {
    await manager.startServer({ mode: 'router', models, params, port, routerConfig, executablePath });
    await manager.waitUntilRunning(30000);
    const pid = manager.pid;
    for (const i of [0, 1, 0, 1, 0]) {
      const { apiAlias: model, filename } = models[i];
      const start = Date.now();
      const result = await manager.loadModels({ items: [{ filename }], allModels: models, port,
        routerConfig, globalParams: params, executablePath });
      assert.equal(result.action, 'loaded_in_place');
      for (;;) {
        const states = await manager.syncRouterModels();
        const current = states.find(m => m.id === model);
        assert.notEqual(current?.status, 'failed');
        sample();
        if (current?.status === 'loaded' && states.every(m => m === current || m.status === 'unloaded')) break;
        assert.ok(Date.now() - start < 180000, JSON.stringify(states));
        await delay(800);
      }
      assert.equal(manager.pid, pid);
      const layers = manager.getStatus().gpuLayers;
      console.log(model, 'ready_ms', Date.now() - start, 'used', sample(), layers);
      assert.equal(layers.length, 1);
      assert.equal(layers[0].id, model);
      assert.match(layers[0].layers, /^([1-9]\d*)\/\1$/);
      if (i) {
        const r = await request('/v1/embeddings', { model, input: 'GPU test' });
        assert.ok(r.data[0].embedding.length && r.data[0].embedding.every(Number.isFinite));
        console.log('dimensions', r.data[0].embedding.length, 'used', sample());
      } else {
        for (const n of (longTest ? [8192, 16384, 31744] : [512])) {
          const begin = Date.now();
          // Change the first token to prevent reuse of an earlier prefill.
          const r = await request('/v1/completions',
            { model, prompt: String(n) + ' hello'.repeat(n), temperature: 0, max_tokens: 8 });
          console.log('usage', r.usage, 'ms', Date.now() - begin, 'used', sample());
          assert.ok((r.usage.prompt_tokens_details?.cached_tokens ?? 0) < 16);
          assert.ok(r.usage.prompt_tokens >= n && r.usage.completion_tokens > 0 && r.choices[0].text.length);
        }
        longTest = false;
      }
    }
    await manager.unloadModels({ all: true });
    console.log('unloaded', await checkRelease());
    assert.ok((await manager.syncRouterModels()).every(m => m.status === 'unloaded'));
    await manager.httpJsonRequest('GET', '/health', null, 5000);
    await manager.stopServer();
    console.log('exit', await checkRelease(), 'max_sample', peak, 'min_free', minFree);
    await portNumber(port);

    if (process.env.LLAMA_TEST_DUAL === '1') {
      const combined = models.reduce((sum, m) => sum + fs.statSync(m.fullPath).size / 1048576, 0);
      assert.ok(memory().free > combined + 1024, '双驻留显存余量不足');
      const pair = models.map(m => ({ ...m, launchParams: { ...m.launchParams,
        ctxSize: m.apiAlias === 'chat' ? 16384 : 512 } }));
      await manager.startServer({ mode: 'router', models: pair, params, port, executablePath,
        routerConfig: { ...routerConfig, modelsMax: 2 }, initialLoadFilenames: pair.map(m => m.filename) });
      await manager.waitUntilRunning(30000);
      const pairPid = manager.pid;
      const deadline = Date.now() + 240000;
      for (;;) {
        const states = await manager.syncRouterModels();
        sample();
        assert.ok(Date.now() < deadline && !states.some(m => m.status === 'failed'), JSON.stringify(states));
        if (states.filter(m => m.status === 'loaded').length === 2) break;
        await delay(800);
      }
      const layers = manager.getStatus().gpuLayers;
      assert.equal(layers.length, 2);
      for (const item of layers) assert.match(item.layers, /^([1-9]\d*)\/\1$/);
      const generate = () => request('/v1/completions', { model: 'chat', prompt: 'A simple example', max_tokens: 8 });
      const [reply, vector] = await Promise.all([generate(),
        request('/v1/embeddings', { model: 'vector', input: 'dual test' })]);
      assert.ok(reply.usage.completion_tokens > 0 && vector.data[0].embedding.length);
      console.log('dual', layers, 'used', sample(), 'dimensions', vector.data[0].embedding.length);
      await manager.unloadModels({ filenames: [pair[1].filename] });
      assert.deepEqual(manager.getStatus().gpuLayers.map(m => m.id), ['chat']);
      assert.ok((await generate()).usage.completion_tokens > 0);
      assert.equal(manager.pid, pairPid);
      console.log('only chat', sample());
      await manager.unloadModels({ all: true });
      await checkRelease();
      await manager.stopServer();
      console.log('dual exit', await checkRelease(), 'max_sample', peak, 'min_free', minFree);
      await portNumber(port);
    }
  } catch (err) {
    t.diagnostic(manager.logs.slice(-10).map(l => l.content).join('\n'));
    throw err;
  }
});
