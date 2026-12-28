import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';
import fs from 'node:fs';
import { LlamaManager } from '../server/llamaManager.js';
import { memory, portNumber } from './gpuHelpers.mjs';

test('CUDA cold start, inference, stop, crash and repeated router unload', async t => {
  const { LLAMA_TEST_EXE: executablePath, LLAMA_TEST_MODEL: modelPath } = process.env;
  assert.ok(fs.existsSync(executablePath) && fs.existsSync(modelPath), '请指定 LLAMA_TEST_EXE 和 LLAMA_TEST_MODEL');
  const filename = path.basename(modelPath);
  const alias = 'gpu-test';
  const port = await portNumber();
  const manager = new LlamaManager();
  const options = { executablePath, modelPath, port, modelObj: { apiAlias: alias },
    params: { nGpuLayers: 99, ctxSize: 1024, batchSize: 128, parallel: 1, threads: 4, flashAttn: true },
    models: [{ filename, fullPath: modelPath, apiAlias: alias }], routerConfig: { modelsAutoload: false } };
  // b13740 hides the per-model offload summary at the default verbosity.
  process.env.LLAMA_LOG_VERBOSITY = '4';
  process.env.LLAMA_ARG_LOG_VERBOSITY = '4';
  manager.on('log', entry => { if (/offloaded|CUDA\d+ model buffer/.test(entry.content)) console.log(entry.content); });
  const baseline = memory();
  const size = fs.statSync(modelPath).size / 1048576;
  assert.ok(baseline.free > size + 1024, '空闲显存不足以预留 1 GiB');
  const log = console.log;
  log(filename + ' baseline MiB=' + baseline.used);
  t.after(async () => { if (manager.process) await manager.stopServer(); });

  async function released(label, base, start) {
    let stable = 0;
    let used;
    do {
      await delay(400);
      used = memory().used;
      stable = used <= base + 128 ? stable + 1 : 0;
      if (stable === 3) {
        log(label + ' released MiB=' + used + ' delta=' + (used - base) + ' stable_ms=' + (Date.now() - start));
        return;
      }
    } while (Date.now() - start < 30000);
    assert.fail(label + ' VRAM MiB=' + used + ', baseline=' + base);
  }

  async function infer(label, start, base) {
    const ready = Date.now();
    const response = await manager.httpJsonRequest('POST', '/v1/completions',
      { model: alias, prompt: 'The capital of France is', max_tokens: 8, temperature: 0 }, 60000);
    const end = Date.now();
    assert.ok(response.usage?.completion_tokens > 0 && response.choices?.[0]?.text?.length);
    const used = memory().used;
    const layers = manager.getStatus().gpuLayers.find(x => x.id === alias)?.layers;
    log(label + ' ready_ms=' + (ready - start) + ' inference_ms=' + (end - ready) +
      ' tokens=' + response.usage.completion_tokens + ' layers=' + layers + ' used_MiB=' + used + ' delta=' + (used - base));
    assert.match(layers || '', /^([1-9]\d*)\/\1$/);
    assert.ok(used - base > size * 0.7, '显存增量不足');
  }

  try {
    for (const label of ['single', 'crash']) {
      const start = Date.now();
      await manager.startServer({ ...options, mode: 'single' });
      await manager.waitUntilRunning(120000);
      await manager.httpJsonRequest('GET', '/health', null, 5000);
      await infer(label, start, baseline.used);
      const stop = Date.now();
      if (label === 'crash') {
        const closed = once(manager.process, 'close');
        manager.process.kill('SIGKILL');
        await closed;
        assert.equal(manager.status, 'ERROR');
      } else await manager.stopServer();
      await released(label, baseline.used, stop);
      await portNumber(port);
    }
    await manager.startServer({ ...options, mode: 'router' });
    await manager.waitUntilRunning(30000);
    const idle = memory().used;
    log('router idle MiB=' + idle);
    for (const label of ['router1', 'router2']) {
      const start = Date.now();
      await manager.httpJsonRequest('POST', '/models/load', { model: alias }, 120000);
      while (!(await manager.syncRouterModels()).some(m => m.id === alias && m.status === 'loaded')) {
        assert.ok(Date.now() - start < 120000, 'Router 加载超时');
        await delay(200);
      }
      await infer(label, start, idle);
      const stop = Date.now();
      await manager.unloadModels({ filenames: [filename] });
      await released(label, idle, stop);
      assert.ok((await manager.syncRouterModels()).some(m => m.id === alias && m.status === 'unloaded'));
      assert.deepEqual(manager.getStatus().gpuLayers, []);
      await manager.httpJsonRequest('GET', '/health', null, 5000);
    }
    const stop = Date.now();
    await manager.stopServer();
    await released('router exit', baseline.used, stop);
    await portNumber(port);
  } catch (err) {
    t.diagnostic(manager.logs.filter(l => /offloaded|CUDA|error/i.test(l.content)).slice(-8).map(l => l.content).join('\n'));
    t.diagnostic(manager.logs.slice(-5).map(l => l.content).join('\n'));
    throw err;
  }
});
