import { styleText } from 'node:util';
import { prepareFrontend } from './frontend.mjs';

const accent = text => styleText('cyanBright', text);
const muted = text => styleText('gray', text);
const good = text => styleText('greenBright', text);
const warn = text => styleText('yellowBright', text);
const danger = text => styleText('redBright', text);
const started = performance.now();
const interactive = process.stdout.isTTY && process.env.TERM !== 'dumb';

function progress(message) {
  if (interactive) process.stdout.write(`\r\x1b[2K  ${accent('›')}  ${message}`);
}

function clearProgress() {
  if (interactive) process.stdout.write('\r\x1b[2K');
}

function displayWidth(text) {
  let width = 0;
  for (const ch of text) width += ch.codePointAt(0) > 0x7f ? 2 : 1;
  return width;
}

function padDisplay(text, targetWidth) {
  return text + ' '.repeat(Math.max(0, targetWidth - displayWidth(text)));
}

function row(label, value) {
  console.log(`  ${muted(padDisplay(label, 8))}${value}`);
}

function nowTime() {
  return new Date().toTimeString().slice(0, 8);
}

function logEvent(label, detail = '', styler = null) {
  const padded = padDisplay(label, 12);
  const styledLabel = styler ? styler(padded) : padded;
  console.log(`  ${muted(nowTime())}  ${styledLabel}${detail ? `  ${detail}` : ''}`);
}

console.log(`\n  ${accent('▰▰▰')}  ${styleText('bold', 'Llama.cpp')}  ${muted('/')}  本地模型控制台\n`);
try {
  progress('正在检查前端资源…');
  const built = await prepareFrontend(true, () => {
    clearProgress();
    console.log(`  ${accent('›')}  正在构建前端…`);
  });
  clearProgress();

  process.env.LLAMA_SOURCE_CONSOLE = '1';
  const [{ server, shutdown }, { llamaManager }, { hfDownloader }] = await Promise.all([
    import('../server/index.js'),
    import('../server/llamaManager.js'),
    import('../server/hfDownloader.js')
  ]);

  const RESTART_EXIT_CODE = 75;
  let readyShown = false;
  let hotkeysAttached = false;
  let shuttingDownFromKey = false;
  let prevLlamaStatus = 'STOPPED';
  let prevLoaded = new Set();
  const prevDownloads = new Map();

  function cleanupHotkeys() {
    if (!hotkeysAttached) return;
    hotkeysAttached = false;
    process.stdin.off('data', onKeypress);
    if (process.stdin.isTTY) {
      try { process.stdin.setRawMode(false); } catch {}
    }
    process.stdin.pause();
  }

  async function onKeypress(chunk) {
    if (shuttingDownFromKey) return;
    if (chunk === '\u0003') {
      shuttingDownFromKey = true;
      cleanupHotkeys();
      await shutdown();
    } else if (chunk === '\u0015') {
      shuttingDownFromKey = true;
      cleanupHotkeys();
      logEvent('正在更新重启', '检查前端构建并重启服务', warn);
      await shutdown();
      if (!process.exitCode) process.exitCode = RESTART_EXIT_CODE;
    }
  }

  function attachHotkeys() {
    if (!interactive || !process.stdin.isTTY || hotkeysAttached) return;
    hotkeysAttached = true;
    process.stdin.setEncoding('utf8');
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on('data', onKeypress);
  }

  function attachEventLogs() {
    llamaManager.on('status_change', state => {
      if (!readyShown || !state) return;
      if (state.status !== prevLlamaStatus) {
        if (state.status === 'STARTING') {
          logEvent('推理启动中', state.endpoint || '', accent);
        } else if (state.status === 'RUNNING') {
          logEvent('推理已就绪', state.endpoint || '', good);
        } else if (state.status === 'STOPPED' && prevLlamaStatus !== 'STOPPED') {
          logEvent('推理已停止', '', muted);
        } else if (state.status === 'ERROR') {
          logEvent('推理异常', state.errorMsg || '', danger);
        }
        prevLlamaStatus = state.status;
      }

      const currentLoaded = state.mode === 'router'
        ? new Set((state.loadedModels || []).map(m => m.filename).filter(Boolean))
        : (state.status === 'RUNNING' && state.activeModel ? new Set([state.activeModel]) : new Set());

      for (const name of currentLoaded) {
        if (!prevLoaded.has(name)) logEvent('模型已加载', name, good);
      }
      if (state.status === 'RUNNING') {
        for (const name of prevLoaded) {
          if (!currentLoaded.has(name)) logEvent('模型已卸载', name, muted);
        }
      }
      prevLoaded = currentLoaded;
    });

    const onDownloadEvent = job => {
      if (!readyShown || !job?.id) return;
      if (job.status === 'deleted') {
        prevDownloads.delete(job.id);
        return;
      }
      if (!job.filename || prevDownloads.get(job.id) === job.status) return;
      prevDownloads.set(job.id, job.status);

      if (job.status === 'downloading') {
        logEvent('开始下载', job.filename, accent);
      } else if (job.status === 'completed') {
        logEvent('下载完成', job.filename, good);
      } else if (job.status === 'paused') {
        logEvent('下载已暂停', job.filename, warn);
      } else if (job.status === 'cancelled') {
        logEvent('下载已取消', job.filename, muted);
      } else if (job.status === 'failed') {
        logEvent('下载失败', job.error ? `${job.filename}  ${job.error}` : job.filename, danger);
      }
    };

    hfDownloader.on('download_started', onDownloadEvent);
    hfDownloader.on('download_updated', onDownloadEvent);
    hfDownloader.on('download_completed', onDownloadEvent);
  }

  function showReady() {
    if (readyShown) return;
    readyShown = true;
    const seconds = ((performance.now() - started) / 1000).toFixed(2);
    const url = `http://127.0.0.1:${server.address().port}`;
    row('环境', `Node.js ${process.versions.node}`);
    row('进程', `PID ${process.pid}`);
    row('前端', built ? '已重新构建' : '已是最新');
    row('后端', '已就绪');
    row('推理', '未启动');
    row('耗时', `${seconds} 秒`);
    row('状态', good('● 运行中'));
    row('地址', styleText(['bold', 'underline', 'cyanBright'], url));
    const hotkeyHint = process.stdin.isTTY && interactive
      ? `按 Ctrl+U ${muted('更新重启，')}Ctrl+C ${muted('停止')}`
      : `按 Ctrl+C ${muted('停止')}`;
    console.log(`\n  ${muted('保留此窗口运行服务，')}${hotkeyHint}`);
    console.log(`  ${muted('──────────────────────────────────────────')}`);
    logEvent('控制台已启动', '', good);
    attachEventLogs();
    attachHotkeys();
    server.once('close', () => {
      cleanupHotkeys();
      logEvent('控制台已停止', '', muted);
    });
  }

  if (server.listening) showReady();
  else server.once('listening', showReady);
} catch (error) {
  clearProgress();
  console.error(danger('  启动失败'), error.message);
  if (error.code === 'ERR_MODULE_NOT_FOUND') console.error('  请在项目目录执行 npm ci 后重试。');
  process.exitCode = 1;
}
