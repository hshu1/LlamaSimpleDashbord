import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { stopRegisteredInstance } from './windowsLauncher.js';

test('重复启动后旧控制台和模型子进程退出，新实例正常响应', { skip: process.platform !== 'win32', timeout: 30000 }, async () => {
  const host = '127.0.0.1';
  const probe = net.createServer().listen(0, host);
  await once(probe, 'listening');
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));

  const root = new URL('../', import.meta.url);
  const configDir = fileURLToPath(new URL('server/config/', root));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'llama-start-'));
  fs.mkdirSync(path.join(tmp, 'server'));
  const bat = fs.readFileSync(new URL('start.bat', root), 'utf8')
    .replaceAll('5175', String(port)).replace('LLAMA_OPEN_BROWSER=1', 'LLAMA_OPEN_BROWSER=0');
  fs.writeFileSync(path.join(tmp, 'start.bat'), bat);
  fs.writeFileSync(path.join(tmp, 'server/index.js'), [
    "const { spawn } = require('node:child_process');",
    "(async () => {",
    "  const { llamaManager } = await import('" + new URL('server/llamaManager.js', root).href + "');",
    "  const { server } = await import('" + new URL('server/index.js', root).href + "');",
    "  server.once('listening', () => {",
    "    const child = spawn(process.execPath, ['-e', 'setTimeout(()=>{}, 20000)'], { windowsHide: true });",
    "    llamaManager.process = child; llamaManager.status = 'RUNNING';",
    "    console.log('TEST_READY', process.pid, child.pid);",
    "  });",
    "})();"
  ].join('\n'));
  const start = async () => {
    const cmd = spawn('cmd.exe', ['/d', '/c', 'start.bat'], { cwd: tmp, windowsHide: true });
    const closed = once(cmd, 'close');
    let output = '';
    cmd.stdout.on('data', d => output += d);
    cmd.stderr.on('data', d => output += d);
    for (let i = 0; i < 100; i++) {
      const match = output.match(/TEST_READY (\d+) (\d+)\r?\n/);
      if (match) return { closed, pids: match.slice(1).map(Number) };
      if (cmd.exitCode !== null || output.includes('[ERROR]')) break;
      await delay(100);
    }
    cmd.stdin.end('\n');
    throw Error(output);
  };
  try {
    const first = await start();
    const second = await start();
    assert.equal((await first.closed)[0], 0);
    for (const pid of first.pids) assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
    const response = await fetch('http://' + host + ':' + port + '/api/environment');
    assert.equal(response.status, 200);
    assert.ok(await stopRegisteredInstance(configDir, host, port));
    assert.equal((await second.closed)[0], 0);
  } finally {
    await stopRegisteredInstance(configDir, host, port);
    fs.unlinkSync(path.join(tmp, 'server/index.js'));
    fs.unlinkSync(path.join(tmp, 'start.bat'));
    fs.rmdirSync(path.join(tmp, 'server'));
    fs.rmdirSync(tmp);
  }
});
