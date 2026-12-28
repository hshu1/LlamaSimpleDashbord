import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { LlamaManager } from './llamaManager.js';

test('readiness resolves all waiters and stops health polling', async () => {
  const manager = new LlamaManager();
  manager.mode = 'single';
  manager.status = 'STARTING';
  manager.startHealthPolling();
  const ready = Promise.all([manager.waitUntilRunning(), manager.waitUntilRunning()]);
  manager.onServerReady('ready');
  assert.deepEqual(await ready, [true, true]);
  assert.equal(manager.healthCheckTimer, null);
  assert.equal(manager.status, 'RUNNING');
});

test('startup timeout removes only the expired waiter', async () => {
  const manager = new LlamaManager();
  manager.status = 'STARTING';
  const pending = manager.waitUntilRunning();
  await assert.rejects(manager.waitUntilRunning(5), /超时/);
  assert.equal(manager.startupWaiters.length, 1);
  manager.resolveStartupWaiters(true);
  await pending;
});

test('concurrent stops cancel startup, ignore late readiness and wait for close once', async () => {
  const manager = new LlamaManager();
  manager.status = 'STARTING';
  const child = Object.assign(new EventEmitter(), { exitCode: null, signalCode: null });
  manager.process = child;
  const cancelled = assert.rejects(manager.waitUntilRunning(), /已停止/);
  const stopped = Promise.all([manager.stopServer(), manager.stopServer()]);
  await cancelled;
  manager.onServerReady('late');
  assert.equal(manager.status, 'STOPPING');
  assert.equal(child.listenerCount('close'), 1);
  child.emit('close');
  await stopped;
  assert.equal(manager.process, null);
  assert.equal(manager.status, 'STOPPED');
});

function activeRouter() {
  const manager = new LlamaManager();
  manager.status = 'RUNNING';
  manager.process = {};
  manager.aliasToFilename.set('a', 'a.gguf');
  manager.routerModels = [{ id: 'a', filename: 'a.gguf', status: 'loaded' }];
  return manager;
}

const state = value => ({ data: [{ id: 'a', status: { value } }] });

test('late model poll cannot overwrite a newer switch result', async () => {
  const manager = activeRouter();
  const delayed = Promise.withResolvers();
  manager.httpJsonRequest = () => delayed.promise;
  const first = manager.syncRouterModels();
  manager.httpJsonRequest = async () => state('unloaded');
  await manager.syncRouterModels();
  delayed.resolve(state('loaded'));
  await first;
  assert.equal(manager.routerModels[0].status, 'unloaded');
});

test('unload never reports success while target remains resident', async t => {
  const manager = activeRouter();
  t.mock.method(globalThis, 'setTimeout', fn => queueMicrotask(fn));
  manager.httpJsonRequest = async () => state('loaded');
  await assert.rejects(manager.unloadModels({ all: true }), /未确认.*a/);
  assert.equal(manager.routerModels[0].status, 'loaded');
});

test('an invalid model response cannot clear resident or offload state', async () => {
  const manager = activeRouter();
  manager.offloads.set('a', '34/34');
  manager.httpJsonRequest = async () => ({ raw: 'unavailable' });
  await manager.syncRouterModels();
  assert.equal(manager.routerModels[0].status, 'loaded');
  assert.equal(manager.offloads.get('a'), '34/34');
});

test('a gateway restart cancels the old unload without calling the replacement', async () => {
  const manager = activeRouter();
  const commands = [];
  manager.httpJsonRequest = async method => {
    commands.push(method);
    manager.process = {};
    return state('loaded');
  };
  await assert.rejects(manager.unloadModels({ all: true }), /网关已停止或重启/);
  assert.deepEqual(commands, ['GET']);
});

test('unload accepts a confirmed transition after a transient poll error', async () => {
  const manager = activeRouter();
  const responses = [state('loaded'), {}, { data: [{ id: 'a' }] }, state('unloaded')];
  manager.httpJsonRequest = async () => responses.shift();
  const result = await manager.unloadModels({ all: true });
  assert.deepEqual(result.unloaded, ['a']);
  assert.equal(responses.length, 0);
});

test('router JSON preserves Chinese model names split across network chunks', async t => {
  const { createServer } = await import('node:http');
  const { once } = await import('node:events');
  const payload = Buffer.from(JSON.stringify({ data: [{ id: '模型一', status: { value: 'loaded' } }] }));
  const split = payload.indexOf('模') + 1;
  const server = createServer((req, res) => {
    res.write(payload.subarray(0, split));
    setTimeout(() => res.end(payload.subarray(split)), 30);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const manager = activeRouter();
  manager.port = server.address().port;
  const models = await manager.syncRouterModels({ requireFresh: true });
  assert.equal(models[0].id, '模型一');
});
