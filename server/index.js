import { dashboardAccess, publicConfig } from './dashboardAccess.js';
import { inspectCompatibility, checkRouterOptions } from './compatibility.js';
import { configDir } from './paths.js';
import express from 'express';
import { closePicker, requestPicker } from './windowsPicker.js';
import {
  compareBuildTags,
  defaultRuntimeDir,
  ensureEnvironment,
  environmentCandidates,
  extractBuildTag,
  listRecentWindowsBuilds,
  resolveInstallBaseDir,
  verifyServer
} from './environment.js';
import { cudaRuntime, inspectBackend, inspectCudaDriver } from './hardware.js';
import { registerLauncher, stopRegisteredInstance } from './windowsLauncher.js';
import { resolveModelParams } from '../src/utils/launchArgs.js';
import fs from 'fs';
import path from 'path';
import http from 'http';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { validateAlias } from '../src/utils/modelNames.js';
import { llamaManager } from './llamaManager.js';
import { 
  getLocalModels, 
  localModelFilename,
  readGgufMetadata,
  deleteModelFile, 
  openInExplorer, 
  resolveAllowedOpenPath,
  formatBytes,
  browseFilesystem
} from './modelManager.js';
import { hfDownloader, parseHfInput } from './hfDownloader.js';
import { 
  getEffectiveConfig, 
  saveUserConfig, 
  resetToDefaultConfig,
  getEffectivePresets,
  searchForLlamaServer, 
  searchForModelsDir 
} from './configManager.js';
import { 
  transaction,
  getAllBookmarks, 
  saveBookmark, 
  deleteBookmark, 
  updateBookmarkSize,
  resetBookmarksToDefault,
  saveUserPreset,
  deleteUserPreset,
  resetUserPresets,
  saveModelMetadata,
  getAllModelMetadata,
  getModelMetadata,
  getRecommendedModelParams
} from './db.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 5175;

const dashboardHost = '127.0.0.1';
app.use(dashboardAccess);
app.use(express.json());
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed' || err.type === 'entity.too.large') {
    return res.status(err.status).json({ success: false, error: err.status === 413 ? '请求内容过大' : 'JSON 格式错误' });
  }
  next(err);
});

const trustedExecutable = process.env.LLAMA_SERVER_EXECUTABLE;

function checkedExecutable(candidate) {
  const invalid = () => Object.assign(new Error('请选择本机已安装的 llama-server 可执行文件'), { statusCode: 400 });
  if (typeof candidate !== 'string' || !path.isAbsolute(candidate) || /^[\\/]{2}/.test(candidate)) throw invalid();
  let real;
  try {
    real = fs.realpathSync.native(candidate);
    const expected = process.platform === 'win32' ? 'llama-server.exe' : 'llama-server';
    if (path.basename(real).toLowerCase() !== expected || !fs.statSync(real).isFile() ||
        (trustedExecutable && path.relative(fs.realpathSync.native(trustedExecutable), real) !== '')) throw invalid();
  } catch { throw invalid(); }
  return real;
}


const jsonRoute = handler => async (req, res) => {
  try {
    await handler(req, res);
  } catch (err) {
    if (res.destroyed) return;
    if (res.headersSent) res.destroy();
    else res.status(500).json({ success: false, error: err.message });
  }
};

function normalizeRequestedContext(params) {
  if (params == null) return undefined;
  if (typeof params !== 'object' || Array.isArray(params)) throw Object.assign(new Error('无效的模型参数'), { statusCode: 400 });
  if (params.ctxSize === undefined) return params;
  const ctxSize = Number(params.ctxSize);
  if (!['number', 'string'].includes(typeof params.ctxSize) || !Number.isInteger(ctxSize) || ctxSize < 1 || ctxSize > 10000000) {
    throw Object.assign(new Error('上下文窗口需为 1 ~ 10,000,000 之间的正整数'), { statusCode: 400 });
  }
  return { ...params, ctxSize };
}

// 确保配置与默认配置目录存在
if (!fs.existsSync(configDir)) {
  fs.mkdirSync(configDir, { recursive: true });
}
if (!fs.existsSync(path.join(__dirname, 'defaultConfig'))) {
  fs.mkdirSync(path.join(__dirname, 'defaultConfig'), { recursive: true });
}

/**
 * 尝试通过 HEAD 请求获取远程 HuggingFace 文件的真实大小
 */
async function fetchRemoteFileSize(repoId, filename, endpoint = 'https://hf-mirror.com') {
  if (!repoId || !filename) return null;
  try {
    const baseEndpoint = (endpoint || 'https://hf-mirror.com').replace(/\/+$/, '');
    const url = `${baseEndpoint}/${repoId}/resolve/main/${filename.split('/').map(encodeURIComponent).join('/')}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);
    const res = await fetch(url, {
      method: 'HEAD',
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'User-Agent': 'LlamaManage/1.0' }
    });
    clearTimeout(timeout);
    if (res.ok) {
      const contentLength = res.headers.get('content-length');
      if (contentLength) {
        const bytes = parseInt(contentLength, 10);
        if (!isNaN(bytes) && bytes > 0) {
          return formatBytes(bytes);
        }
      }
    }
  } catch (e) {
    // 忽略网络超时或解析错误
  }
  return null;
}

/**
 * 将收藏夹条目与本地磁盘模型自动同步大小
 */
function syncBookmarksWithSize(bookmarks, modelsPath) {
  if (!Array.isArray(bookmarks)) return [];
  for (const bm of bookmarks) {
    if (!bm.filename) continue;
    if (modelsPath) {
      const fullPath = path.join(modelsPath, bm.filename);
      if (fs.existsSync(fullPath)) {
        try {
          const stats = fs.statSync(fullPath);
          const formatted = formatBytes(stats.size);
          if (bm.size !== formatted) {
            bm.size = formatted;
            updateBookmarkSize(bm.filename, formatted);
          }
        } catch (e) {}
      }
    }
  }
  return bookmarks;
}

// ----------------- API 路由 -----------------


function savedTokenFor(config) {
  return endpoint => new URL(endpoint).origin === config.hfTokenOrigin ? config.hfToken : '';
}

// 获取系统配置 (包含 SQLite 个人参数与覆盖状态)
app.get('/api/config', (req, res) => {
  try {
    const { config, overriddenKeys, isCustomized } = getEffectiveConfig();
    // 检查路径有效性
    const exeExists = fs.existsSync(trustedExecutable || config.executablePath);
    const modelsDirExists = fs.existsSync(config.modelsPath);

    const detectedExe = searchForLlamaServer();
    const detectedModels = searchForModelsDir();

    res.json({
      success: true,
      config: publicConfig(config, trustedExecutable),
      isCustomized,
      overriddenKeys,
      detected: {
        executablePath: detectedExe,
        modelsPath: detectedModels
      },
      validation: {
        exeExists,
        modelsDirExists
      }
    });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

// 保存用户个人配置 (写入 SQLite 易变参数，不污染 JSON 初始文件)
app.post('/api/config', (req, res) => {
  try {
    const body = req.body || {};
    if (body.executablePath !== undefined && body.executablePath !== getEffectiveConfig().config.executablePath) {
      checkedExecutable(body.executablePath);
    }
    if (Array.isArray(body)) return res.status(400).json({ success: false, error: '配置必须是对象' });
    const { config, overriddenKeys, isCustomized } = transaction(() => saveUserConfig(body));
    res.json({ 
      success: true, 
      message: '个人配置已成功保存至 SQLite 存储', 
      config: publicConfig(config, trustedExecutable),
      isCustomized,
      overriddenKeys
    });
  } catch (e) {
    res.status(e.statusCode || 400).json({ success: false, error: e.message });
  }
});

// 一键恢复出厂默认初始化配置 (清空 SQLite 个人参数，回退为 JSON 初始化参数)
app.post('/api/config/reset', (req, res) => {
  try {
    const { config } = resetToDefaultConfig();
    res.json({ 
      success: true, 
      message: '已恢复出厂默认初始化配置 (JSON)', 
      config: publicConfig(config, trustedExecutable)
    });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

// ----------------- 预设方案 API -----------------

// 获取有效预设方案列表 (支持按模型过滤)
app.get('/api/presets', (req, res) => {
  try {
    const model = req.query.model || null;
    const presets = getEffectivePresets(model);
    res.json({ success: true, presets });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

// 保存或更新用户自定义预设方案 (UPSERT)
app.post('/api/presets', (req, res) => {
  try {
    const presetData = req.body;
    if (typeof presetData?.name !== 'string' || !presetData.name.trim()) {
      return res.status(400).json({ success: false, error: '预设方案名称不能为空' });
    }

    const saved = saveUserPreset(presetData);
    const model = req.body.modelFilename || req.query.model || null;
    const presets = getEffectivePresets(model);

    res.json({
      success: true,
      message: '预设方案已成功保存',
      preset: saved,
      presets
    });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

// 删除用户自定义预设
app.delete('/api/presets/:id', (req, res) => {
  try {
    const id = req.params.id;
    const deleted = deleteUserPreset(id);
    if (!deleted) {
      return res.status(400).json({ success: false, error: '删除失败或系统内置预设受保护无法删除' });
    }
    const model = req.query.model || null;
    const presets = getEffectivePresets(model);
    res.json({
      success: true,
      message: '预设方案已成功删除',
      presets
    });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

// 一键恢复出厂默认预设方案与自定义方案多选清理
app.post('/api/presets/reset', (req, res) => {
  try {
    const { deleteCustomIds = [], resetAllCustom = false } = req.body || {};
    
    if (resetAllCustom) {
      resetUserPresets();
    } else if (Array.isArray(deleteCustomIds) && deleteCustomIds.length > 0) {
      for (const id of deleteCustomIds) {
        deleteUserPreset(id);
      }
    }

    const model = req.query.model || null;
    const presets = getEffectivePresets(model);
    res.json({
      success: true,
      message: '已完成预设方案重置与清理',
      presets
    });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

// 一键自动扫描与探测系统路径 (支持 GET 和 POST)
const handleDetectPaths = (req, res) => {
  try {
    const detectedExe = searchForLlamaServer();
    const detectedModels = searchForModelsDir();

    const exeExists = fs.existsSync(detectedExe);
    const modelsDirExists = fs.existsSync(detectedModels);

    res.json({
      success: true,
      detected: {
        executablePath: detectedExe,
        modelsPath: detectedModels
      },
      validation: {
        exeExists,
        modelsDirExists
      }
    });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
};

let environment = { state: 'idle' };
const shutdownSignal = new AbortController();
let environmentTask;
let probeId = 0;
let deviceProbe;

app.get('/api/environment', (req, res) => res.json(environment));
app.post(['/api/environment', '/api/environment/check'], (req, res) => runEnvironmentCheck(req, res, false));
app.post('/api/environment/install', (req, res) => runEnvironmentCheck(req, res, true));
app.post('/api/environment/updates', jsonRoute(async (req, res) => {
  if (process.platform !== 'win32' || !['x64', 'arm64'].includes(process.arch)) {
    return res.status(400).json({ error: '检查更新与一键下载仅支持 Windows x64 和 ARM64' });
  }
  const requested = req.body?.executablePath;
  if (requested !== undefined && typeof requested !== 'string') {
    return res.status(400).json({ error: '请选择本机 llama-server 的完整路径' });
  }
  const { config } = getEffectiveConfig();
  const effectiveExe = (trustedExecutable || (requested !== undefined ? requested : config.executablePath) || '').trim();
  const targetBaseDir = resolveInstallBaseDir(effectiveExe);
  const usesDefaultDir = path.resolve(targetBaseDir) === path.resolve(defaultRuntimeDir);

  const hardwareTask = inspectCudaDriver(shutdownSignal.signal);
  const localCheckTask = (async () => {
    if (!effectiveExe || !fs.existsSync(effectiveExe)) return [null, null];
    try {
      const checked = checkedExecutable(effectiveExe);
      return await Promise.all([
        verifyServer(checked, shutdownSignal.signal),
        cudaRuntime(path.dirname(checked), shutdownSignal.signal).catch(() => null)
      ]);
    } catch {
      return [null, null];
    }
  })();

  const [[[currentVersion, currentRuntime], hardware], builds] = await Promise.all([
    Promise.all([localCheckTask, hardwareTask]),
    listRecentWindowsBuilds(process.arch, hardwareTask.then(h => h.cuda), 5, () => {}, shutdownSignal.signal)
  ]);
  const currentTag = extractBuildTag(currentVersion, effectiveExe);
  const latestTag = builds[0]?.tag || null;
  const hasUpdate = Boolean(latestTag && (!currentTag || compareBuildTags(latestTag, currentTag) > 0));

  res.json({
    success: true,
    currentTag,
    currentVersion,
    currentRuntime,
    latestTag,
    hasUpdate,
    targetBaseDir,
    usesDefaultDir,
    pinned: !!trustedExecutable,
    hardware,
    releases: builds.map(item => ({
      tag: item.tag,
      cuda: item.cuda,
      label: item.label,
      publishedAt: item.publishedAt || null,
      dirName: item.dirName,
      targetDir: path.join(targetBaseDir, item.dirName),
      isCurrent: Boolean(currentTag && item.tag && item.tag.toLowerCase() === currentTag.toLowerCase()),
      variants: (item.variants || []).map(v => ({
        ...v,
        targetDir: path.join(targetBaseDir, v.dirName),
        isCurrent: Boolean(
          currentTag && item.tag && item.tag.toLowerCase() === currentTag.toLowerCase() &&
          currentRuntime && v.label.toLowerCase() === currentRuntime.toLowerCase()
        )
      })),
      reason: item.reason
    }))
  });
}));

function runEnvironmentCheck(req, res, install) {
  if (!req.is('application/json')) return res.status(415).json({ error: '需要 JSON 请求' });
  const requested = req.body?.executablePath;
  const rawTag = req.body?.tag;
  const rawCuda = req.body?.cuda;
  const tag = typeof rawTag === 'string' && rawTag.trim() ? rawTag.trim() : null;
  const cuda = typeof rawCuda === 'string' && rawCuda.trim() ? rawCuda.trim() : 'auto';
  if (requested !== undefined && typeof requested !== 'string') {
    return res.status(400).json({ error: '请选择本机 llama-server 的完整路径' });
  }
  if (tag && !/^b\d+$/i.test(tag)) {
    return res.status(400).json({ error: '无效的版本号格式，应为类似 b13739 的发布标签' });
  }
  if (cuda && !/^(auto|cpu|\d+\.\d+)$/i.test(cuda)) {
    return res.status(400).json({ error: '无效的运行版本参数，应为 auto、cpu 或类似 12.4 的 CUDA 版本号' });
  }
  if (requested && trustedExecutable && path.relative(trustedExecutable, requested)) {
    return res.status(400).json({ error: '当前服务已通过 LLAMA_SERVER_EXECUTABLE 固定程序路径，无法检测其他版本' });
  }
  if (environment.state === 'running') {
    if (environment.requested !== requested || environment.installing !== install || environment.tag !== tag || environment.cuda !== cuda) {
      return res.status(409).json({ error: '另一项环境检测或安装正在进行，请稍后重试' });
    }
    return res.json(environment);
  }
  deviceProbe?.abort();
  const { config } = getEffectiveConfig();
  const details = { installing: install, requested, tag, cuda };
  const report = (message, percent, update) => {
    Object.assign(details, update);
    environment = { state: 'running', message, percent, ...details };
  };
  report(install && tag ? `正在准备下载版本 ${tag}…` : '正在检测 llama-server…');
  res.status(202).json(environment);
  const installBaseDir = install
    ? resolveInstallBaseDir(requested !== undefined ? requested : config.executablePath)
    : null;
  environmentTask = ensureEnvironment({
    signal: shutdownSignal.signal,
    install,
    tag,
    cuda,
    installBaseDir,
    candidates: environmentCandidates(trustedExecutable || requested, config.executablePath, searchForLlamaServer),
    pinned: !!trustedExecutable,
    check: checkedExecutable,
    report
  }).then(async result => {
    if (result.state === 'missing' || result.state === 'error') {
      environment = { ...result, requested };
      return;
    }
    const executablePath = checkedExecutable(result.executablePath);
    const compatibility = await inspectCompatibility(executablePath, shutdownSignal.signal, true);
    if ((result.installed || requested === undefined) && !trustedExecutable && executablePath !== config.executablePath) {
      const latest = getEffectiveConfig().config.executablePath;
      if (latest !== config.executablePath && latest !== executablePath) throw new Error('检测期间路径已更改，请重新检测');
      saveUserConfig({ executablePath });
    }
    const ready = { state: 'ready', ...result, compatibility,
      buildTag: extractBuildTag(result.version, executablePath), requested, probeId: ++probeId };
    environment = ready;
    deviceProbe = new AbortController();
    const signal = AbortSignal.any([shutdownSignal.signal, deviceProbe.signal]);
    return inspectBackend(executablePath, signal, result.backend.runtime)
      .catch(() => ({ ...result.backend, pending: false, verified: false }))
      .then(backend => {
        if (environment === ready) environment = { ...ready, backend };
      });
  }).catch(err => { environment = { state: 'error', message: err.message, ...details }; });
}

app.get('/api/config/detect-paths', handleDetectPaths);
app.post('/api/config/detect-paths', handleDetectPaths);

// 获取本地模型列表
app.get('/api/models', jsonRoute(async (req, res) => {
  const { config } = getEffectiveConfig();
  const modelsDir = req.query.dir || config.modelsPath;
  const result = await getLocalModels(modelsDir);
  res.json(result);
}));

// 删除本地模型
app.delete('/api/models/:filename', async (req, res) => {
  try {
    const { config } = getEffectiveConfig();
    const result = await deleteModelFile(config.modelsPath, req.params.filename);
    res.json(result);
  } catch (e) {
    res.status(400).json({ success: false, error: e.message });
  }
});

// 更新模型元数据（隐藏状态、标记失效、别名备注等）
app.post('/api/models/meta', async (req, res) => {
  try {
    const { filename, isHidden, isBroken, customName, description, tags, launchParams: requested } = req.body || {};
    if (typeof filename !== 'string' || !filename.trim()) {
      return res.status(400).json({ success: false, error: '请指定模型文件名' });
    }
    // 省略保留已有参数，显式 null 才清除。
    const launchParams = requested === null ? null : normalizeRequestedContext(requested);
    const { config } = getEffectiveConfig();
    const { apiAlias } = req.body;
    if (customName !== undefined && (typeof customName !== 'string' || customName.trim().length > 128)) {
      return res.status(400).json({ error: '显示名称最多 128 个字符' });
    }
    if (apiAlias !== undefined) {
      if (typeof apiAlias !== 'string') return res.status(400).json({ error: 'API 别名格式不正确' });
      const { models } = await getLocalModels(config.modelsPath);
      if (!models?.some(m => m.filename === filename)) return res.status(404).json({ error: '模型文件不存在，请刷新列表' });
      // 扫描期间可能有其他改名请求，在写入前同步读取最新别名。
      const metadata = getAllModelMetadata();
      const error = validateAlias(filename, apiAlias.trim(), models.map(m => ({ filename: m.filename, apiAlias: metadata[m.filename]?.apiAlias })));
      if (error) return res.status(400).json({ error });
    }
    saveModelMetadata(filename, { isHidden, isBroken, customName: customName?.trim(), apiAlias: apiAlias?.trim(), description, tags, launchParams });
    const result = await getLocalModels(config.modelsPath);
    if (launchParams !== undefined) {
      const targetModelObj = (result.models || []).find(m => m.filename === filename);
      const effectiveParams = (launchParams && typeof launchParams === 'object')
        ? launchParams
        : resolveModelParams(config.launchParams, null, targetModelObj || filename);
      llamaManager.markModelParamsUpdated(targetModelObj || filename, effectiveParams);
    }
    res.json({
      success: true,
      message: '模型元数据已成功更新',
      models: result.models || []
    });
  } catch (e) {
    res.status(e.statusCode || 500).json({ success: false, error: e.message });
  }
});

// 在资源管理器中打开模型所在文件夹
app.post('/api/models/open-folder', async (req, res) => {
  try {
    const { config } = getEffectiveConfig();
    const { target, isRoot } = resolveAllowedOpenPath(config.modelsPath, req.body?.path);
    await openInExplorer(target, { allowCreate: isRoot, preValidated: true });
    res.json({ success: true });
  } catch (e) {
    res.status(e.statusCode || 500).json({ success: false, error: e.message });
  }
});

app.post('/api/utils/prepare-picker', jsonRoute(async (req, res) => {
  res.json(await requestPicker('warm'));
}));

// 弹出 Windows 原生文件选择对话框
app.post('/api/utils/select-file', async (req, res) => {
  try {
    const { title, filter, initialPath } = req.body || {};
    const result = await requestPicker('file', { title, filter, initialPath });
    res.json(result);
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

// 弹出 Windows 原生文件夹选择对话框
app.post('/api/utils/select-folder', async (req, res) => {
  try {
    const { title, initialPath } = req.body || {};
    const result = await requestPicker('folder', { title, initialPath });
    res.json(result);
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

// 网页内置目录树/磁盘浏览与选择接口
app.post('/api/utils/browse-path', async (req, res) => {
  try {
    const { path: targetPath } = req.body || {};
    const result = await browseFilesystem(targetPath);
    res.json(result);
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

// Llama 服务控制（支持 Router 多模型网关 & Single 单模型独占）
app.get('/api/server/status', (req, res) => {
  res.json({ success: true, status: llamaManager.getStatus() });
});

app.get('/api/server/models', async (req, res) => {
  try {
    const models = await llamaManager.syncRouterModels();
    res.json({ success: true, models, status: llamaManager.getStatus() });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

function persistAcceptedModels(items) {
  if (!items.length) return;
  transaction(() => {
    for (const item of items) {
      if (item.filename && item.params && typeof item.params === 'object') {
        saveModelMetadata(item.filename, { launchParams: item.params });
      }
    }

    if (items[0]?.filename) {
      const firstParams = items[0].params;
      const isSpecialType = Boolean(firstParams?.embeddings || firstParams?.reranking) || /embed|bge|rerank/i.test(items[0].filename);
      saveUserConfig({
        activeModel: items[0].filename,
        ...(firstParams && !isSpecialType ? { launchParams: { ...firstParams, embeddings: false, reranking: false } } : {})
      });
    }
  });
}

app.post('/api/server/start', async (req, res) => {
  try {
    const { config } = getEffectiveConfig();
    const {
      mode = config.serverMode || 'router',
      executablePath = trustedExecutable || config.executablePath,
      modelFilename,
      modelFilenames = [],
      routerOnly = false,
      params: requestedParams,
      routerConfig = config.routerConfig,
      host = config.defaultHost || '127.0.0.1',
      port = config.defaultPort || 8080
    } = req.body || {};
    const executable = checkedExecutable(executablePath);
    const params = requestedParams == null ? undefined : normalizeRequestedContext(requestedParams);

    if (mode === 'single') {
      const targetFile = modelFilename || modelFilenames?.[0];
      if (typeof targetFile !== 'string' || !targetFile.trim()) {
        return res.status(400).json({ success: false, error: '单模型模式下请指定要启动的模型文件' });
      }

      const modelPath = path.isAbsolute(targetFile)
        ? targetFile
        : path.resolve(config.modelsPath, targetFile);

      let baseName;
      try {
        baseName = localModelFilename(config.modelsPath, modelPath);
      } catch (err) {
        if (!path.isAbsolute(targetFile)) throw err;
        baseName = path.basename(modelPath);
      }
      const ggufMeta = readGgufMetadata(modelPath);
      const savedMeta = getModelMetadata(baseName);
      const singleModelObj = {
        filename: baseName,
        ggufMeta,
        apiAlias: savedMeta?.apiAlias,
        recommendedParams: getRecommendedModelParams(baseName)
      };
      const result = await llamaManager.startServer({
        mode: 'single',
        executablePath: executable,
        modelPath,
        modelsDir: config.modelsPath,
        modelFilename: baseName,
        modelObj: singleModelObj,
        params: resolveModelParams(
          config.launchParams,
          params ? { ...(savedMeta?.launchParams || null), ...params } : savedMeta?.launchParams,
          singleModelObj
        ),
        host,
        port
      });
      persistAcceptedModels([{ filename: baseName, params }]);
      return res.json(result);
    }

    // Router 多模型网关模式
    const localResult = await getLocalModels(config.modelsPath);
    const allModels = localResult.models || [];

    const initialList = routerOnly
      ? []
      : Array.from(new Set([...(Array.isArray(modelFilenames) ? modelFilenames : []), ...(modelFilename ? [modelFilename] : [])]));

    const initialItems = initialList.map(f => ({ filename: localModelFilename(config.modelsPath, f) }));
    if (initialItems.some(item => !allModels.some(m => m.filename === item.filename && !m.isBroken))) {
      return res.status(400).json({ success: false, error: '指定模型不存在或已标记失效' });
    }
    const perModelOverrides = {};
    if (modelFilename && params && !routerOnly) {
      const filename = localModelFilename(config.modelsPath, modelFilename);
      perModelOverrides[filename] = params;
      initialItems.find(item => item.filename === filename).params = params;
    }

    checkRouterOptions(await inspectCompatibility(executable, shutdownSignal.signal), routerConfig);
    const result = await llamaManager.startServer({
      mode: 'router',
      executablePath: executable,
      models: allModels,
      initialLoadFilenames: initialItems.map(item => item.filename),
      perModelOverrides,
      params: config.launchParams,
      routerConfig,
      host,
      port
    });

    persistAcceptedModels(initialItems);
    res.json(result);
  } catch (e) {
    res.status(e.statusCode || 500).json({ success: false, error: e.message });
  }
});

// 动态加载单个或多个模型（自动启动网关 / 零中断并行加载 / 改参自动快照恢复）
app.post('/api/server/models/load', async (req, res) => {
  try {
    const { config } = getEffectiveConfig();
    const {
      modelFilename,
      params,
      models: batchItems,
      applyNewParams = true,
      executablePath = trustedExecutable || config.executablePath,
      host = config.defaultHost || '127.0.0.1',
      port = config.defaultPort || 8080
    } = req.body || {};

    let items = [];
    if (Array.isArray(batchItems) && batchItems.length > 0) {
      items = batchItems.map(item => ({
        filename: localModelFilename(config.modelsPath, typeof item === 'string' ? item : item?.filename),
        params: normalizeRequestedContext(item?.params)
      }));
    } else if (modelFilename) {
      items = [{ filename: localModelFilename(config.modelsPath, modelFilename), params: normalizeRequestedContext(params) }];
    }

    if (config.serverMode === 'single' && items.length > 1) {
      return res.status(400).json({ success: false, error: '单模型模式每次只能加载一个模型' });
    }
    if (items.length === 0) {
      return res.status(400).json({ success: false, error: '请指定要加载的模型' });
    }

    const localResult = await getLocalModels(config.modelsPath);
    const allModels = localResult.models || [];

    const executable = checkedExecutable(executablePath);
    if (config.serverMode !== 'single') {
      checkRouterOptions(await inspectCompatibility(executable, shutdownSignal.signal), config.routerConfig);
    }
    const result = await llamaManager.loadModels({
      items,
      allModels,
      executablePath: executable,
      globalParams: config.launchParams,
      routerConfig: config.routerConfig,
      host,
      port,
      serverMode: config.serverMode || 'router',
      applyNewParams
    });
    persistAcceptedModels(items);
    res.json(result);
  } catch (e) {
    res.status(e.statusCode || 500).json({ success: false, error: e.message });
  }
});

// 卸载部分模型 或 一键暂停全部已加载模型 ({ all: true })
app.post('/api/server/models/unload', async (req, res) => {
  try {
    const { config } = getEffectiveConfig();
    const {
      modelFilename,
      modelFilenames = [],
      all = false
    } = req.body || {};

    const filenames = Array.from(new Set([
      ...(Array.isArray(modelFilenames) ? modelFilenames.map(f => localModelFilename(config.modelsPath, f)) : []),
      ...(modelFilename ? [localModelFilename(config.modelsPath, modelFilename)] : [])
    ]));

    const localResult = await getLocalModels(config.modelsPath);
    const allModels = localResult.models || [];

    const result = await llamaManager.unloadModels({
      filenames,
      all: Boolean(all),
      allModels,
      executablePath: llamaManager.executablePath,
      globalParams: config.launchParams,
      routerConfig: config.routerConfig
    });

    res.json(result);
  } catch (e) {
    res.status(e.statusCode || 500).json({ success: false, error: e.message });
  }
});

app.post('/api/server/stop', async (req, res) => {
  try {
    const result = await llamaManager.stopServer();
    res.json(result);
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.get('/api/server/logs', (req, res) => {
  const offset = parseInt(req.query.offset, 10) || 0;
  res.json({ success: true, logs: llamaManager.getLogs(offset) });
});

app.post('/api/server/logs/clear', (req, res) => {
  llamaManager.clearLogs();
  res.json({ success: true });
});

// 收藏模型管理 (SQLite 持久化)
app.get('/api/bookmarks', jsonRoute((req, res) => {
  const { config } = getEffectiveConfig();
  let bookmarks = getAllBookmarks();
  bookmarks = syncBookmarksWithSize(bookmarks, config.modelsPath);

  // 针对仍然为 "未知" 的条目，异步尝试拉取远程大小并回写
  const unknownList = bookmarks.filter(b => (!b.size || b.size === '未知') && b.repoId && b.filename);
  if (unknownList.length > 0) {
    Promise.all(unknownList.map(async (bm) => {
      const remoteSize = await fetchRemoteFileSize(bm.repoId, bm.filename, config.hfMirror);
      if (remoteSize) {
        bm.size = remoteSize;
        updateBookmarkSize(bm.filename, remoteSize);
        return true;
      }
      return false;
    })).catch(() => {});
  }

  // 确保每个收藏条目的 size 都有确切值
  bookmarks = bookmarks.map(b => ({
    ...b,
    size: (b.size && typeof b.size === 'string' && b.size.trim()) ? b.size : '未知'
  }));

  res.json({ success: true, bookmarks });
}));

app.post('/api/bookmarks', async (req, res) => {
  try {
    const bookmark = req.body || {};
    if (!bookmark.repoId || !bookmark.filename) {
      return res.status(400).json({ success: false, error: '缺少 repoId 或 filename' });
    }

    const { config } = getEffectiveConfig();

    // 优先检查本地磁盘是否已有该模型
    let calculatedSize = bookmark.size;
    const fullPath = path.join(config.modelsPath, bookmark.filename);
    if (fs.existsSync(fullPath)) {
      try {
        const stats = fs.statSync(fullPath);
        calculatedSize = formatBytes(stats.size);
      } catch (e) {}
    } else if (!calculatedSize || calculatedSize === '未知') {
      // 尝试远程获取一次
      const remoteSize = await fetchRemoteFileSize(bookmark.repoId, bookmark.filename, config.hfMirror);
      if (remoteSize) {
        calculatedSize = remoteSize;
      }
    }

    const finalSize = (calculatedSize && typeof calculatedSize === 'string' && calculatedSize.trim()) ? calculatedSize : '未知';

    const savedList = saveBookmark({
      ...bookmark,
      size: finalSize
    });

    res.json({ success: true, bookmarks: savedList });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.delete('/api/bookmarks/:id', (req, res) => {
  try {
    const updatedList = deleteBookmark(req.params.id);
    res.json({ success: true, bookmarks: updatedList });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

// 一键重置收藏夹为出厂默认推荐列表 (JSON 模板)
app.post('/api/bookmarks/reset', (req, res) => {
  try {
    const bookmarks = resetBookmarksToDefault();
    res.json({ 
      success: true, 
      message: '已恢复出厂默认推荐模型收藏夹', 
      bookmarks 
    });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

// HuggingFace 智能链接解析
app.post('/api/hf/parse', (req, res) => {
  try {
    const { input } = req.body || {};
    const parsed = parseHfInput(input);
    res.json({ success: true, parsed });
  } catch (e) {
    res.status(400).json({ success: false, error: e.message });
  }
});

// 下载管理
app.get('/api/download/jobs', (req, res) => {
  res.json({ success: true, jobs: hfDownloader.getJobs() });
});

app.post('/api/download/start', async (req, res) => {
  try {
    const { config } = getEffectiveConfig();
    const {
      repoId,
      filename,
      localDir = config.modelsPath,
      endpoint = config.hfMirror || 'https://hf-mirror.com',
      token: suppliedToken
    } = req.body || {};

    const job = await hfDownloader.startDownload({
      repoId,
      filename,
      localDir,
      endpoint,
      token: suppliedToken,
      tokenFor: savedTokenFor(config)
    });

    res.json({ success: true, job });
  } catch (e) {
    res.status(400).json({ success: false, error: e.message });
  }
});

app.post('/api/download/cancel', async (req, res) => {
  try {
    const { jobId } = req.body || {};
    const result = await hfDownloader.cancelDownload(jobId);
    res.json(result);
  } catch (e) {
    res.status(400).json({ success: false, error: e.message });
  }
});

// 暂停下载
app.post('/api/download/pause', async (req, res) => {
  try {
    const { jobId } = req.body || {};
    const result = await hfDownloader.pauseDownload(jobId);
    res.json(result);
  } catch (e) {
    res.status(400).json({ success: false, error: e.message });
  }
});

// 恢复 / 继续下载 (断点续传)
app.post('/api/download/resume', async (req, res) => {
  try {
    const { config } = getEffectiveConfig();
    const { jobId, endpoint, token } = req.body || {};
    const result = await hfDownloader.resumeDownload(jobId, endpoint || undefined, token, { tokenFor: savedTokenFor(config) });
    res.json(result);
  } catch (e) {
    res.status(400).json({ success: false, error: e.message });
  }
});

// 删除任务 (可选是否清除磁盘临时文件)
app.post('/api/download/delete', async (req, res) => {
  try {
    const { jobId, deleteFile = true } = req.body || {};
    const result = await hfDownloader.deleteJob(jobId, deleteFile);
    res.json(result);
  } catch (e) {
    res.status(400).json({ success: false, error: e.message });
  }
});

// 全部暂停
app.post('/api/download/pause-all', async (req, res) => {
  try {
    const result = await hfDownloader.pauseAll();
    res.json(result);
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

// 全部恢复
app.post('/api/download/resume-all', async (req, res) => {
  try {
    const { config } = getEffectiveConfig();
    const result = await hfDownloader.resumeAll(savedTokenFor(config));
    res.json(result);
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

// 清空已完成与已取消任务
app.post('/api/download/clear-completed', (req, res) => {
  try {
    const result = hfDownloader.clearCompleted();
    res.json(result);
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

// 简易测试对谈转发 (OpenAI 兼容代理)
app.post('/api/test-chat', jsonRoute((req, res) => {
  req.setTimeout(0);
  res.setTimeout(0);

  const status = llamaManager.getStatus();
  if (status.status !== 'RUNNING') {
    return res.status(503).json({ error: 'Llama 服务尚未启动或未就绪' });
  }

  const { host, port } = status;
  const connectHost = (!host || host === '0.0.0.0' || host === '::') ? '127.0.0.1' : host;
  const { model, messages = [], stream = false, temperature = 0.7, max_tokens = 1024 } = req.body || {};

  // Router 模式下确保携带目标 model 别名
  let targetModel = model;
  if (!targetModel && status.mode === 'router') {
    const firstChatLoaded = (status.loadedModels || []).find(m => !m.params?.embeddings && !m.params?.reranking);
    targetModel = firstChatLoaded?.id || status.loadedModels?.[0]?.id || status.routerModels?.[0]?.id;
  }

  const llamaReqBody = JSON.stringify({
    ...(targetModel ? { model: targetModel } : {}),
    ...(req.body?.chat_template_kwargs?.enable_thinking === false
      ? { chat_template_kwargs: { enable_thinking: false } }
      : {}),
    messages,
    stream,
    temperature,
    max_tokens
  });

  const llamaReq = http.request({
    hostname: connectHost,
    port: port,
    path: '/v1/chat/completions',
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(llamaReqBody)
    }
  }, (llamaRes) => {
    if (res.destroyed) {
      llamaRes.destroy();
      return;
    }
    llamaRes.on('error', () => res.destroy());
    res.writeHead(llamaRes.statusCode, llamaRes.headers);
    llamaRes.pipe(res);
  });

  llamaReq.on('error', (err) => {
    if (res.destroyed) return;
    if (!res.headersSent) {
      if (err.code === 'ECONNREFUSED') {
        res.status(500).json({ error: `连接 llama-server 失败: 服务未就绪 (http://${host}:${port})` });
      } else {
        res.status(500).json({ error: `连接 llama-server 失败: ${err.message}` });
      }
    } else if (!res.writableEnded) {
      res.destroy();
    }
  });

  // 客户端断开（用户点击"停止"）时，同步终止对 llama-server 的上游请求，避免 GPU 继续空转生成
  res.once('close', () => {
    if (!res.writableEnded) llamaReq.destroy();
  });

  llamaReq.end(llamaReqBody);
}));

// 全局下载完成监听：自动回写更新 SQLite 收藏夹条目的模型体积大小
hfDownloader.on('download_completed', (job) => {
  try {
    let size = null;
    if (job.totalFormatted && job.totalFormatted !== '未知' && job.totalFormatted !== '计算中...') {
      size = job.totalFormatted;
    } else if (job.filePath && fs.existsSync(job.filePath)) {
      const stats = fs.statSync(job.filePath);
      size = formatBytes(stats.size);
    }
    if (size && job.filename) {
      updateBookmarkSize(job.filename, size);
    }
  } catch (e) {
    console.error('Error updating bookmark size on download completed:', e);
  }
});

// Server-Sent Events (SSE) 实时事件通道
app.get('/api/events', (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive'
  });

  const sendEvent = (eventType, data) => {
    if (!res.destroyed) res.write(`event: ${eventType}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  // 发送初始状态
  sendEvent('status', llamaManager.getStatus());

  const onLog = (log) => sendEvent('log', log);
  const onLogsCleared = () => sendEvent('logs_cleared', null);
  const onStatusChange = (st) => sendEvent('status', st);
  const onDownloadProgress = (job) => sendEvent('download_progress', job);
  const onDownloadUpdated = (job) => sendEvent('download_updated', job);

  llamaManager.on('log', onLog);
  llamaManager.on('logs_cleared', onLogsCleared);
  llamaManager.on('status_change', onStatusChange);
  hfDownloader.on('download_progress', onDownloadProgress);
  hfDownloader.on('download_started', onDownloadUpdated);
  hfDownloader.on('download_updated', onDownloadUpdated);
  hfDownloader.on('download_completed', onDownloadUpdated);

  res.once('close', () => {
    llamaManager.off('log', onLog);
    llamaManager.off('logs_cleared', onLogsCleared);
    llamaManager.off('status_change', onStatusChange);
    hfDownloader.off('download_progress', onDownloadProgress);
    hfDownloader.off('download_started', onDownloadUpdated);
    hfDownloader.off('download_updated', onDownloadUpdated);
    hfDownloader.off('download_completed', onDownloadUpdated);
  });
});

app.use('/api', (req, res) => res.status(404).json({ success: false, error: '未知的 API 接口' }));

// 模式区分：开发模式 (npm run dev) vs 生产部署 / 独立运行测试 (npm start)
const isDev = process.env.NODE_ENV === 'development';
const distPath = path.join(__dirname, '..', 'dist');

if (isDev) {
  // 开发模式：如果用户直接在浏览器访问 5175 的非 API 路由，自动重定向到 Vite 前端开发端口 (5173)
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/events')) {
      return next();
    }
    const viteHost = req.hostname || 'localhost';
    res.redirect(`http://${viteHost}:5173${req.originalUrl}`);
  });
} else if (fs.existsSync(distPath)) {
  // 生产/独立模式：静态托管前端打包后的 dist 单页面应用
  app.use(express.static(distPath));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/events')) {
      return next();
    }
    res.sendFile(path.join(distPath, 'index.html'));
  });
} else {
  // 生产/独立模式但尚未打包 dist
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/events')) {
      return next();
    }
    res.status(503).send(`
      <!DOCTYPE html>
      <html lang="zh-CN">
      <head>
        <meta charset="UTF-8" />
        <title>未检测到前端构建产物 - winLlamaCppDeck</title>
        <style>
          body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #0f172a; color: #f8fafc; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; }
          .card { background: #1e293b; border: 1px solid #334155; border-radius: 12px; padding: 32px; max-width: 520px; text-align: center; box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.3); }
          h1 { color: #38bdf8; font-size: 22px; margin-top: 0; }
          p { color: #94a3b8; line-height: 1.6; font-size: 15px; }
          code { background: #0f172a; color: #38bdf8; padding: 3px 8px; border-radius: 6px; font-family: Consolas, monospace; }
        </style>
      </head>
      <body>
        <div class="card">
          <h1>🦙 Llama.cpp 管理后台</h1>
          <p>当前处于<strong>生产 / 独立运行测试模式 (npm start)</strong>，但未检测到前端构建产物（<code>dist</code> 目录）。</p>
          <p>👉 请在终端中先执行打包命令：<br><br><code>npm run build</code><br><br>打包完成后再次运行 <code>npm start</code> 即可。</p>
          <p style="font-size: 13px; color: #64748b; margin-top: 20px;">💡 若需进行开发调试，请使用：<code>npm run dev</code></p>
        </div>
      </body>
      </html>
    `);
  });
}

// Source and portable installations share only the Windows handoff marker.
let registrationDir = configDir;
if (process.platform === 'win32' && process.env.LOCALAPPDATA && Number(PORT) === 5175) {
  const shared = path.join(process.env.LOCALAPPDATA, 'winLlamaCppDeck');
  try {
    fs.mkdirSync(shared, { recursive: true });
    registrationDir = shared;
  } catch (err) {
    console.warn('无法创建跨版本启动目录，使用当前配置目录', err.message);
  }
}
let closeRegistration;
export const server = app.listen(PORT, dashboardHost);
server.once('listening', () => {
  if (process.platform === 'win32') {
    closeRegistration = registerLauncher(registrationDir, dashboardHost, server.address().port, shutdown);
  }
  hfDownloader.restoreQueue();
  if (process.env.LLAMA_DESKTOP === '1') {
    // Desktop owns this child. Closing its stdin also handles a launcher crash.
    process.stdin.once('end', shutdown);
    process.stdin.resume();
    console.log('WINLLAMACPPDECK_READY');
  }
  if (!isDev && !process.env.LLAMA_SOURCE_CONSOLE) console.log(`控制台已启动 http://127.0.0.1:${server.address().port}`);
  if (process.platform === 'win32' && process.env.LLAMA_OPEN_BROWSER === '1') {
    const browser = spawn('explorer.exe', [`http://127.0.0.1:${server.address().port}`], { stdio: 'ignore' });
    browser.once('error', err => console.error('打开浏览器失败:', err.message));
    browser.unref();
  }
});

let shuttingDown = false;
export async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  closeRegistration?.();
  if (process.env.LLAMA_DESKTOP === '1') process.stdin.destroy();
  shutdownSignal.abort();
  closePicker();
  server.close();
  server.closeAllConnections();
  const results = await Promise.allSettled([llamaManager.stopServer(), hfDownloader.shutdown(), environmentTask]);
  for (const result of results) {
    if (result.status === 'rejected') {
      console.error('停止子进程失败:', result.reason);
      process.exitCode = 1;
    }
  }
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

let handoffAttempted = false;
server.on('error', async (err) => {
  if (err.code === 'EADDRINUSE') {
    if (!handoffAttempted && process.platform === 'win32' && !isDev && process.env.LLAMA_RESTART_INSTANCE !== '0') {
      handoffAttempted = true;
      if (await stopRegisteredInstance(registrationDir, dashboardHost, PORT) ||
          (registrationDir !== configDir && await stopRegisteredInstance(configDir, dashboardHost, PORT))) {
        if (!shuttingDown) server.listen(PORT, dashboardHost);
        return;
      }
    }
    console.error('控制台端口 ' + PORT + ' 已被占用。若原控制台仍在运行，可继续使用，或在原窗口按 Ctrl+C 正常关闭后重试。');
  } else {
    console.error('Server error:', err);
  }
  process.exitCode = 1;
});
