import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import path from 'node:path';
import fs from 'node:fs';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { execFileSync } from 'node:child_process';
import { LlamaManager } from '../server/llamaManager.js';

async function freePort(port = 0) {
  const server = net.createServer();
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  await new Promise(resolve => server.close(resolve));
  return address.port;
}

async function eventually(check) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await delay(100);
  }
  assert.fail('条件未满足: ' + check);
}

function exited(pid) {
  try { process.kill(pid, 0); return false; }
  catch (err) { if (err.code === 'ESRCH') return true; throw err; }
}

test('real llama-server: crash, restart, router worker and tree shutdown', async t => {
  const { LLAMA_TEST_EXE: executablePath, LLAMA_TEST_MODEL: modelPath } = process.env;
  assert.ok(fs.existsSync(executablePath) && fs.existsSync(modelPath), '请指定 LLAMA_TEST_EXE 和 LLAMA_TEST_MODEL');
  const manager = new LlamaManager();
  const port = await freePort();
  const options = { executablePath, port, modelPath, mode: 'single',
    params: { nGpuLayers: 0, ctxSize: 512, threads: 2, parallel: 1, embeddings: true } };
  t.after(async () => { if (manager.process) await manager.stopServer(); });
  try {
    await manager.startServer(options);
    await manager.waitUntilRunning(60000);
    await manager.httpJsonRequest('GET', '/health', null, 5000);
    const crashed = manager.process;
    const closed = once(crashed, 'close');
    crashed.kill('SIGKILL');
    await closed;
    assert.equal(manager.process, null);
    assert.equal(manager.status, 'ERROR');
    assert.ok(exited(crashed.pid));
    await manager.startServer(options);
    await manager.waitUntilRunning(60000);
    const restarted = manager.pid;
    await Promise.all([manager.stopServer(), manager.stopServer()]);
    assert.ok(exited(restarted));
    await freePort(port);

    await manager.startServer({ ...options, mode: 'router', routerConfig: { modelsAutoload: false },
      models: [{ filename: path.basename(modelPath), fullPath: modelPath, apiAlias: 'integration' }] });
    const ini = manager.routerIni;
    const parent = manager.pid;
    await manager.waitUntilRunning(30000);
    await manager.httpJsonRequest('POST', '/models/load', { model: 'integration' }, 60000);
    await eventually(async () => (await manager.syncRouterModels()).some(m => m.status === 'loaded'));
    const workers = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      `ConvertTo-Json -InputObject @(Get-CimInstance Win32_Process -Filter "ParentProcessId=${parent} AND Name='llama-server.exe'" -ErrorAction Stop | Select-Object -ExpandProperty ProcessId)`],
      { windowsHide: true, encoding: 'utf8', timeout: 10000 }));
    assert.ok(workers.length > 0);
    t.diagnostic('Router PID ' + parent + ', worker PID ' + workers);
    await manager.stopServer();
    await eventually(() => [parent, ...workers].every(exited) && !fs.existsSync(ini));
    assert.equal(manager.modelsPollTimer, null);
    await freePort(port);
  } catch (error) {
    t.diagnostic(manager.logs.slice(-10).map(entry => entry.content).join('\n'));
    throw error;
  }
});
