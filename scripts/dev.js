import { spawn, spawnSync } from 'child_process';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

const isWin = process.platform === 'win32';
const nodeExec = process.execPath;

const serverScript = path.join(projectRoot, 'server', 'index.js');
let viteScript = path.join(projectRoot, 'node_modules', 'vite', 'bin', 'vite.js');

if (!fs.existsSync(viteScript)) {
  viteScript = 'vite';
}

// 1. 启动 Express 后端 API (Port 5175, 支持热重载, 开发模式)
const serverProcess = spawn(nodeExec, ['--watch', serverScript], {
  cwd: projectRoot,
  stdio: 'inherit',
  env: { ...process.env, PORT: '5175', NODE_ENV: 'development' }
});

// 2. 启动 Vite 前端服务 (Port 5173) 直接通过 node 调用 vite.js，避免 Windows 下 .cmd spawn EINVAL 错误
const viteProcess = fs.existsSync(viteScript)
  ? spawn(nodeExec, [viteScript], { cwd: projectRoot, stdio: 'inherit', env: { ...process.env, NODE_ENV: 'development' } })
  : spawn(isWin ? 'npx.cmd' : 'npx', ['vite'], { cwd: projectRoot, stdio: 'inherit', shell: isWin, env: { ...process.env, NODE_ENV: 'development' } });

let isShuttingDown = false;
function cleanup() {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log('\n\x1b[33m[INFO] 正在安全停止所有服务...\x1b[0m');

  if (isWin) {
    for (const child of [serverProcess, viteProcess]) {
      if (child.pid && child.exitCode === null && child.signalCode === null) {
        spawnSync('taskkill.exe', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      }
    }
  } else {
    try {
      if (serverProcess && !serverProcess.killed) serverProcess.kill('SIGTERM');
      if (viteProcess && !viteProcess.killed) viteProcess.kill('SIGTERM');
    } catch (e) {}
  }
}

serverProcess.on('exit', (code) => {
  if (code !== null && code !== 0 && !isShuttingDown) {
    console.error(`\x1b[31m[ERROR] 后端服务异常退出 (code: ${code})\x1b[0m`);
  }
});

viteProcess.on('exit', (code) => {
  if (code !== null && code !== 0 && !isShuttingDown) {
    console.error(`\x1b[31m[ERROR] Vite 服务异常退出 (code: ${code})\x1b[0m`);
  }
});

process.on('SIGINT', () => {
  cleanup();
});

process.on('SIGTERM', () => {
  cleanup();
});

process.on('exit', () => {
  cleanup();
});
