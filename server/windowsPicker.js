import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

let worker;
let command;

function startPicker() {
  command ??= Buffer.from(readFileSync(new URL('./windowsPicker.ps1', import.meta.url), 'utf8'), 'utf16le').toString('base64');
  const child = spawn('powershell.exe', ['-NoProfile', '-STA', '-EncodedCommand', command], {
    windowsHide: true, stdio: ['pipe', 'pipe', 'ignore']
  });
  const session = { child, pending: null, timer: null };
  const stop = () => {
    if (worker === session) worker = null;
    clearTimeout(session.timer);
    session.pending?.resolve({ success: false, error: '系统选择框不可用，请使用树形浏览' });
    session.pending = null;
    if (child.exitCode === null && !child.killed) child.kill();
  };
  session.stop = stop;
  child.once('error', stop);
  child.once('close', stop);
  child.stdin.on('error', stop);
  createInterface({ input: child.stdout }).on('line', line => {
    if (!session.pending) return;
    try {
      session.pending.resolve(JSON.parse(line));
      session.pending = null;
      clearTimeout(session.timer);
      session.timer = setTimeout(stop, 120000);
    } catch {
      stop();
    }
  });
  return session;
}

export function closePicker() {
  worker?.stop();
}

export async function requestPicker(mode, { title, filter, initialPath } = {}) {
  if (process.platform !== 'win32') return { success: false, error: '非 Windows 环境' };
  const session = worker ??= startPicker();
  if (session.pending?.mode === 'warm') await session.pending.promise;
  if (session !== worker) return { success: false, error: '选择框初始化失败' };
  if (session.pending) return { success: false, busy: true };
  clearTimeout(session.timer);
  const { promise, resolve } = Promise.withResolvers();
  session.pending = { mode, promise, resolve };
  if (mode === 'warm') session.timer = setTimeout(session.stop, 10000);
  const payload = JSON.stringify({
    mode, title: title || (mode === 'file' ? '选择文件' : '选择文件夹'),
    filter: filter || '可执行文件 (*.exe)|*.exe|所有文件 (*.*)|*.*', initialPath
  });
  session.child.stdin.write(Buffer.from(payload).toString('base64') + '\n');
  return promise;
}
