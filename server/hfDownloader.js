import { spawn, execFile } from 'child_process';
import path from 'path';
import fs from 'fs';
import EventEmitter from 'events';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * 智能解析各类 HuggingFace 链接与命令行输入
 */
export function parseHfInput(input) {
  if (!input || typeof input !== 'string') {
    throw new Error('请输入有效的 HuggingFace 链接或命令');
  }

  let text = input.trim();

  // 1. 去除多余的引单引号与双引号
  text = text.replace(/^['"]+|['"]+$/g, '').trim();

  let repoId = '';
  let filename = '';

  // 模式 1: "hf download hf://owner/repo/filename.gguf" 或 "hf://owner/repo/filename.gguf"
  const hfProtocolMatch = text.match(/(?:hf\s+download\s+)?hf:\/\/([a-zA-Z0-9_\-.]+\/[a-zA-Z0-9_\-.]+)\/([^\s?#]+\.gguf)/i);
  if (hfProtocolMatch) {
    repoId = hfProtocolMatch[1];
    filename = hfProtocolMatch[2];
  }

  // 模式 2: "huggingface-cli download owner/repo filename.gguf"
  if (!repoId) {
    const cliMatch = text.match(/huggingface-cli\s+download\s+([a-zA-Z0-9_\-.]+\/[a-zA-Z0-9_\-.]+)\s+([^\s]+\.gguf)/i);
    if (cliMatch) {
      repoId = cliMatch[1];
      filename = cliMatch[2];
    }
  }

  // 模式 3: "https://huggingface.co/owner/repo/blob/main/filename.gguf" 或 resolve/main 或 hf-mirror.com
  if (!repoId) {
    const webUrlMatch = text.match(/https?:\/\/(?:huggingface\.co|hf-mirror\.com)\/([a-zA-Z0-9_\-.]+\/[a-zA-Z0-9_\-.]+)\/(?:blob|resolve)\/[^/]+\/([^\s?#]+\.gguf)/i);
    if (webUrlMatch) {
      repoId = webUrlMatch[1];
      filename = webUrlMatch[2];
    }
  }

  // 模式 4: "owner/repo/filename.gguf"
  if (!repoId) {
    const directMatch = text.match(/^([a-zA-Z0-9_\-.]+\/[a-zA-Z0-9_\-.]+)\/([^\s?#]+\.gguf)$/i);
    if (directMatch) {
      repoId = directMatch[1];
      filename = directMatch[2];
    }
  }

  // 模式 5: 仅提供了 owner/repo，没有指定具体 gguf 文件
  if (!repoId) {
    const repoOnlyMatch = text.match(/^(?:https?:\/\/(?:huggingface\.co|hf-mirror\.com)\/)?([a-zA-Z0-9_\-.]+\/[a-zA-Z0-9_\-.]+)$/i);
    if (repoOnlyMatch) {
      repoId = repoOnlyMatch[1];
      filename = ''; // 需要用户或接口选取具体 gguf
    }
  }

  if (!repoId) {
    throw new Error('未能识别 HuggingFace 仓库信息，请检查输入格式（例如: hf download hf://empero-ai/Qwen3.8-9B-GGUF/Qwen3.8-9B-Q4_K_M.gguf）');
  }

  // 生成展示友好名称
  let suggestedName = filename ? filename.replace(/\.gguf$/i, '') : repoId.split('/')[1];

  return {
    rawInput: input,
    repoId,
    filename,
    suggestedName,
    sourceUrl: text.startsWith('http') || text.startsWith('hf://') ? text : `hf://${repoId}/${filename}`
  };
}

const resumableStatuses = new Set(['paused', 'failed', 'cancelled']);
const maxJobLogs = 200;

function resolveDownloadPath(localDir, filename) {
  if (typeof localDir !== 'string' || typeof filename !== 'string' ||
      !filename.toLowerCase().endsWith('.gguf') || /[\\:<>"|?*\x00-\x1f]/.test(filename) ||
      filename.split('/').some(part => !part || part === '.' || part === '..' || /[. ]$/.test(part) ||
        /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part))) {
    throw new Error('无效的 GGUF 下载路径');
  }
  const root = path.resolve(localDir);
  const target = path.resolve(root, filename);
  const relative = path.relative(root, target);
  if (!relative || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
    throw new Error('下载文件必须位于模型目录内');
  }

  // 拒绝现有子目录或临时文件的符号链接，避免写入模型目录之外。
  let current = root;
  for (const part of relative.split(path.sep).slice(0, -1)) {
    current = path.join(current, part);
    if (fs.lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error('下载子目录不能是符号链接');
    }
  }
  for (const file of [target, target + '.downloading', target + '.downloading.json']) {
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (stat && (!stat.isFile() || stat.nlink > 1)) {
      throw new Error('下载目标或临时文件必须是普通文件');
    }
  }
  return target;
}

function validateEndpoint(endpoint, token) {
  const url = new URL(endpoint);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('无效的下载镜像地址');
  }
  if (token && url.protocol !== 'https:') {
    throw new Error('使用 HF Token 时，镜像地址必须采用 HTTPS');
  }
  return url.href.replace(/\/+$/, '');
}

function serializeJob(job) {
  const { token, targetPath, ...publicJob } = job;
  return { ...publicJob, logs: [...job.logs] };
}

class HfDownloader extends EventEmitter {
  constructor() {
    super();
    this.jobs = new Map();
    this.processes = new Map();
    this.operations = new Map();
    this.shuttingDown = false;
  }

  getJobs() {
    return [...this.jobs.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(serializeJob);
  }

  async startDownload({ repoId, filename, localDir, endpoint = 'https://hf-mirror.com', token = '' }) {
    if (this.shuttingDown) throw new Error('下载服务正在停止');
    if (typeof repoId !== 'string' || !/^[\w.-]+\/[\w.-]+$/.test(repoId) ||
        repoId.split('/').some(part => part === '.' || part === '..') || !localDir) {
      throw new Error('缺少有效的 repoId 或 localDir');
    }

    if (typeof localDir !== 'string') throw new Error('无效的模型目录');
    localDir = path.resolve(localDir);
    if (fs.existsSync(localDir)) localDir = fs.realpathSync.native(localDir);
    const targetPath = resolveDownloadPath(localDir, filename);
    endpoint = validateEndpoint(endpoint, token);
    const pathKey = file => process.platform === 'win32' ? file.toLowerCase() : file;
    const existing = [...this.jobs.values()].find(job => pathKey(job.targetPath) === pathKey(targetPath));
    if (existing) {
      if (existing.repoId !== repoId || existing.status === 'downloading') {
        throw new Error('目标路径已有下载任务');
      }
      return (await this.resumeDownload(existing.id, endpoint, token, true)).job;
    }

    const job = {
      id: 'dl_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      repoId,
      filename,
      localDir,
      targetPath,
      endpoint,
      token,
      status: 'downloading',
      percent: 0,
      downloadedFormatted: '0 B',
      totalFormatted: '计算中...',
      speed: '0 B/s',
      etaSeconds: 0,
      error: null,
      filePath: null,
      createdAt: new Date().toISOString(),
      logs: []
    };

    this.jobs.set(job.id, job);
    try {
      this.spawnWorker(job);
    } catch (err) {
      this.jobs.delete(job.id);
      throw err;
    }
    this.publish('download_started', job);
    return serializeJob(job);
  }

  publish(event, job) {
    this.emit(event, serializeJob(job));
  }

  addLog(job, value) {
    const message = job.token ? String(value).split(job.token).join('[已隐藏]') : String(value);
    job.logs.push(message.slice(0, 2048));
    if (job.logs.length > maxJobLogs) job.logs.shift();
    return message.slice(0, 2048);
  }

  spawnWorker(job, endpoint = job.endpoint, token = job.token) {
    const args = [
      path.join(__dirname, 'download_worker.py'),
      '--repo_id=' + job.repoId,
      '--filename=' + job.filename,
      '--local_dir=' + job.localDir,
      '--endpoint=' + endpoint
    ];
    const pythonBin = process.platform === 'win32' ? 'python' : 'python3';
    const child = spawn(pythonBin, args, {
      windowsHide: true,
      env: { ...process.env, LLAMA_DOWNLOAD_TOKEN: token || '', PYTHONIOENCODING: 'utf-8' }
    });
    const worker = { child, stopping: false };
    this.processes.set(job.id, worker);

    let buffer = '';
    const isCurrent = () => this.processes.get(job.id) === worker;
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      if (!isCurrent() || worker.stopping) return;
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        let message;
        try {
          message = JSON.parse(line);
        } catch {
          this.addLog(job, line);
          continue;
        }
        this.handleWorkerMessage(job, message);
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', chunk => {
      if (isCurrent() && !worker.stopping) this.addLog(job, chunk);
    });
    child.on('error', err => {
      if (isCurrent() && !worker.stopping) {
        this.handleWorkerMessage(job, { type: 'error', message: '无法启动 Python 下载器: ' + err.message });
      }
    });

    worker.closed = new Promise(resolve => {
      child.once('close', code => {
        if (isCurrent()) {
          this.processes.delete(job.id);
          if (!worker.stopping && job.status === 'downloading') {
            this.handleWorkerMessage(job, {
              type: 'error',
              message: '下载进程退出，未报告完成 (退出码: ' + code + ')'
            });
          }
        }
        resolve();
      });
    });
  }

  handleWorkerMessage(job, msg) {
    if (msg.type === 'progress') {
      job.percent = msg.percent;
      job.downloadedFormatted = msg.downloaded_formatted;
      job.totalFormatted = msg.total_formatted;
      job.speed = msg.speed;
      job.etaSeconds = msg.eta_seconds;
      this.publish('download_progress', job);
    } else if (msg.type === 'start') {
      job.totalFormatted = msg.total_formatted;
      job.percent = msg.total_bytes ? Math.round(msg.downloaded / msg.total_bytes * 10000) / 100 : 0;
      job.downloadedFormatted = msg.downloaded_formatted;
      this.publish('download_updated', job);
    } else if (msg.type === 'completed') {
      job.status = 'completed';
      job.percent = 100;
      job.filePath = msg.file_path;
      job.downloadedFormatted = msg.file_size_formatted || job.totalFormatted;
      job.speed = '已完成';
      job.etaSeconds = 0;
      this.publish('download_completed', job);
    } else if (msg.type === 'error' || msg.type === 'stream_error') {
      const message = this.addLog(job, msg.message);
      if (msg.type === 'error') {
        job.status = 'failed';
        job.error = message;
        job.speed = '失败';
        this.publish('download_updated', job);
      }
    }
  }

  async runJobOperation(jobId, operation) {
    const previous = this.operations.get(jobId);
    const pending = (previous ? previous.catch(() => {}) : Promise.resolve()).then(operation);
    this.operations.set(jobId, pending);
    try {
      return await pending;
    } finally {
      if (this.operations.get(jobId) === pending) this.operations.delete(jobId);
    }
  }

  async stopWorker(jobId) {
    const worker = this.processes.get(jobId);
    if (!worker) return;
    const { child } = worker;
    worker.stopping = true;
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      if (process.platform === 'win32') {
        execFile('taskkill.exe', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 8000 }, err => {
          if (err && this.processes.get(jobId) === worker && child.exitCode === null) child.kill('SIGKILL');
        });
      } else {
        child.kill('SIGKILL');
      }
    }

    let timer;
    try {
      await Promise.race([
        worker.closed,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('下载进程未退出，请重试')), 10000);
        })
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  setStoppedStatus(jobId, status, message) {
    return this.runJobOperation(jobId, async () => {
      const job = this.jobs.get(jobId);
      if (!job) throw new Error('未找到下载任务');
      if (job.status === 'completed' || (status === 'paused' && job.status !== 'downloading')) {
        if (job.status === 'paused') await this.stopWorker(jobId);
        return { success: true, message: '任务已非下载中状态', job: serializeJob(job) };
      }
      job.status = status;
      job.speed = message;
      job.etaSeconds = 0;
      this.publish('download_updated', job);
      await this.stopWorker(jobId);
      return { success: true, message, job: serializeJob(job) };
    });
  }

  pauseDownload(jobId) {
    return this.setStoppedStatus(jobId, 'paused', '任务已暂停');
  }

  cancelDownload(jobId) {
    return this.setStoppedStatus(jobId, 'cancelled', '任务已取消');
  }

  resumeDownload(jobId, overrideEndpoint, overrideToken, restartCompleted = false) {
    return this.runJobOperation(jobId, async () => {
      if (this.shuttingDown) throw new Error('下载服务正在停止');
      const job = this.jobs.get(jobId);
      if (!job) throw new Error('未找到下载任务');
      if (!resumableStatuses.has(job.status) && !(restartCompleted && job.status === 'completed')) {
        return { success: true, message: '任务无需续传', job: serializeJob(job) };
      }

      const sameOrigin = !overrideEndpoint || new URL(overrideEndpoint).origin === new URL(job.endpoint).origin;
      const token = overrideToken ?? (sameOrigin ? job.token : '');
      const endpoint = validateEndpoint(overrideEndpoint || job.endpoint, token);
      await this.stopWorker(jobId);
      if (this.shuttingDown) throw new Error('下载服务正在停止');
      resolveDownloadPath(job.localDir, job.filename);
      this.spawnWorker(job, endpoint, token);
      job.endpoint = endpoint;
      job.token = token;
      job.status = 'downloading';
      job.error = null;
      job.filePath = null;
      job.speed = '连接中...';
      this.publish('download_updated', job);
      return { success: true, message: '下载已继续恢复', job: serializeJob(job) };
    });
  }

  deleteJob(jobId, deleteFile = false) {
    return this.runJobOperation(jobId, async () => {
      const job = this.jobs.get(jobId);
      if (!job) return { success: true, message: '任务已移除' };

      if (job.status === 'downloading') {
        job.status = 'cancelled';
        job.speed = '已取消';
        job.etaSeconds = 0;
        this.publish('download_updated', job);
      }
      await this.stopWorker(jobId);

      if (deleteFile) {
        const tempPath = resolveDownloadPath(job.localDir, job.filename) + '.downloading';
        await fs.promises.rm(tempPath, { force: true });
        await fs.promises.rm(tempPath + '.json', { force: true });
      }

      this.jobs.delete(jobId);
      this.emit('download_updated', { id: jobId, status: 'deleted' });
      return { success: true, message: '任务已从队列删除' };
    });
  }

  async pauseAll() {
    const jobs = [...this.jobs.values()].filter(job => job.status === 'downloading');
    await Promise.all(jobs.map(job => this.pauseDownload(job.id)));
    return { success: true, pausedCount: jobs.length };
  }

  async resumeAll() {
    const jobs = [...this.jobs.values()].filter(job => resumableStatuses.has(job.status));
    await Promise.all(jobs.map(job => this.resumeDownload(job.id)));
    return { success: true, resumedCount: jobs.length };
  }

  clearCompleted() {
    const ids = [];
    for (const [id, job] of this.jobs) {
      if (!this.processes.has(id) && !this.operations.has(id) &&
          ['completed', 'cancelled', 'failed'].includes(job.status)) {
        this.jobs.delete(id);
        ids.push(id);
      }
    }
    this.emit('download_updated', { type: 'clear_completed', ids });
    return { success: true, clearedCount: ids.length };
  }

  async shutdown() {
    this.shuttingDown = true;
    const results = await Promise.allSettled([...this.processes.keys()].map(id => this.stopWorker(id)));
    const rejected = results.find(result => result.status === 'rejected');
    if (rejected) throw rejected.reason;
  }
}

export const hfDownloader = new HfDownloader();
