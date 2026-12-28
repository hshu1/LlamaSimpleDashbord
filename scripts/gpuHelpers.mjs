import assert from 'node:assert/strict';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import net from 'node:net';

export function memory() {
  const output = execFileSync('nvidia-smi', ['--query-gpu=memory.used,memory.free', '--format=csv,noheader,nounits'],
    { windowsHide: true, encoding: 'utf8', timeout: 5000 }).trim();
  assert.match(output, /^\d+,\s*\d+$/, '需要单张 NVIDIA GPU');
  const [used, free] = output.split(',').map(Number);
  return { used, free };
}

export async function portNumber(port = 0) {
  const s = net.createServer();
  s.listen(port, '127.0.0.1');
  await once(s, 'listening');
  const result = s.address().port;
  await new Promise(resolve => s.close(resolve));
  return result;
}
