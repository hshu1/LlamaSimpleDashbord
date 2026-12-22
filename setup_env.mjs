import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORKSPACE_ROOT = path.resolve(__dirname, '..');

const REPO = 'ggml-org/llama.cpp';
const API_BASE = `https://api.github.com/repos/${REPO}`;

function printHelp() {
  console.log(`
LlamaSimpleDashbord 环境一键初始化脚本
自动创建 models/ 并安装 llama.cpp Windows 版，优先选择兼容的 CUDA 包，否则安装纯 CPU 包。

用法:
  node setup_env.mjs [选项]
  npm run setup -- [选项]

选项:
  --cuda <auto|cpu|12.4|13.5>  自动匹配、强制 CPU 或指定 CUDA 版本
  --tag <latest|bXXXX>      指定 llama.cpp Release 标签（默认 latest：优先最新稳定版，否则最新官方滚动构建）
  --dir <路径>              自定义 llama.cpp 安装目录（默认: ../llamacpp_cuda<版本号>，如 ../llamacpp_cuda124）
  --models-dir <路径>       自定义 models 模型目录（默认: ../models）
  --gh-proxy <前缀URL>      GitHub 下载加速代理前缀（例如: https://ghfast.top/）
  --skip-cudart             仅下载主程序包，跳过 cudart 运行时 DLL 压缩包
  --force                   即使当前目录已是最新版本也强制重新下载覆盖
  --dry-run                 仅探测版本与路径，不实际创建目录或下载文件
  -h, --help                显示此帮助信息

示例:
  node setup_env.mjs
  node setup_env.mjs --cuda 12.4
  node setup_env.mjs --gh-proxy https://ghfast.top/
  node setup_env.mjs --dir ../llamacpp_cuda --dry-run
`);
}

function parseArgs(argv) {
  const opts = {
    cuda: 'auto',
    tag: 'latest',
    dir: '',
    modelsDir: path.join(WORKSPACE_ROOT, 'models'),
    ghProxy: process.env.GH_PROXY || '',
    skipCudart: false,
    force: false,
    dryRun: false,
    help: false
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`参数 ${arg} 缺少取值`);
      return argv[++i];
    };
    if (arg === '-h' || arg === '--help') opts.help = true;
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--force') opts.force = true;
    else if (arg === '--skip-cudart') opts.skipCudart = true;
    else if (arg === '--cuda') opts.cuda = next().trim().toLowerCase();
    else if (arg.startsWith('--cuda=')) opts.cuda = arg.slice(7).trim().toLowerCase();
    else if (arg === '--tag') opts.tag = next().trim();
    else if (arg.startsWith('--tag=')) opts.tag = arg.slice(6).trim();
    else if (arg === '--dir') opts.dir = path.resolve(process.cwd(), next());
    else if (arg.startsWith('--dir=')) opts.dir = path.resolve(process.cwd(), arg.slice(6));
    else if (arg === '--models-dir') opts.modelsDir = path.resolve(process.cwd(), next());
    else if (arg.startsWith('--models-dir=')) opts.modelsDir = path.resolve(process.cwd(), arg.slice(13));
    else if (arg === '--gh-proxy') opts.ghProxy = next().trim();
    else if (arg.startsWith('--gh-proxy=')) opts.ghProxy = arg.slice(11).trim();
    else throw new Error(`未知参数: ${arg}（运行 --help 查看可用参数）`);
  }
  return opts;
}

export function compareVersions(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function detectDriverCudaVersion() {
  try {
    const res = spawnSync('nvidia-smi', [], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
    const output = `${res.stdout || ''}\n${res.stderr || ''}`;
    const match = output.match(/CUDA(?:\s+UMD)?\s+Version:\s*(\d+\.\d+)/i);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

function githubHeaders() {
  const headers = {
    'Accept': 'application/vnd.github+json',
    'User-Agent': 'LlamaSimpleDashbord-Setup/1.0'
  };
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return headers;
}

function fetchViaGhApi(endpoint) {
  try {
    const res = spawnSync('gh', ['api', endpoint], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 15000,
      maxBuffer: 16 * 1024 * 1024
    });
    if (res.status === 0 && res.stdout) {
      return JSON.parse(res.stdout);
    }
  } catch {}
  return null;
}

async function fetchJson(url, ghEndpoint = '') {
  const res = await fetch(url, { headers: githubHeaders() });
  if (res.ok) return res.json();

  // 遇到匿名 API 限流 (403/429) 时，尝试自动回退到本机已登录的 gh CLI
  if ((res.status === 403 || res.status === 429) && ghEndpoint) {
    const viaGh = fetchViaGhApi(ghEndpoint);
    if (viaGh) {
      console.log('ℹ️  GitHub 匿名 API 限流，已自动回退使用本机 gh CLI 查询...');
      return viaGh;
    }
  }

  const detail = await res.text().catch(() => '');
  const err = new Error(`GitHub API 请求失败 (${res.status}): ${url}\n${detail.slice(0, 300)}`);
  err.status = res.status;
  throw err;
}

/**
 * 无 API 限流兜底：通过公开的 releases.atom 与 expanded_assets 页面解析最新 bXXXX 的 Windows CUDA 资产
 */
async function resolveReleaseViaWebFallback(requestedTag) {
  let candidateTags = [];

  if (requestedTag && requestedTag !== 'latest') {
    candidateTags = [{ tag: requestedTag, publishedAt: '' }];
  } else {
    const atomRes = await fetch(`https://github.com/${REPO}/releases.atom`, {
      headers: { 'User-Agent': 'LlamaSimpleDashbord-Setup/1.0' }
    });
    if (!atomRes.ok) throw new Error(`读取 releases.atom 失败 (${atomRes.status})`);
    const xml = await atomRes.text();
    const seenTags = new Set();
    for (const entry of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
      const block = entry[1];
      const tagMatch = block.match(/\/releases\/tag\/(b\d+)/);
      if (!tagMatch || seenTags.has(tagMatch[1])) continue;
      seenTags.add(tagMatch[1]);
      const dateMatch = block.match(/<updated>([^<]+)<\/updated>/);
      candidateTags.push({ tag: tagMatch[1], publishedAt: dateMatch ? dateMatch[1] : '' });
      if (candidateTags.length >= 10) break;
    }
    if (candidateTags.length === 0) {
      throw new Error('未能从 releases.atom 解析出 llama.cpp 构建标签');
    }
  }

  for (const { tag, publishedAt } of candidateTags) {
    const assetsUrl = `https://github.com/${REPO}/releases/expanded_assets/${encodeURIComponent(tag)}`;
    const htmlRes = await fetch(assetsUrl, {
      headers: { 'User-Agent': 'LlamaSimpleDashbord-Setup/1.0' }
    });
    if (!htmlRes.ok) continue;
    const html = await htmlRes.text();

    const hrefRegex = new RegExp(`/${REPO}/releases/download/${tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/([^"'\\s<>]+\\.zip)`, 'gi');
    const seen = new Set();
    const assets = [];
    for (const m of html.matchAll(hrefRegex)) {
      const name = decodeURIComponent(m[1]);
      if (seen.has(name)) continue;
      seen.add(name);
      assets.push({
        name,
        size: 0,
        browser_download_url: `https://github.com/${REPO}/releases/download/${tag}/${name}`
      });
    }

    const parsed = extractWinCudaAssets({ assets });
    if (parsed.mainAssets.size > 0 || hasCpuBuild(assets)) {
      return {
        release: { tag_name: tag, published_at: publishedAt, prerelease: true },
        ...parsed,
        isStable: false
      };
    }
  }

  throw new Error(`未在最近候选 Release (${candidateTags.map(c => c.tag).join(', ')}) 中找到 Windows CPU 或 CUDA 发行包`);
}

function hasCpuBuild(assets) {
  return assets?.some(a => a.name.endsWith('-bin-win-cpu-' + process.arch + '.zip'));
}

export function extractWinCudaAssets(release) {
  const assets = Array.isArray(release?.assets) ? release.assets : [];
  const mainAssets = new Map();
  const cudartAssets = new Map();

  for (const asset of assets) {
    const mainMatch = asset.name.match(/^llama-.+-bin-win-cuda-(\d+\.\d+)-x64\.zip$/i);
    if (mainMatch) {
      mainAssets.set(mainMatch[1], asset);
      continue;
    }
    const rtMatch = asset.name.match(/^cudart-llama-bin-win-cuda-(\d+\.\d+)-x64\.zip$/i);
    if (rtMatch) {
      cudartAssets.set(rtMatch[1], asset);
    }
  }

  return { mainAssets, cudartAssets };
}

async function resolveRelease(requestedTag) {
  if (requestedTag && requestedTag !== 'latest') {
    try {
      const rel = await fetchJson(
        `${API_BASE}/releases/tags/${encodeURIComponent(requestedTag)}`,
        `repos/${REPO}/releases/tags/${encodeURIComponent(requestedTag)}`
      );
      const parsed = extractWinCudaAssets(rel);
      if (parsed.mainAssets.size === 0 && !hasCpuBuild(rel.assets)) {
        throw new Error(`Release ${requestedTag} 不包含 Windows CPU 或 CUDA 二进制包`);
      }
      return { release: rel, ...parsed, isStable: !rel.prerelease };
    } catch (err) {
      if (err.status === 403 || err.status === 429) {
        console.log('ℹ️  GitHub REST API 限流，自动切换为网页公开源解析...');
        return resolveReleaseViaWebFallback(requestedTag);
      }
      throw err;
    }
  }

  let releases;
  try {
    releases = await fetchJson(`${API_BASE}/releases?per_page=25`, `repos/${REPO}/releases?per_page=25`);
  } catch (err) {
    if (err.status === 403 || err.status === 429) {
      console.log('ℹ️  GitHub REST API 限流，自动切换为网页公开源解析...');
      return resolveReleaseViaWebFallback('latest');
    }
    throw err;
  }

  const candidates = releases
    .filter(r => !r.draft)
    .map(r => ({ release: r, ...extractWinCudaAssets(r) }))
    .filter(item => item.mainAssets.size > 0 || hasCpuBuild(item.release.assets));

  if (candidates.length === 0) {
    throw new Error(`未在 ${REPO} 最近 25 个 Release 中找到 Windows CPU 或 CUDA 发行包`);
  }

  // 优先选择标记为非 prerelease 的正式稳定版；若上游采用滚动 bXXXX 预发布构建则回退至最新可用版本
  const stable = candidates.find(c => !c.release.prerelease);
  if (stable) return { ...stable, isStable: true };
  return { ...candidates[0], isStable: false };
}

export function selectCudaVersion(mainAssets, requestedCuda, driverCuda) {
  const available = [...mainAssets.keys()].sort((a, b) => compareVersions(b, a)); // 降序

  if (requestedCuda === 'cpu') return { selected: null, available, reason: '手动选择纯 CPU 版' };
  if (requestedCuda !== 'auto') {
    const normalized = requestedCuda.replace(/^cuda[-_]?/i, '');
    if (!mainAssets.has(normalized)) {
      throw new Error(`当前 Release 未提供 CUDA ${normalized}，可用版本: ${available.join(', ')}`);
    }
    return { selected: normalized, available, reason: '用户手动指定' };
  }

  if (driverCuda) {
    const compatible = available.find(v => compareVersions(v, driverCuda) <= 0);
    if (compatible) {
      return {
        selected: compatible,
        available,
        reason: `驱动报告 CUDA ${driverCuda}，选择不高于该版本的最高可用包 ${compatible}`
      };
    }
    return { selected: null, available, reason: '没有不高于驱动报告版本的 CUDA 包，自动选择纯 CPU 版' };
  }
  return { selected: null, available, reason: '未检测到可用的 NVIDIA CUDA 驱动，自动选择纯 CPU 版' };
}

function applyGhProxy(url, ghProxy) {
  if (!ghProxy) return url;
  const clean = ghProxy.replace(/\/+$/, '');
  return `${clean}/${url}`;
}

function formatMB(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function downloadFile(url, destPath, label) {
  console.log(`⬇️  正在下载 ${label}...`);
  console.log(`   URL: ${url}`);

  const res = await fetch(url, {
    headers: { 'User-Agent': 'LlamaSimpleDashbord-Setup/1.0' },
    redirect: 'follow'
  });
  if (!res.ok || !res.body) {
    throw new Error(`下载失败 (${res.status}): ${url}`);
  }

  const total = Number(res.headers.get('content-length')) || 0;
  let downloaded = 0;
  let lastLog = Date.now();
  const startTime = Date.now();

  const fileStream = fs.createWriteStream(destPath);
  const nodeStream = Readable.fromWeb(res.body);
  nodeStream.on('data', (chunk) => {
    downloaded += chunk.length;
    const now = Date.now();
    if (now - lastLog >= 500) {
      const elapsedSec = Math.max(0.1, (now - startTime) / 1000);
      const speed = downloaded / elapsedSec;
      const pct = total ? `${((downloaded / total) * 100).toFixed(1)}%` : '...';
      const totalStr = total ? ` / ${formatMB(total)}` : '';
      process.stdout.write(`\r   进度: ${formatMB(downloaded)}${totalStr} (${pct})  速度: ${formatMB(speed)}/s   `);
      lastLog = now;
    }
  });

  await pipeline(nodeStream, fileStream);
  const elapsedSec = Math.max(0.1, (Date.now() - startTime) / 1000);
  process.stdout.write(`\r   完成: ${formatMB(downloaded)}，耗时 ${elapsedSec.toFixed(1)}s（均速 ${formatMB(downloaded / elapsedSec)}/s）     \n`);

  if (total > 0 && downloaded !== total) {
    throw new Error(`文件下载不完整: 预期 ${total} 字节，实际 ${downloaded} 字节`);
  }
}

function extractZip(zipPath, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  // Windows 10/11 内置 tar.exe 解压 ZIP 速度远快于 PowerShell Expand-Archive
  const tarRes = spawnSync('tar.exe', ['-xf', zipPath, '-C', destDir], {
    stdio: 'pipe',
    windowsHide: true
  });
  if (tarRes.status === 0) return;

  // 降级到 PowerShell Expand-Archive
  const psRes = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${destDir.replace(/'/g, "''")}' -Force`],
    { stdio: 'inherit', windowsHide: true }
  );
  if (psRes.status !== 0) {
    throw new Error(`解压失败: ${zipPath}`);
  }
}

function findExecutable(dir, targetName, depth = 0) {
  if (depth > 3 || !fs.existsSync(dir)) return null;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isFile() && entry.name.toLowerCase() === targetName.toLowerCase()) return full;
    if (entry.isDirectory()) {
      const found = findExecutable(full, targetName, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  console.log('============================================================');
  console.log('  🦙 LlamaSimpleDashbord 同级运行环境初始化工具');
  console.log('============================================================');
  console.log(`项目目录: ${__dirname}`);
  console.log(`工作根目录 (同级父目录): ${WORKSPACE_ROOT}`);

  const driverCuda = detectDriverCudaVersion();
  console.log(`本机 NVIDIA 驱动 CUDA 版本: ${driverCuda ? driverCuda : '未检测到'}`);
  console.log(`正在查询 ${REPO} 最新发行版...`);

  const { release, mainAssets, cudartAssets, isStable } = await resolveRelease(opts.tag);
  const { selected: cudaVer, available, reason } = selectCudaVersion(mainAssets, opts.cuda, process.arch === 'x64' ? driverCuda : null);

  const mainAsset = cudaVer ? mainAssets.get(cudaVer)
    : release.assets.find(a => a.name.endsWith('-bin-win-cpu-' + process.arch + '.zip'));
  if (!mainAsset) throw new Error('未找到对应 Windows ' + process.arch + ' 安装包');
  const label = cudaVer ? 'CUDA ' + cudaVer : 'CPU ' + process.arch;
  const cudartAsset = opts.skipCudart ? null : (cudartAssets.get(cudaVer) || null);

  const defaultLlamaDir = path.join(WORKSPACE_ROOT, cudaVer ? `llamacpp_cuda${cudaVer.replace('.', '')}` : 'llamacpp_cpu');
  const llamaDir = opts.dir || defaultLlamaDir;
  const modelsDir = opts.modelsDir;
  const markerPath = path.join(llamaDir, '.release-version.json');

  console.log('');
  console.log(`选中 Release: ${release.tag_name} (${isStable ? '正式稳定版' : '官方最新滚动构建'}, 发布于 ${release.published_at?.slice(0, 10) || '未知'})`);
  console.log(`可用 Windows CUDA 版本: ${available.join(', ')}`);
  console.log(`选定运行版本: ${label} (${reason})`);
  console.log(`主程序包: ${mainAsset.name}${mainAsset.size ? ` (${formatMB(mainAsset.size)})` : ''}`);
  if (cudartAsset) {
    console.log(`运行时包: ${cudartAsset.name}${cudartAsset.size ? ` (${formatMB(cudartAsset.size)})` : ''}`);
  } else if (cudaVer && !opts.skipCudart) {
    console.log('运行时包: 当前版本未提供单独 cudart 包（跳过）');
  }
  console.log(`llama.cpp 目标目录: ${llamaDir}`);
  console.log(`models 目标目录:    ${modelsDir}`);
  console.log('');

  if (opts.dryRun) {
    console.log('[DRY-RUN] 探测完成，未修改磁盘或下载文件。');
    console.log(`[DRY-RUN] 主程序下载地址: ${applyGhProxy(mainAsset.browser_download_url, opts.ghProxy)}`);
    if (cudartAsset) {
      console.log(`[DRY-RUN] 运行时下载地址: ${applyGhProxy(cudartAsset.browser_download_url, opts.ghProxy)}`);
    }
    return;
  }

  // 1. 创建同级 models 目录
  if (!fs.existsSync(modelsDir)) {
    fs.mkdirSync(modelsDir, { recursive: true });
    console.log(`✅ 已创建模型目录: ${modelsDir}`);
  } else {
    console.log(`✅ 模型目录已存在（保留现有文件）: ${modelsDir}`);
  }

  // 2. 检查 llama.cpp 目录是否已安装同一版本
  if (!opts.force && fs.existsSync(markerPath)) {
    try {
      const prev = JSON.parse(fs.readFileSync(markerPath, 'utf8'));
      const existingExe = findExecutable(llamaDir, 'llama-server.exe');
      if (prev.tag === release.tag_name && prev.cuda === cudaVer && existingExe) {
        console.log(`✅ 检测到已是最新安装版本 (${release.tag_name} / ${label})，跳过重复下载。`);
        console.log(`   可执行文件: ${existingExe}`);
        console.log('   如需强制重装请附加 --force 参数。');
        return;
      }
    } catch {}
  }

  // 3. 创建安装目录并下载解压
  fs.mkdirSync(llamaDir, { recursive: true });
  const tmpDir = path.join(llamaDir, '.setup_tmp');
  fs.rmSync(tmpDir, { recursive: true, force: true });
  fs.mkdirSync(tmpDir, { recursive: true });

  try {
    const mainZip = path.join(tmpDir, mainAsset.name);
    await downloadFile(applyGhProxy(mainAsset.browser_download_url, opts.ghProxy), mainZip, mainAsset.name);
    console.log(`📦 正在解压 ${mainAsset.name} -> ${llamaDir} ...`);
    extractZip(mainZip, llamaDir);

    if (cudartAsset) {
      const rtZip = path.join(tmpDir, cudartAsset.name);
      await downloadFile(applyGhProxy(cudartAsset.browser_download_url, opts.ghProxy), rtZip, cudartAsset.name);
      console.log(`📦 正在解压 ${cudartAsset.name} -> ${llamaDir} ...`);
      extractZip(rtZip, llamaDir);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const serverExe = findExecutable(llamaDir, 'llama-server.exe');
  if (!serverExe) {
    throw new Error(`解压完成但未在 ${llamaDir} 中找到 llama-server.exe，请检查压缩包内容`);
  }

  fs.writeFileSync(
    markerPath,
    JSON.stringify({
      repo: REPO,
      tag: release.tag_name,
      cuda: cudaVer,
      isStable,
      mainAsset: mainAsset.name,
      cudartAsset: cudartAsset?.name || null,
      executablePath: serverExe,
      installedAt: new Date().toISOString()
    }, null, 2),
    'utf8'
  );

  console.log('');
  console.log('============================================================');
  console.log('  🎉 初始化完成！');
  console.log(`  • llama-server.exe: ${serverExe}`);
  console.log(`  • models 目录:       ${modelsDir}`);
  console.log('  👉 现在可直接运行 start.bat，控制台会自动识别以上路径！');
  console.log('============================================================');
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) main().catch((err) => {
  console.error(`\n❌ 初始化失败: ${err.message}`);
  process.exitCode = 1;
});
