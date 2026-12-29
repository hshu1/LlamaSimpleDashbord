import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_REDIRECTS = 10;
const REQUEST_TIMEOUT_MS = 30000;
const PROGRESS_INTERVAL_MS = 500;
const RESERVED_WIN_NAMES = /^(?:con|prn|aux|nul|com[1-9\u00b9\u00b2\u00b3]|lpt[1-9\u00b9\u00b2\u00b3])(?:\.|$)/i;

export function formatSpeed(bytesPerSec) {
  if (bytesPerSec < 1024) return `${bytesPerSec.toFixed(1)} B/s`;
  if (bytesPerSec < 1024 * 1024) return `${(bytesPerSec / 1024).toFixed(1)} KB/s`;
  return `${(bytesPerSec / (1024 * 1024)).toFixed(2)} MB/s`;
}

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function defaultEmit(data) {
  process.stdout.write(JSON.stringify(data) + '\n');
}

export function strongEtag(value) {
  return typeof value === 'string' && /^"[!#-~\x80-\xff]*"$/.test(value);
}

export function resourceId(finalUrl) {
  // 重定向通常会附加临时签名参数（Expires / X-Amz-Signature 等），
  // 仅对去除 query/hash 后的规范路径计算摘要，避免落盘签名 URL 或因签名刷新导致误判。
  let normalized = String(finalUrl);
  try {
    const parsed = new URL(normalized);
    parsed.search = '';
    parsed.hash = '';
    normalized = parsed.toString();
  } catch {
    // 非标准 URL 字符串回退原始值
  }
  return crypto.createHash('sha256').update(normalized, 'utf8').digest('hex');
}

function removePartialFiles(emit, ...paths) {
  for (const filePath of paths) {
    try {
      fs.unlinkSync(filePath);
    } catch (err) {
      if (err && err.code !== 'ENOENT') {
        emit({ type: 'stream_error', message: `清理下载断点失败: ${err.message}` });
      }
    }
  }
}

function sameNormalizedPath(a, b) {
  return process.platform === 'win32'
    ? a.toLowerCase() === b.toLowerCase()
    : a === b;
}

function assertSafeTargetPath(root, filePath) {
  const resolved = path.resolve(filePath);
  const rel = path.relative(root, resolved);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('下载路径必须位于模型目录内，且目标必须是普通文件');
  }
  let stat = null;
  try {
    stat = fs.lstatSync(resolved);
  } catch (err) {
    if (err && err.code !== 'ENOENT') throw err;
  }
  if (stat) {
    if (stat.isSymbolicLink() || !stat.isFile() || stat.nlink > 1) {
      throw new Error('下载路径必须位于模型目录内，且目标必须是普通文件');
    }
    const real = fs.realpathSync(resolved);
    if (!sameNormalizedPath(real, resolved)) {
      throw new Error('下载路径必须位于模型目录内，且目标必须是普通文件');
    }
  }
}

async function openWithRedirects(initialUrl, initialHeaders, fetchImpl) {
  let currentUrl = initialUrl;
  let headers = { ...initialHeaders };

  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('请求超时')), REQUEST_TIMEOUT_MS);
    let response;
    try {
      response = await fetchImpl(currentUrl, {
        method: 'GET',
        headers,
        redirect: 'manual',
        signal: controller.signal
      });
    } finally {
      clearTimeout(timer);
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        return { response, finalUrl: response.url || currentUrl };
      }
      if (response.body && typeof response.body.cancel === 'function') {
        await response.body.cancel().catch(() => {});
      }
      const prev = new URL(currentUrl);
      const next = new URL(location, prev);
      if (next.protocol !== 'http:' && next.protocol !== 'https:') {
        throw new Error(`不支持的重定向协议: ${next.protocol}`);
      }
      if (prev.origin !== next.origin) {
        const nextHeaders = {};
        for (const [k, v] of Object.entries(headers)) {
          if (k.toLowerCase() !== 'authorization') nextHeaders[k] = v;
        }
        headers = nextHeaders;
      }
      currentUrl = next.toString();
      continue;
    }

    return { response, finalUrl: response.url || currentUrl };
  }

  throw new Error('重定向次数过多');
}

function cancelResponse(response) {
  if (response && response.body && typeof response.body.cancel === 'function') {
    return response.body.cancel().catch(() => {});
  }
  return Promise.resolve();
}

export async function downloadStream(
  repoId,
  filename,
  localDir,
  endpoint,
  token = null,
  options = {}
) {
  const emit = options.emit || defaultEmit;
  const fetchImpl = options.fetchImpl || globalThis.fetch;

  fs.mkdirSync(localDir, { recursive: true });
  const root = fs.realpathSync(localDir);
  const parts = String(filename || '').split('/');
  if (
    !String(filename || '').toLowerCase().endsWith('.gguf') ||
    // eslint-disable-next-line no-control-regex -- Windows filename control characters
    /[\\:<>"|?*\x00-\x1f]/.test(filename) ||
    parts.some(part => part === '' || part === '.' || part === '..' || part.endsWith('.') || part.endsWith(' ')) ||
    parts.some(part => RESERVED_WIN_NAMES.test(part)) ||
    !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(String(repoId || '')) ||
    String(repoId || '').split('/').some(part => part === '.' || part === '..')
  ) {
    throw new Error('无效的 GGUF 下载路径或仓库');
  }

  const targetPath = path.join(root, ...parts);
  const tempPath = `${targetPath}.downloading`;
  const metadataPath = `${tempPath}.json`;
  for (const filePath of [targetPath, tempPath, metadataPath]) {
    assertSafeTargetPath(root, filePath);
  }

  const cleanEndpoint = String(endpoint || '').replace(/\/+$/, '');
  let endpointUrl;
  try {
    endpointUrl = new URL(cleanEndpoint);
  } catch {
    throw new Error('无效的下载镜像地址');
  }
  if (
    (endpointUrl.protocol !== 'http:' && endpointUrl.protocol !== 'https:') ||
    !endpointUrl.hostname ||
    endpointUrl.username ||
    endpointUrl.password ||
    endpointUrl.search ||
    endpointUrl.hash
  ) {
    throw new Error('无效的下载镜像地址');
  }
  if (token && endpointUrl.protocol !== 'https:') {
    throw new Error('使用 HF Token 时，镜像地址必须采用 HTTPS');
  }

  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const encodedFile = parts.map(segment => encodeURIComponent(segment)).join('/');
  const url = `${cleanEndpoint}/${repoId}/resolve/main/${encodedFile}`;
  const headers = { 'User-Agent': 'LlamaManage-Downloader/1.0' };
  if (token) headers.Authorization = `Bearer ${token}`;

  let downloadedBytes;
  try {
    downloadedBytes = fs.statSync(tempPath).size;
  } catch {
    downloadedBytes = 0;
  }

  let previous = {};
  let previousTotalBytes = null;
  if (downloadedBytes > 0) {
    try {
      previous = JSON.parse(fs.readFileSync(metadataPath, 'utf8'));
    } catch {
      previous = {};
    }
    previousTotalBytes =
      typeof previous?.totalBytes === 'number' && Number.isSafeInteger(previous.totalBytes) && previous.totalBytes > 0
        ? previous.totalBytes
        : null;
    const sameLogicalTarget =
      (previous?.repoId === repoId && previous?.filename === filename) ||
      previous?.url === url;
    const validOffset = previousTotalBytes === null || downloadedBytes <= previousTotalBytes;
    if (
      previous &&
      typeof previous === 'object' &&
      sameLogicalTarget &&
      strongEtag(previous.etag) &&
      validOffset
    ) {
      headers.Range = `bytes=${downloadedBytes}-`;
      headers['If-Range'] = previous.etag;
    }
  }

  const startTime = Date.now();
  try {
    let { response, finalUrl } = await openWithRedirects(url, headers, fetchImpl);

    if (response.status === 416 && 'Range' in headers) {
      const contentRange416 = response.headers.get('content-range') || '';
      const etag416 = response.headers.get('etag');
      await cancelResponse(response);
      if (
        previousTotalBytes !== null &&
        downloadedBytes === previousTotalBytes &&
        contentRange416 === `bytes */${previousTotalBytes}` &&
        etag416 === previous.etag
      ) {
        const totalFormatted = formatBytes(downloadedBytes);
        emit({
          type: 'start',
          total_bytes: downloadedBytes,
          total_formatted: totalFormatted,
          downloaded: downloadedBytes,
          downloaded_formatted: totalFormatted,
          resume: true
        });
        fs.renameSync(tempPath, targetPath);
        removePartialFiles(emit, metadataPath);
        const duration = Math.round(((Date.now() - startTime) / 1000) * 100) / 100;
        emit({
          type: 'completed',
          file_path: targetPath,
          file_size: downloadedBytes,
          file_size_formatted: totalFormatted,
          duration
        });
        return true;
      }
      delete headers.Range;
      delete headers['If-Range'];
      downloadedBytes = 0;
      ({ response, finalUrl } = await openWithRedirects(url, headers, fetchImpl));
    }

    if (response.status === 206 && 'Range' in headers) {
      const contentRange = response.headers.get('content-range') || '';
      const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(contentRange);
      const totalMismatch = match && previousTotalBytes !== null && Number(match[3]) !== previousTotalBytes;
      if (response.headers.get('etag') !== previous.etag || totalMismatch) {
        await cancelResponse(response);
        delete headers.Range;
        delete headers['If-Range'];
        downloadedBytes = 0;
        ({ response, finalUrl } = await openWithRedirects(url, headers, fetchImpl));
      }
    }

    const status = response.status;
    const contentLengthHeader = response.headers.get('content-length');
    let totalBytes = null;
    if (status === 206) {
      const contentRange = response.headers.get('content-range') || '';
      const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(contentRange);
      if (
        !('Range' in headers) ||
        !match ||
        Number(match[1]) !== downloadedBytes ||
        Number(match[2]) !== Number(match[3]) - 1
      ) {
        await cancelResponse(response);
        throw new Error('镜像返回了不匹配的下载范围');
      }
      totalBytes = Number(match[3]);
    } else if (status === 200) {
      downloadedBytes = 0;
      totalBytes = contentLengthHeader !== null && /^\d+$/.test(contentLengthHeader)
        ? Number(contentLengthHeader)
        : null;
    } else {
      await cancelResponse(response);
      throw new Error(`镜像返回了意外状态码: ${status}`);
    }

    const totalFormatted = totalBytes !== null ? formatBytes(totalBytes) : '未知';
    emit({
      type: 'start',
      total_bytes: totalBytes,
      total_formatted: totalFormatted,
      downloaded: downloadedBytes,
      downloaded_formatted: formatBytes(downloadedBytes),
      resume: status === 206
    });

    const fd = fs.openSync(tempPath, downloadedBytes > 0 ? 'a' : 'w');
    try {
      if (
        status === 200 ||
        (status === 206 && (previous.repoId !== repoId || previous.filename !== filename || previousTotalBytes === null))
      ) {
        // 200 时临时文件已截断；206 时已通过强 ETag 与总大小校验，可安全补全旧版断点元数据。
        fs.writeFileSync(
          metadataPath,
          JSON.stringify({
            repoId,
            filename,
            url,
            etag: response.headers.get('etag'),
            totalBytes,
            resource: resourceId(finalUrl)
          }),
          'utf8'
        );
      }

      if (!response.body) {
        throw new Error('镜像响应体为空');
      }

      let lastTime = Date.now();
      let lastBytes = downloadedBytes;
      const reader = response.body.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;
          fs.writeSync(fd, value);
          downloadedBytes += value.byteLength;
          const now = Date.now();
          if (now - lastTime >= PROGRESS_INTERVAL_MS) {
            const elapsedSec = (now - lastTime) / 1000;
            const speed = (downloadedBytes - lastBytes) / elapsedSec;
            emit({
              type: 'progress',
              downloaded: downloadedBytes,
              downloaded_formatted: formatBytes(downloadedBytes),
              total: totalBytes,
              total_formatted: totalFormatted,
              percent: totalBytes ? Math.round((downloadedBytes / totalBytes) * 10000) / 100 : 0,
              speed: formatSpeed(speed),
              eta_seconds: totalBytes && speed > 0 ? Math.trunc((totalBytes - downloadedBytes) / speed) : 0
            });
            lastTime = now;
            lastBytes = downloadedBytes;
          }
        }
      } finally {
        reader.releaseLock();
      }
    } finally {
      fs.closeSync(fd);
    }

    if (!downloadedBytes || (totalBytes !== null && downloadedBytes !== totalBytes)) {
      throw new Error('下载文件为空或大小与镜像响应不一致');
    }

    fs.renameSync(tempPath, targetPath);
    removePartialFiles(emit, metadataPath);
    const duration = Math.round(((Date.now() - startTime) / 1000) * 100) / 100;
    emit({
      type: 'completed',
      file_path: targetPath,
      file_size: downloadedBytes,
      file_size_formatted: formatBytes(downloadedBytes),
      duration
    });
    return true;
  } catch (err) {
    emit({ type: 'error', message: `下载失败: ${err.message}` });
    return false;
  }
}

function parseCliArgs(argv) {
  const parsed = { endpoint: 'https://hf-mirror.com', token: null, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      parsed.help = true;
      continue;
    }
    const eqIdx = arg.indexOf('=');
    const flag = eqIdx >= 0 ? arg.slice(0, eqIdx) : arg;
    const value = eqIdx >= 0 ? arg.slice(eqIdx + 1) : argv[++i];
    if (flag === '--repo_id') parsed.repoId = value;
    else if (flag === '--filename') parsed.filename = value;
    else if (flag === '--local_dir') parsed.localDir = value;
    else if (flag === '--endpoint') parsed.endpoint = value;
    else if (flag === '--token') parsed.token = value;
  }
  return parsed;
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.help) {
    console.log('Usage: node downloadWorker.mjs --repo_id=<owner/repo> --filename=<file.gguf> --local_dir=<dir> [--endpoint=<url>] [--token=<token>]');
    return;
  }
  if (!args.repoId || !args.filename || !args.localDir) {
    defaultEmit({ type: 'error', message: '缺少必要参数: --repo_id, --filename, --local_dir' });
    process.exitCode = 1;
    return;
  }

  defaultEmit({
    type: 'init',
    repo_id: args.repoId,
    filename: args.filename,
    local_dir: args.localDir,
    endpoint: args.endpoint
  });

  const envToken = process.env.LLAMA_DOWNLOAD_TOKEN || '';
  delete process.env.LLAMA_DOWNLOAD_TOKEN;
  const token = args.token !== null ? args.token : (envToken || null);

  try {
    const ok = await downloadStream(args.repoId, args.filename, args.localDir, args.endpoint, token);
    if (!ok) process.exitCode = 1;
  } catch (err) {
    defaultEmit({ type: 'error', message: err.message });
    process.exitCode = 1;
  }
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  main();
}
