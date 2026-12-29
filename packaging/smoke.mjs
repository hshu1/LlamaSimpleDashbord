import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';

const [root, edition = 'Lite'] = process.argv.slice(2);
const file = name => path.join(root, name);
const full = edition.startsWith('Full');
for (const dir of ['config', 'logs', 'models', 'app/server/config']) assert(!existsSync(file(dir)));
assert(existsSync(file('winLlamaCppDeck.exe')));
assert.equal(existsSync(file('runtime')), full);
if (full) {
  await smokeFull();
} else {
  await smokeLite();
}
console.log(edition, 'smoke test passed');

async function verifyDashboard(url) {
  const html = await (await fetch(url, { signal: AbortSignal.timeout(5000) })).text();
  assert(html.includes('<title>winLlamaCppDeck</title>'));
  const asset = html.match(/src="([^"]+\.js)"/)[1];
  assert((await fetch(url + asset)).ok);
  const response = await fetch(url + '/api/config');
  assert(response.ok);
  const data = await response.json();
  const config = data.config ?? data;
  assert.equal(config.modelsPath, file('models'));
  assert(!existsSync(config.executablePath));
  assert(existsSync(file('config/winllamacppdeck.db')));
}

async function smokeFull() {
  const node = file('runtime/node.exe');
  assert(existsSync(file('runtime/LICENSE')));
  execFileSync(node, ['-e', "require('node:sqlite'); if (process.arch !== 'x64' || process.versions.node.split('.')[0] !== '24') process.exit(1)"],
    { windowsHide: true, timeout: 5000 });
  const socket = net.createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise(resolve => socket.close(resolve));
  const url = 'http://127.0.0.1:' + port;
  const launcher = spawn(file('winLlamaCppDeck.exe'), [], {
    cwd: root, windowsHide: true, stdio: 'ignore',
    env: {
      ...process.env, PATH: path.join(process.env.WINDIR, 'System32'),
      LLAMA_SKIP_SYSTEM_NODE: '1', LLAMA_NODE_OFFLINE: '1',
      LLAMA_DESKTOP_PORT: String(port), LLAMA_OPEN_BROWSER: '0', LLAMA_SERVER_EXECUTABLE: ''
    }
  });
  const closed = once(launcher, 'close');
  const log = file('logs/winllamacppdeck.log');
  try {
    const deadline = Date.now() + 30000;
    let ready = false;
    while (Date.now() < deadline && launcher.exitCode === null) {
      if (existsSync(log) && readFileSync(log, 'utf8').includes('WINLLAMACPPDECK_READY')) {
        ready = true;
        break;
      }
      await delay(100);
    }
    const output = existsSync(log) ? readFileSync(log, 'utf8') : '';
    assert(ready, output || 'Full launcher did not start its bundled runtime');
    assert(output.includes(node), 'Launcher did not report the bundled Node.js path');
    await verifyDashboard(url);
  } finally {
    launcher.kill();
    await closed;
    const deadline = Date.now() + 5000;
    let stopped = false;
    while (Date.now() < deadline) {
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(500) });
        await response.body?.cancel();
      } catch (error) {
        if (error.cause?.code === 'ECONNREFUSED') {
          stopped = true;
          break;
        }
      }
      await delay(100);
    }
    assert(stopped, 'Full launcher backend did not shut down');
  }
}

async function smokeLite() {
  mkdirSync(file('models'));
  execFileSync(process.execPath, [file('app/server/downloadWorker.mjs'), '--help']);
  const start = port => spawn(process.execPath, ['server/index.js'], {
    cwd: file('app'), stdio: ['pipe', 'pipe', 'inherit'],
    env: { ...process.env, NODE_ENV: 'production', PORT: port, LLAMA_DESKTOP: '1', LLAMA_RESTART_INSTANCE: '1',
      LLAMA_OPEN_BROWSER: '0', LLAMA_SERVER_EXECUTABLE: '', NODE_PATH: '' }
  });
  const child = start('0');
  const closed = once(child, 'close');
  try {
    let ready = false, checked = false;
    for await (const line of createInterface({ input: child.stdout })) {
      if (line === 'WINLLAMACPPDECK_READY') ready = true;
      const url = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
      if (!url) continue;
      assert(ready);
      await verifyDashboard(url);
      const replacement = start(new URL(url).port);
      const exited = once(replacement, 'close');
      try {
        for await (const message of createInterface({ input: replacement.stdout })) {
          if (message !== 'WINLLAMACPPDECK_READY') continue;
          assert.equal((await closed)[0], 0);
          assert((await fetch(url + '/api/download/jobs')).ok);
          checked = true;
          break;
        }
      } finally {
        replacement.stdin.end();
        assert.equal((await exited)[0], 0);
      }
      break;
    }
    assert(checked);
  } finally {
    child.stdin.end();
    assert.equal((await closed)[0], 0);
  }
}
