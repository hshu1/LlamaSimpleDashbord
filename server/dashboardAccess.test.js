import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { dashboardAccess, publicConfig } from './dashboardAccess.js';

test('dashboard enforces same origin and never returns the HF credential', async t => {
  const app = express();
  app.use(dashboardAccess);
  app.get('/api/config', (req, res) => res.json(publicConfig({ hfToken: 'secret' }, 'pinned')));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const get = headers => fetch(origin + '/api/config', { headers });
  for (const headers of [{}, { origin }]) {
    const response = await get(headers);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { executablePath: 'pinned', hasHfToken: true, hfTokenOrigin: null });
  }
  for (const headers of [{ origin: 'null' }, { origin: 'http://localhost' }, { 'sec-fetch-site': 'cross-site' }]) {
    assert.equal((await get(headers)).status, 403);
  }
});
