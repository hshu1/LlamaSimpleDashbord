import fs from 'fs';
import path from 'path';
import os from 'os';
import { spawn } from 'child_process';
import { getAllBookmarks, getAllModelMetadata, getDefaultBookmarks, getRecommendedModelParams } from './db.js';

/**
 * 格式化字节大小为人类可读字符串
 */
export function formatBytes(bytes, decimals = 2) {
  const count = Number(bytes);
  if (!Number.isFinite(count) || count <= 0) return '0 B';
  const k = 1024;
  const dm = Math.max(0, Math.min(100, Number(decimals) || 0));
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const i = Math.min(sizes.length - 1, Math.max(0, Math.floor(Math.log(count) / Math.log(k))));
  return parseFloat((count / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
}

/**
 * 从文件名解析模型特征（量化等级、参数量、模型家族）
 */
export function parseModelMetadata(filename) {
  // 量化级别正则
  const quantMatch = filename.match(/(?:[-_.])(Q[0-9]_[KMA0-9_]+|IQ[0-9]_[A-Z0-9_]+|BF16|F16|F32|Q4_0|Q4_1|Q5_0|Q5_1|Q8_0)(?:[-_.]|$)/i);
  const quant = quantMatch ? quantMatch[1].toUpperCase() : '未知量化';

  // 参数量正则
  const paramMatch = filename.match(/(?:[-_.])([0-9]+(?:\.[0-9]+)?B)(?:[-_.]|$)/i);
  const params = paramMatch ? paramMatch[1].toUpperCase() : '';

  // 模型系列识别
  let family = 'LLM';
  const lower = filename.toLowerCase();
  if (lower.includes('qwen')) family = 'Qwen';
  else if (lower.includes('deepseek')) family = 'DeepSeek';
  else if (lower.includes('llama')) family = 'Llama';
  else if (lower.includes('mistral') || lower.includes('mixtral')) family = 'Mistral';
  else if (lower.includes('gemma')) family = 'Gemma';
  else if (lower.includes('phi')) family = 'Phi';
  else if (lower.includes('minicpm')) family = 'MiniCPM';
  else if (lower.includes('glm') || lower.includes('chatglm')) family = 'GLM';

  return { quant, params, family };
}

const ggufMetaCache = new Map();
const GGUF_FIXED_SIZES = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 };
const ENCODER_ONLY_ARCHS = new Set(['bert', 'nomic-bert', 'jina-bert-v2', 'roberta', 'xlm-roberta', 'neo-bert', 'modern-bert']);

/**
 * 轻量读取 GGUF 文件头元数据（仅跳过词表数组，耗时 <1ms，按 mtime/size 缓存）
 */
export function readGgufMetadata(filePath, stats = null) {
  try {
    const fileStats = stats || fs.statSync(filePath);
    const cacheKey = `${filePath}|${fileStats.size}|${fileStats.mtimeMs}`;
    if (ggufMetaCache.has(cacheKey)) {
      return ggufMetaCache.get(cacheKey);
    }

    const fd = fs.openSync(filePath, 'r');
    try {
      const size = fileStats.size;
      let pos = 0;
      const readBuf = (n) => {
        if (n < 0 || pos + n > size) throw new Error('EOF');
        const b = Buffer.allocUnsafe(n);
        const r = fs.readSync(fd, b, 0, n, pos);
        if (r < n) throw new Error('EOF');
        pos += n;
        return b;
      };
      const readU32 = () => readBuf(4).readUInt32LE(0);
      const readI32 = () => readBuf(4).readInt32LE(0);
      const readF32 = () => readBuf(4).readFloatLE(0);
      const readU64 = () => {
        const val = readBuf(8).readBigUInt64LE(0);
        if (val > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('OVERFLOW');
        return Number(val);
      };
      const readStr = (maxLen = 512) => {
        const len = readU64();
        if (len > maxLen) {
          pos += len;
          return null;
        }
        return readBuf(len).toString('utf8');
      };
      const skipVal = (t, depth = 0) => {
        if (depth > 4) throw new Error('DEPTH');
        if (t in GGUF_FIXED_SIZES) { pos += GGUF_FIXED_SIZES[t]; return; }
        if (t === 8) { const len = readU64(); pos += len; return; }
        if (t === 9) {
          const et = readU32();
          const cnt = readU64();
          if (et in GGUF_FIXED_SIZES) { pos += cnt * GGUF_FIXED_SIZES[et]; return; }
          if (cnt > 2048) throw new Error('LARGE_ARRAY');
          for (let j = 0; j < cnt; j++) skipVal(et, depth + 1);
          return;
        }
        throw new Error('UNKNOWN_TYPE');
      };

      if (size < 24 || readBuf(4).toString('ascii') !== 'GGUF') return null;
      const version = readU32();
      if (version < 2 || version > 10) return null;
      readU64(); // tensorCount
      const kvCount = Math.min(readU64(), 4096);

      const raw = {};
      for (let i = 0; i < kvCount; i++) {
        const key = readStr(256);
        const type = readU32();
        if (!key) {
          skipVal(type);
          continue;
        }
        if (key === 'tokenizer.ggml.tokens' || key === 'tokenizer.ggml.merges') {
          break;
        }
        const want = /^(general\.(architecture|name|type)|.*\.(context_length|block_count|attention\.head_count|attention\.head_count_kv|attention\.key_length|attention\.value_length|pooling_type|ssm\.state_size|recurrent))$/.test(key);
        if (want) {
          if (type === 4) raw[key] = readU32();
          else if (type === 5) raw[key] = readI32();
          else if (type === 6) raw[key] = readF32();
          else if (type === 7) raw[key] = readBuf(1).readUInt8(0) !== 0;
          else if (type === 8) raw[key] = readStr(512);
          else if (type === 10) raw[key] = readU64();
          else skipVal(type);
        } else {
          try {
            skipVal(type);
          } catch {
            break;
          }
        }
      }

      const arch = typeof raw['general.architecture'] === 'string' ? raw['general.architecture'].toLowerCase() : '';
      const pickArchNum = (suffix) => {
        if (arch && Number.isFinite(raw[`${arch}.${suffix}`])) return raw[`${arch}.${suffix}`];
        const found = Object.entries(raw).find(([k, v]) => k.endsWith(`.${suffix}`) && Number.isFinite(v));
        return found ? found[1] : null;
      };

      const ggufMeta = {
        architecture: arch || null,
        contextLength: pickArchNum('context_length'),
        blockCount: pickArchNum('block_count'),
        headCount: pickArchNum('attention.head_count'),
        kvHeadCount: pickArchNum('attention.head_count_kv'),
        headDim: pickArchNum('attention.key_length') || pickArchNum('attention.value_length'),
        poolingType: pickArchNum('pooling_type'),
        hasSsm: Boolean(
          pickArchNum('ssm.state_size') ||
          Object.keys(raw).some(k => k.endsWith('.recurrent'))
        )
      };

      if (ggufMetaCache.size > 512) ggufMetaCache.clear();
      ggufMetaCache.set(cacheKey, ggufMeta);
      return ggufMeta;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

/**
 * 扫描指定目录下的所有 GGUF 模型文件
 */
export async function getLocalModels(modelsDir) {
  try {
    if (!fs.existsSync(modelsDir)) {
      return { success: true, models: [], totalSize: 0, totalSizeBytes: 0, modelsDir };
    }

    const models = [];
    let totalSizeBytes = 0;
    const metadataMap = getAllModelMetadata();
    const repoNameByFile = new Map();
    const bookmarkByFile = new Map();
    const lookupKey = (name = '') => {
      const clean = String(name).replaceAll('\\', '/').trim();
      return process.platform === 'win32' ? clean.toLowerCase() : clean;
    };
    const registerBookmark = (item) => {
      if (!item?.filename) return;
      const key = lookupKey(item.filename);
      if (item.repoId) repoNameByFile.set(key, item.repoId);
      bookmarkByFile.set(key, item);
    };
    try {
      for (const item of getDefaultBookmarks()) registerBookmark(item);
    } catch {}
    try {
      for (const item of getAllBookmarks()) registerBookmark(item);
    } catch {}
    const resolveDefaultName = (filename) => {
      const key = lookupKey(filename);
      return repoNameByFile.get(key) || repoNameByFile.get(path.posix.basename(key)) || '';
    };
    const resolveBookmark = (filename) => {
      const key = lookupKey(filename);
      return bookmarkByFile.get(key) || bookmarkByFile.get(path.posix.basename(key)) || null;
    };
    const root = path.resolve(modelsDir);
    const directories = [''];

    while (directories.length) {
      const directory = directories.pop();
      let entries;
      try {
        entries = await fs.promises.readdir(path.join(root, directory), { withFileTypes: true });
      } catch (err) {
        if (!directory || !['EACCES', 'EPERM', 'ENOENT'].includes(err.code)) throw err;
        continue;
      }
      for (const entry of entries) {
        const filename = directory ? `${directory}/${entry.name}` : entry.name;
        if (entry.isDirectory() && entry.name !== '.cache') {
          directories.push(filename);
        }
        if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.gguf')) continue;
        const fullPath = path.join(root, filename);
        try {
          const stats = await fs.promises.stat(fullPath);
          totalSizeBytes += stats.size;
          const { quant, params, family } = parseModelMetadata(entry.name);
          const meta = metadataMap[filename] || {};
          const ggufMeta = readGgufMetadata(fullPath, stats);

          // 优先使用 GGUF 头部的 architecture / pooling_type 判断模型类型，缺失时回退文件名识别
          const isMmprojModel = ggufMeta?.architecture === 'clip' || /mmproj/i.test(entry.name);
          const isRerankModel = !isMmprojModel && (ggufMeta?.poolingType === 4 || (ggufMeta?.poolingType == null && /rerank/i.test(entry.name)));
          const isEmbeddingModel = !isMmprojModel && !isRerankModel && (
            (ggufMeta?.poolingType >= 1 && ggufMeta?.poolingType <= 3) ||
            (ggufMeta?.architecture && ENCODER_ONLY_ARCHS.has(ggufMeta.architecture)) ||
            (ggufMeta?.poolingType == null && /embed|bge/i.test(entry.name))
          );

          const bm = resolveBookmark(filename);
          const supportsVision = Boolean(bm?.supportsVision);
          const mmprojFilename = bm?.mmprojFilename || '';

          models.push({
            filename,
            fullPath: fullPath,
            sizeBytes: stats.size,
            sizeFormatted: formatBytes(stats.size),
            modifiedTime: stats.mtime.toISOString(),
            quant,
            params,
            family,
            customName: meta.customName || '',
            defaultName: resolveDefaultName(filename),
            apiAlias: meta.apiAlias || '',
            description: meta.description || '',
            isHidden: meta.isHidden === true,
            isBroken: meta.isBroken === true,
            tags: meta.tags || [],
            launchParams: meta.launchParams || null,
            recommendedParams: getRecommendedModelParams(filename),
            ggufMeta,
            isMmprojModel,
            isRerankModel,
            isEmbeddingModel,
            supportsVision,
            mmprojFilename
          });
        } catch (e) {
          console.error(`Error getting stats for ${filename}:`, e);
        }
      }
    }

    // 按修改时间倒序排列
    models.sort((a, b) => new Date(b.modifiedTime) - new Date(a.modifiedTime));

    return {
      success: true,
      models,
      count: models.length,
      totalSizeBytes,
      totalSizeFormatted: formatBytes(totalSizeBytes),
      modelsDir
    };
  } catch (error) {
    console.error('Error scanning models directory:', error);
    return {
      success: false,
      error: error.message,
      models: [],
      count: 0
    };
  }
}

export function localModelFilename(modelsDir, filename) {
  if (typeof filename !== 'string' || !filename.trim()) {
    throw Object.assign(new Error('请指定有效的模型文件名'), { statusCode: 400 });
  }
  const root = path.resolve(modelsDir);
  const relative = path.relative(root, path.resolve(root, filename));
  if (!relative || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative) || !relative.toLowerCase().endsWith('.gguf')) {
    throw Object.assign(new Error('模型文件必须位于模型目录内'), { statusCode: 400 });
  }
  return relative.split(path.sep).join('/');
}

/**
 * 删除模型文件
 */
export async function deleteModelFile(modelsDir, filename) {
  const safeFilename = localModelFilename(modelsDir, filename);
  const targetPath = path.join(modelsDir, safeFilename);

  if (!fs.existsSync(targetPath)) {
    throw new Error('模型文件不存在');
  }

  localModelFilename(await fs.promises.realpath(modelsDir), await fs.promises.realpath(targetPath));

  await fs.promises.unlink(targetPath);
  return { success: true, message: `模型 ${safeFilename} 已删除` };
}

/**
 * 校验并规范化允许打开的路径（限制在模型存储目录及其子路径内）
 */
export function resolveAllowedOpenPath(modelsDir, rawPath) {
  if (!modelsDir || typeof modelsDir !== 'string') {
    throw Object.assign(new Error('未配置有效的模型存储目录'), { statusCode: 400 });
  }
  const cleanedRoot = modelsDir.replace(/^[\s'"]+|[\s'"]+$/g, '');
  if (!cleanedRoot) {
    throw Object.assign(new Error('未配置有效的模型存储目录'), { statusCode: 400 });
  }
  if (/^[\\/]{2}/.test(cleanedRoot)) {
    throw Object.assign(new Error('不支持打开网络共享路径'), { statusCode: 400 });
  }
  const root = path.resolve(cleanedRoot);
  if (rawPath === undefined || rawPath === null || rawPath === '') {
    return { target: root, isRoot: true };
  }
  if (typeof rawPath !== 'string') {
    throw Object.assign(new Error('未指定有效路径'), { statusCode: 400 });
  }
  const cleaned = rawPath.replace(/^[\s'"]+|[\s'"]+$/g, '');
  if (!cleaned) {
    throw Object.assign(new Error('未指定有效路径'), { statusCode: 400 });
  }
  if (/^[\\/]{2}/.test(cleaned)) {
    throw Object.assign(new Error('不支持打开网络共享路径'), { statusCode: 400 });
  }
  const target = path.resolve(root, cleaned);
  const relative = path.relative(root, target);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw Object.assign(new Error('仅允许打开模型存储目录及其子路径'), { statusCode: 400 });
  }
  if (fs.existsSync(target) && fs.existsSync(root)) {
    const realRoot = fs.realpathSync(root);
    const realTarget = fs.realpathSync(target);
    const realRelative = path.relative(realRoot, realTarget);
    if (realRelative === '..' || realRelative.startsWith(`..${path.sep}`) || path.isAbsolute(realRelative)) {
      throw Object.assign(new Error('仅允许打开模型存储目录及其子路径'), { statusCode: 400 });
    }
    return { target: realTarget, isRoot: realRelative === '' };
  }
  return { target, isRoot: relative === '' };
}

/**
 * 在系统资源管理器中打开目录或高亮定位文件
 */
export function openInExplorer(rawPath, { allowCreate = false, preValidated = false } = {}) {
  return new Promise((resolve, reject) => {
    if (!rawPath || typeof rawPath !== 'string') {
      return reject(Object.assign(new Error('未指定有效路径'), { statusCode: 400 }));
    }

    const target = preValidated
      ? rawPath
      : path.resolve(rawPath.replace(/^[\s'"]+|[\s'"]+$/g, ''));

    if (!fs.existsSync(target)) {
      if (allowCreate && !path.extname(target)) {
        try {
          fs.mkdirSync(target, { recursive: true });
        } catch (e) {
          return reject(new Error(`路径不存在且创建失败: ${target}`));
        }
      } else {
        return reject(Object.assign(new Error(`目标路径不存在: ${target}`), { statusCode: 404 }));
      }
    }

    const stats = fs.statSync(target);
    let command;
    let args;
    if (process.platform === 'win32') {
      command = 'explorer.exe';
      args = stats.isDirectory() ? [target] : ['/select,', target];
    } else if (process.platform === 'darwin') {
      command = 'open';
      args = stats.isDirectory() ? [target] : ['-R', target];
    } else {
      command = 'xdg-open';
      args = [target];
    }

    const opener = spawn(command, args, { windowsHide: false, stdio: 'ignore' });
    opener.once('error', reject);
    opener.once('spawn', () => {
      opener.unref();
      resolve({ success: true, path: target });
    });
  });
}

/**
 * 解析有效的基础目录（如果传入的路径有效且存在，则取该目录或文件所在目录；否则默认返回系统“我的文档”目录）
 */
export function resolveInitialDir(rawPath) {
  try {
    if (rawPath && typeof rawPath === 'string') {
      const cleanPath = rawPath.trim().replace(/^['"]+|['"]+$/g, '');
      if (cleanPath && fs.existsSync(cleanPath)) {
        const stat = fs.statSync(cleanPath);
        if (stat.isDirectory()) {
          return cleanPath;
        } else {
          return path.dirname(cleanPath);
        }
      }
    }
  } catch (e) {}

  // 默认回退到系统“我的文档”目录
  const docDir = path.join(os.homedir(), 'Documents');
  if (fs.existsSync(docDir)) {
    return docDir;
  }
  return os.homedir();
}

/**
 * 获取本地磁盘与目录树节点信息（供前端在网页内部可视化浏览与选择）
 */
export async function browseFilesystem(targetPath = '') {
  try {
    if (!targetPath && process.platform === 'win32') {
      const drives = Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ', letter => `${letter}:\\`);
      return {
        success: true,
        isRoot: true,
        currentPath: '',
        parentPath: '',
        items: drives.filter(drive => fs.existsSync(drive))
          .map(drive => ({ name: drive, path: drive, isDir: true, isDrive: true }))
      };
    }

    let current = path.resolve(resolveInitialDir(targetPath === '__DOCUMENTS__' ? '' : targetPath));

    const stat = await fs.promises.stat(current);
    if (!stat.isDirectory()) {
      current = path.dirname(current);
    }

    const parentPath = path.dirname(current) !== current ? path.dirname(current) : '';
    const entries = await fs.promises.readdir(current, { withFileTypes: true });

    const items = [];
    for (const entry of entries) {
      if (entry.name.startsWith('$') || entry.name.startsWith('System Volume') || entry.name === 'node_modules') continue;
      const full = path.join(current, entry.name);
      const isDir = entry.isDirectory();
      items.push({
        name: entry.name,
        path: full,
        isDir,
        isExe: entry.name.toLowerCase().endsWith('.exe'),
        isGguf: entry.name.toLowerCase().endsWith('.gguf')
      });
    }

    // 目录排在前，文件排在后
    items.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    return {
      success: true,
      currentPath: current,
      parentPath,
      items
    };
  } catch (error) {
    return {
      success: false,
      error: error.message,
      currentPath: targetPath,
      items: []
    };
  }
}
