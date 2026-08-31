import express from 'express';
import cors from 'cors';
import fs from 'fs';
import path from 'path';
import http from 'http';
import { fileURLToPath } from 'url';
import { llamaManager } from './llamaManager.js';
import { 
  getLocalModels, 
  deleteModelFile, 
  openInExplorer, 
  formatBytes,
  openNativeFilePicker,
  openNativeFolderPicker,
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
  getAllBookmarks, 
  saveBookmark, 
  deleteBookmark, 
  updateBookmarkSize,
  resetBookmarksToDefault,
  getUserPresets,
  saveUserPreset,
  deleteUserPreset,
  resetUserPresets,
  saveModelMetadata,
  getAllModelMetadata
} from './db.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 5175;

app.use(cors());
app.use(express.json());

// 确保配置与默认配置目录存在
if (!fs.existsSync(path.join(__dirname, 'config'))) {
  fs.mkdirSync(path.join(__dirname, 'config'), { recursive: true });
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
    const url = `${baseEndpoint}/${repoId}/resolve/main/${encodeURIComponent(filename)}`;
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

// 获取系统配置 (包含 SQLite 个人参数与覆盖状态)
app.get('/api/config', (req, res) => {
  const { config, overriddenKeys, isCustomized, initialConfig } = getEffectiveConfig();
  // 检查路径有效性
  const exeExists = fs.existsSync(config.executablePath);
  const modelsDirExists = fs.existsSync(config.modelsPath);

  const detectedExe = searchForLlamaServer();
  const detectedModels = searchForModelsDir();

  res.json({
    success: true,
    config,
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
});

// 保存用户个人配置 (写入 SQLite 易变参数，不污染 JSON 初始文件)
app.post('/api/config', (req, res) => {
  try {
    const { config, overriddenKeys, isCustomized } = saveUserConfig(req.body);
    res.json({ 
      success: true, 
      message: '个人配置已成功保存至 SQLite 存储', 
      config,
      isCustomized,
      overriddenKeys
    });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

// 一键恢复出厂默认初始化配置 (清空 SQLite 个人参数，回退为 JSON 初始化参数)
app.post('/api/config/reset', (req, res) => {
  try {
    const { config } = resetToDefaultConfig();
    res.json({ 
      success: true, 
      message: '已恢复出厂默认初始化配置 (JSON)', 
      config 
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
    if (!presetData || !presetData.name) {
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

app.get('/api/config/detect-paths', handleDetectPaths);
app.post('/api/config/detect-paths', handleDetectPaths);

// 获取本地模型列表
app.get('/api/models', async (req, res) => {
  const { config } = getEffectiveConfig();
  const modelsDir = req.query.dir || config.modelsPath;
  const result = await getLocalModels(modelsDir);
  res.json(result);
});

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
    const { filename, isHidden, isBroken, customName, description, tags } = req.body || {};
    if (!filename) {
      return res.status(400).json({ success: false, error: '请指定模型文件名' });
    }
    saveModelMetadata(filename, { isHidden, isBroken, customName, description, tags });
    const { config } = getEffectiveConfig();
    const result = await getLocalModels(config.modelsPath);
    res.json({
      success: true,
      message: '模型元数据已成功更新',
      models: result.models || []
    });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

// 在资源管理器中打开模型所在文件夹
app.post('/api/models/open-folder', async (req, res) => {
  try {
    const { config } = getEffectiveConfig();
    const target = req.body.path || config.modelsPath;
    await openInExplorer(target);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

// 弹出 Windows 原生文件选择对话框
app.post('/api/utils/select-file', async (req, res) => {
  try {
    const { title, filter, initialPath } = req.body || {};
    const result = await openNativeFilePicker(title, filter, initialPath);
    res.json(result);
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

// 弹出 Windows 原生文件夹选择对话框
app.post('/api/utils/select-folder', async (req, res) => {
  try {
    const { title, initialPath } = req.body || {};
    const result = await openNativeFolderPicker(title, initialPath);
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

// Llama 服务控制
app.get('/api/server/status', (req, res) => {
  res.json({ success: true, status: llamaManager.getStatus() });
});

app.post('/api/server/start', async (req, res) => {
  try {
    const { config } = getEffectiveConfig();
    const {
      executablePath = config.executablePath,
      modelFilename,
      params = config.launchParams,
      host = config.defaultHost || '127.0.0.1',
      port = config.defaultPort || 8080
    } = req.body;

    if (!modelFilename) {
      return res.status(400).json({ success: false, error: '请指定要启动的模型文件' });
    }

    const modelPath = path.isAbsolute(modelFilename) 
      ? modelFilename 
      : path.join(config.modelsPath, modelFilename);

    // 记忆当前激活模型与最新启动参数（写入 SQLite 个人易变参数库）
    saveUserConfig({
      activeModel: path.basename(modelPath),
      launchParams: params
    });

    const result = await llamaManager.startServer({
      executablePath,
      modelPath,
      params,
      host,
      port
    });

    res.json(result);
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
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
app.get('/api/bookmarks', async (req, res) => {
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
});

app.post('/api/bookmarks', async (req, res) => {
  try {
    const bookmark = req.body;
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
    const { input } = req.body;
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

app.post('/api/download/start', (req, res) => {
  try {
    const { config } = getEffectiveConfig();
    const {
      repoId,
      filename,
      localDir = config.modelsPath,
      endpoint = config.hfMirror || 'https://hf-mirror.com',
      token = config.hfToken || ''
    } = req.body;

    const job = hfDownloader.startDownload({
      repoId,
      filename,
      localDir,
      endpoint,
      token
    });

    res.json({ success: true, job });
  } catch (e) {
    res.status(400).json({ success: false, error: e.message });
  }
});

app.post('/api/download/cancel', (req, res) => {
  try {
    const { jobId } = req.body;
    const result = hfDownloader.cancelDownload(jobId);
    res.json(result);
  } catch (e) {
    res.status(400).json({ success: false, error: e.message });
  }
});

// 暂停下载
app.post('/api/download/pause', (req, res) => {
  try {
    const { jobId } = req.body;
    const result = hfDownloader.pauseDownload(jobId);
    res.json(result);
  } catch (e) {
    res.status(400).json({ success: false, error: e.message });
  }
});

// 恢复 / 继续下载 (断点续传)
app.post('/api/download/resume', (req, res) => {
  try {
    const { config } = getEffectiveConfig();
    const { jobId, endpoint = config.hfMirror, token = config.hfToken } = req.body;
    const result = hfDownloader.resumeDownload(jobId, endpoint, token);
    res.json(result);
  } catch (e) {
    res.status(400).json({ success: false, error: e.message });
  }
});

// 删除任务 (可选是否清除磁盘临时文件)
app.post('/api/download/delete', (req, res) => {
  try {
    const { jobId, deleteFile = true } = req.body;
    const result = hfDownloader.deleteJob(jobId, deleteFile);
    res.json(result);
  } catch (e) {
    res.status(400).json({ success: false, error: e.message });
  }
});

// 全部暂停
app.post('/api/download/pause-all', (req, res) => {
  try {
    const result = hfDownloader.pauseAll();
    res.json(result);
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

// 全部恢复
app.post('/api/download/resume-all', (req, res) => {
  try {
    const result = hfDownloader.resumeAll();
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
app.post('/api/test-chat', async (req, res) => {
  req.setTimeout(0);
  res.setTimeout(0);

  const status = llamaManager.getStatus();
  if (status.status !== 'RUNNING') {
    return res.status(503).json({ error: 'Llama 服务尚未启动或未就绪' });
  }

  const { host, port } = status;
  const { messages = [], stream = false, temperature = 0.7, max_tokens = 1024 } = req.body;

  const llamaReqBody = JSON.stringify({
    messages,
    stream,
    temperature,
    max_tokens
  });

  const llamaReq = http.request({
    hostname: host,
    port: port,
    path: '/v1/chat/completions',
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(llamaReqBody)
    }
  }, (llamaRes) => {
    res.writeHead(llamaRes.statusCode, llamaRes.headers);
    llamaRes.pipe(res);
  });

  llamaReq.on('error', (err) => {
    if (!res.headersSent) {
      if (err.code === 'ECONNREFUSED') {
        res.status(500).json({ error: `连接 llama-server 失败: 服务未就绪 (http://${host}:${port})` });
      } else {
        res.status(500).json({ error: `连接 llama-server 失败: ${err.message}` });
      }
    }
  });

  // 客户端断开（用户点击"停止"）时，同步终止对 llama-server 的上游请求，避免 GPU 继续空转生成
  req.on('close', () => {
    llamaReq.destroy();
  });

  try {
    llamaReq.write(llamaReqBody);
    llamaReq.end();
  } catch (err) {
    if (!res.headersSent) {
      res.status(500).json({ error: err.message });
    }
  }
});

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
    res.write(`event: ${eventType}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  // 发送初始状态
  sendEvent('status', llamaManager.getStatus());

  const onLog = (log) => sendEvent('log', log);
  const onStatusChange = (st) => sendEvent('status', st);
  const onDownloadProgress = (job) => sendEvent('download_progress', job);
  const onDownloadUpdated = (job) => sendEvent('download_updated', job);

  llamaManager.on('log', onLog);
  llamaManager.on('status_change', onStatusChange);
  hfDownloader.on('download_progress', onDownloadProgress);
  hfDownloader.on('download_started', onDownloadUpdated);
  hfDownloader.on('download_updated', onDownloadUpdated);
  hfDownloader.on('download_completed', onDownloadUpdated);

  req.on('close', () => {
    llamaManager.off('log', onLog);
    llamaManager.off('status_change', onStatusChange);
    hfDownloader.off('download_progress', onDownloadProgress);
    hfDownloader.off('download_started', onDownloadUpdated);
    hfDownloader.off('download_updated', onDownloadUpdated);
    hfDownloader.off('download_completed', onDownloadUpdated);
  });
});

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
        <title>未检测到前端构建产物 - Llama.cpp 控制台</title>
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

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`====================================================`);
  if (isDev) {
    console.log(`  🦙 Llama.cpp 后端 API 调试服务已启动 (开发模式)`);
    console.log(`  🚀 运行进程 PID: ${process.pid}`);
    console.log(`  🌐 后端 API 端口: http://127.0.0.1:${PORT}`);
    console.log(`  👉 请在浏览器访问前端 Vite 开发页面: http://localhost:5173`);
  } else {
    console.log(`  🦙 Llama.cpp 管理控制台已启动 (生产部署 / 独立运行测试)`);
    console.log(`  🚀 运行进程 PID: ${process.pid}`);
    console.log(`  🌐 本地访问地址: http://127.0.0.1:${PORT}`);
    console.log(`  🌐 本地 IPv6/域名: http://localhost:${PORT}`);
  }
  console.log(`====================================================`);
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.log(`\n[INFO] 端口 ${PORT} 正在等待系统释放，1 秒后自动重试绑定...`);
    setTimeout(() => {
      server.close(() => {
        server.listen(PORT, '0.0.0.0');
      });
    }, 1000);
  } else {
    console.error('Server error:', err);
  }
});
