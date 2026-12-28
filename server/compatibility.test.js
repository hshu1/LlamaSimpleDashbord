import test from 'node:test';
import assert from 'node:assert/strict';
import { checkRouterOptions, parseServerHelp, inspectCompatibility } from './compatibility.js';

const common = '-m, --model FILE\r\n--host HOST\r\n--port PORT\r\n-c, --ctx-size N\r\n';
const router = '--models-preset PATH\n--models-max N\n';

test('help parser matches exact declarations and comma-separated aliases', () => {
  const report = parseServerHelp(common + router +
    '--models-autoload, --no-models-autoload\n--embedding, --embeddings\n');
  assert.equal(report.router, 'supported');
  assert.ok(!report.unavailable.includes('--embeddings'));
  checkRouterOptions(report, { modelsAutoload: false, sleepIdleSeconds: -1 });
  assert.throws(() => checkRouterOptions(report, { sleepIdleSeconds: 30 }), /--sleep-idle-seconds/);
});

test('router checks reject missing flags only for identified help', () => {
  const legacy = parseServerHelp(common + '--models-max-extra N   see --models-preset\n');
  assert.deepEqual(legacy.missing, ['--models-preset', '--models-max']);
  assert.throws(() => checkRouterOptions(legacy), { statusCode: 400 });
  const partial = parseServerHelp(common + router);
  checkRouterOptions(partial);
  assert.throws(() => checkRouterOptions(partial, { modelsAutoload: false }), /no-models-autoload/);
  const unknown = parseServerHelp('version: 9994');
  assert.equal(unknown.router, 'unknown');
  checkRouterOptions(unknown);
});

test('unreadable help does not block legacy engines and cancellation propagates', async () => {
  assert.equal((await inspectCompatibility('missing-engine')).router, 'unknown');
  await assert.rejects(inspectCompatibility('missing-engine', AbortSignal.abort()), { name: 'AbortError' });
});
