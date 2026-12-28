import { portableRoot } from './paths.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pipeline } from 'node:stream/promises';
import { inspectHardware, cudaRuntime } from './hardware.js';
import { selectCudaVersion, extractWinCudaAssets } from './cudaAssets.js';
import { findFileInDir } from './configManager.js';

const run = promisify(execFile);
const repo = 'ggml-org/llama.cpp';
const runtimeDir = portableRoot ? path.join(portableRoot, 'llamacpp_cuda') : fileURLToPath(new URL('../bin/llama-runtime/', import.meta.url));
const exeName = 'llama-server.exe';

export function selectWindowsBuild(releases, arch, driver) {
  for (const release of releases) {
    if (release.draft || !Array.isArray(release.assets)) continue;
    const { mainAssets, cudartAssets } = extractWinCudaAssets(release);
    const { selected, available, reason } = selectCudaVersion(mainAssets, 'auto', arch === 'x64' ? driver : null);
    if (selected) return {
      label: 'CUDA ' + selected, available, reason,
      assets: [mainAssets.get(selected), cudartAssets.get(selected)].filter(Boolean)
    };
    const cpu = release.assets.find(a => a.name.endsWith('-bin-win-cpu-' + arch + '.zip'));
    if (cpu) return {
      label: 'CPU ' + arch, assets: [cpu], available: arch === 'x64' ? available : [],
      reason: arch === 'x64' ? reason : '当前架构自动选择纯 CPU 版'
    };
  }
  throw new Error('近期官方发行包中没有适配 Windows ' + arch + ' 的版本');
}

async function get(url, timeout, stage, signal) {
  let response;
  try {
    response = await fetch(url, {
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout),
      headers: { 'User-Agent': 'LlamaSimpleDashbord-Setup/1.0' }
    });
  } catch (err) {
    throw new Error(stage + '无法连接 GitHub，请检查网络后重试（' + (err.cause?.code || err.message) + '）');
  }
  if (!response.ok) {
    await response.body?.cancel();
    const limited = response.status === 429 || (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0');
    throw new Error(stage + (limited ? '被 GitHub 限流' : '失败') + ' (HTTP ' + response.status + ')');
  }
  return response;
}

// 只在同一个发布附件条目内匹配文件名和摘要，避免把相邻文件的摘要配错。
export function parseWindowsAssets(html, tag) {
  const assets = [];
  for (const [row] of html.matchAll(/<li\b[^>]*>[\s\S]*?<\/li>/gi)) {
    const link = row.match(/href=["'](\/ggml-org\/llama\.cpp\/releases\/download\/(b\d+)\/([a-z0-9._-]+\.zip))["']/i);
    if (!link || link[2] !== tag) continue;
    const digest = row.match(/sha256:[0-9a-f]{64}\b/i)?.[0].toLowerCase();
    assets.push({ name: link[3], browser_download_url: 'https://github.com' + link[1], digest });
  }
  return assets;
}

function verifiedBuild(releases, arch, driver) {
  const build = selectWindowsBuild(releases, arch, driver);
  if (!build.assets.every(a => /^sha256:[0-9a-f]{64}$/.test(a.digest))) {
    throw new Error('缺少 SHA-256 校验信息');
  }
  return build;
}

export async function resolveWindowsBuild(arch, driver, report, signal) {
  let reason;
  try {
    const response = await get('https://api.github.com/repos/' + repo + '/releases?per_page=10', 12000, '查询版本', signal);
    return verifiedBuild(await response.json(), arch, driver);
  } catch (err) {
    signal?.throwIfAborted();
    reason = err.message;
    report(reason + '，正在通过 GitHub 官方发布页查询…');
  }

  const base = 'https://github.com/' + repo + '/releases';
  try {
    const html = await (await get(base, 15000, '读取发布页', signal)).text();
    const tags = [...new Set(Array.from(html.matchAll(/\/ggml-org\/llama\.cpp\/releases\/tag\/(b\d+)\b/g), m => m[1]))];
    let problem = '未找到 Windows 构建版本';
    for (const tag of tags.slice(0, 3)) {
      const listing = await (await get(base + '/expanded_assets/' + tag, 15000, '读取附件列表', signal)).text();
      try {
        return verifiedBuild([{ assets: parseWindowsAssets(listing, tag) }], arch, driver);
      } catch (err) {
        problem = tag + ' ' + err.message;
      }
    }
    throw new Error(problem);
  } catch (err) {
    throw new Error(reason + '；官方发布页备用查询失败：' + err.message + '。也可手动解压官方安装包后选择 llama-server.exe');
  }
}

export async function verifyServer(file, signal) {
  const { stdout, stderr } = await run(file, ['--version'], { signal, windowsHide: true, timeout: 60000, cwd: path.dirname(file) });
  const version = (stdout + '\n' + stderr).match(/version:\s*([^\r\n]+)/i);
  if (!version) throw new Error('未识别到 llama-server 版本');
  return version[1].trim();
}

async function installWindows(report, hardware, signal) {
  if (process.platform !== 'win32' || !['x64', 'arm64'].includes(process.arch)) {
    throw new Error('一键安装支持 Windows x64 和 ARM64，请手动选择本机 llama-server');
  }
  report('正在匹配 Windows ' + process.arch + ' 安装包…');
  const { label, assets, available, reason } = await resolveWindowsBuild(process.arch, hardware.cuda, report, signal);
  report('已匹配 ' + label, undefined, { label, available, reason });
  await fs.promises.mkdir(runtimeDir, { recursive: true });
  const work = await fs.promises.mkdtemp(path.join(runtimeDir, '.install-'));
  const unpacked = path.join(work, 'files');
  try {
    await fs.promises.mkdir(unpacked);

    for (const asset of assets) {
      const url = asset.browser_download_url;
      if (!url.startsWith('https://github.com/' + repo + '/releases/download/') ||
          !/^sha256:[a-f0-9]{64}$/.test(asset.digest)) throw new Error('官方安装包缺少可信来源或 SHA-256 校验信息');
      const message = '正在下载 ' + label + ' · ' + asset.name;
      report(message, 0);
      const response = await get(url, 30 * 60 * 1000, '下载 ' + asset.name, signal);
      const total = Number(response.headers.get('content-length')) || asset.size;
      let received = 0;
      const archive = path.join(work, 'package.zip');
      const hash = createHash('sha256');
      await pipeline(response.body, async function* (chunks) {
        for await (const chunk of chunks) {
          hash.update(chunk);
          received += chunk.length;
          if (total) report(message, Math.min(100, Math.floor(received * 100 / total)));
          else report(message + ' · ' + (received / 1048576).toFixed(1) + ' MB');
          yield chunk;
        }
      }, fs.createWriteStream(archive));
      if ('sha256:' + hash.digest('hex') !== asset.digest) throw new Error('安装包校验失败，请重新检测');
      report('校验通过，正在解压 ' + asset.name);
      await run(path.join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xf', archive, '-C', unpacked],
        { signal, windowsHide: true, timeout: 180000 });
    }
    const file = findFileInDir(unpacked, exeName);
    if (!file) throw new Error('安装包中未找到 llama-server.exe');
    report('正在验证 llama-server 及运行库…');
    const version = await verifyServer(file, signal);
    const backend = { runtime: await cudaRuntime(path.dirname(file), signal), devices: [], pending: true };
    signal?.throwIfAborted();
    const target = path.join(runtimeDir, 'llama-' + path.basename(work).slice(-6));
    await fs.promises.rename(unpacked, target);
    return { executablePath: path.join(target, path.relative(unpacked, file)), version, label, available, reason, hardware, backend, installed: true };
  } finally {
    await fs.promises.rm(work, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}

// 已指定路径时禁止回退到其他安装，自动搜索只适用于未指定路径的请求。
export function environmentCandidates(requested, saved, discover) {
  if (requested === undefined) return [saved, discover()];
  // 空输入、相对路径和网络路径按未设置处理，不访问网络共享。
  if (!requested || !path.isAbsolute(requested) || /^[\\/]{2}/.test(requested)) return [];
  return [requested];
}

export async function ensureEnvironment({ candidates, pinned, check, report = () => {}, install = false, signal }) {
  report('正在检测显卡和驱动…');
  const hardwareTask = inspectHardware(signal);
  let failure;
  for (const file of new Set(candidates)) {
    if (!file || !fs.existsSync(file)) continue;
    let executablePath;
    try {
      executablePath = check(file);
      report('正在检测显卡、驱动、CUDA 运行库和程序版本…');
      const [hardware, runtime, version] = await Promise.all([
        hardwareTask, cudaRuntime(path.dirname(executablePath), signal), verifyServer(executablePath, signal)
      ]);
      signal?.throwIfAborted();
      const backend = { runtime, devices: [], pending: true };
      return { executablePath, version, hardware, backend, installed: false };
    } catch (err) {
      signal?.throwIfAborted();
      if (executablePath) {
        const reason = err.killed ? '版本检测超时（60 秒），请重试' : err.message;
        failure ??= { state: 'error', executablePath, message: '已找到 llama-server，环境检测失败：' + reason };
      }
    }
  }
  const hardware = await hardwareTask;
  signal?.throwIfAborted();
  if (failure && (pinned || install !== true)) {
    return { ...failure, hardware, canInstall: !pinned && process.platform === 'win32' && ['x64', 'arm64'].includes(process.arch) };
  }
  if (pinned) throw new Error('LLAMA_SERVER_EXECUTABLE 指定的程序不可用，请检查该环境变量和运行库');
  if (install !== true) {
    return { state: 'missing', hardware, canInstall: process.platform === 'win32' && ['x64', 'arm64'].includes(process.arch) };
  }
  report('正在准备安装…', undefined, { hardware });
  return installWindows(report, hardware, signal);
}
