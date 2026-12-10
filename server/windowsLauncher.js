import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';

function markerPath(directory, host, port) {
  const key = createHash('sha256').update(host + ':' + port).digest('hex').slice(0, 16);
  return path.join(directory, 'launcher-' + key + '.json');
}

function pipeName(id) {
  return '\\\\.\\pipe\\llama-dashboard-' + id;
}

// 只有成功绑定控制台端口的进程发布一次性的本机交接凭据。
export function registerLauncher(directory, host, port, shutdown) {
  const marker = markerPath(directory, host, port);
  const id = randomBytes(16).toString('hex');
  const token = randomBytes(32).toString('hex');
  let closing = false;
  const control = net.createServer(socket => {
    socket.setTimeout(1500, () => socket.destroy());
    socket.on('error', () => socket.destroy());
    let input = '';
    socket.on('data', async chunk => {
      input += chunk.toString('ascii');
      if (input.length > token.length + 1 || closing) return socket.destroy();
      if (!input.endsWith('\n')) return;
      if (input !== token + '\n') return socket.destroy();
      closing = true;
      socket.setTimeout(0);
      try {
        await shutdown();
        socket.end(process.exitCode ? 'error\n' : 'stopped\n');
      } catch {
        socket.end('error\n');
      }
    });
  });
  control.on('error', err => console.error('启动器实例登记失败：', err.message));
  control.listen(pipeName(id), () => {
    try {
      fs.writeFileSync(marker, JSON.stringify({ id, token }), { mode: 0o600 });
    } catch (err) {
      console.error('启动器实例登记失败：', err.message);
      control.close();
    }
  });
  return () => {
    closing = true;
    if (control.listening) control.close();
    try {
      if (JSON.parse(fs.readFileSync(marker, 'utf8')).id === id) fs.unlinkSync(marker);
    } catch (err) {
      if (err.code !== 'ENOENT') console.error('启动器登记清理失败：', err.message);
    }
  };
}

export async function stopRegisteredInstance(directory, host, port) {
  let record;
  try {
    record = JSON.parse(fs.readFileSync(markerPath(directory, host, port), 'utf8'));
  } catch { return false; }
  if (!/^[a-f0-9]{32}$/.test(record?.id) || !/^[a-f0-9]{64}$/.test(record?.token)) return false;

  return new Promise(resolve => {
    const socket = net.createConnection(pipeName(record.id));
    let reply = '';
    socket.setTimeout(15000, () => socket.destroy());
    socket.on('connect', () => socket.write(record.token + '\n'));
    socket.on('data', chunk => {
      reply += chunk.toString('ascii');
      if (reply.length > 8) socket.destroy();
    });
    socket.on('error', () => socket.destroy());
    socket.on('close', () => resolve(reply === 'stopped\n'));
  });
}
