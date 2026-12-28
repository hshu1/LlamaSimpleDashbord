const BASE_URL = '';

async function request(path, options = {}) {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const res = await fetch(`${BASE_URL}${path}`, {
    ...options,
    headers,
  });

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`后端接口未响应或未重启 (${res.status})`);
    }
    // 如果返回了 HTML 页面，说明后端服务未启动或未重启
    throw new Error('接口返回非 JSON 内容，请检查后端服务是否已正常启动');
  }

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || `请求失败 (${res.status})`);
  }
  return data;
}

export const api = {
  installEnvironment: (executablePath, tag, cuda) => request('/api/environment/install', {
    method: 'POST',
    body: JSON.stringify({ executablePath, ...(tag ? { tag } : {}), ...(cuda ? { cuda } : {}) })
  }),
  checkEnvironment: executablePath => request('/api/environment/check', {
    method: 'POST', body: JSON.stringify({ executablePath })
  }),
  checkEnvironmentUpdates: executablePath => request('/api/environment/updates', {
    method: 'POST', body: JSON.stringify({ executablePath })
  }),
  environmentStatus: () => request('/api/environment'),
  // 系统配置
  getConfig: () => request('/api/config'),
  saveConfig: (config) => request('/api/config', { method: 'POST', body: JSON.stringify(config) }),
  resetConfig: () => request('/api/config/reset', { method: 'POST' }),
  detectPaths: () => request('/api/config/detect-paths', { method: 'POST' }),

  // 本地模型与文件选择
  getModels: (dir) => request(`/api/models${dir ? `?dir=${encodeURIComponent(dir)}` : ''}`),
  deleteModel: (filename) => request(`/api/models/${encodeURIComponent(filename)}`, { method: 'DELETE' }),
  saveModelMeta: (payload) => request('/api/models/meta', { method: 'POST', body: JSON.stringify(payload) }),
  openFolder: (targetPath) => request('/api/models/open-folder', { method: 'POST', body: JSON.stringify({ path: targetPath }) }),
  preparePicker: () => request('/api/utils/prepare-picker', { method: 'POST' }),
  selectFile: (payload) => request('/api/utils/select-file', { method: 'POST', body: JSON.stringify(payload) }),
  selectFolder: (payload) => request('/api/utils/select-folder', { method: 'POST', body: JSON.stringify(payload) }),
  browsePath: (path) => request('/api/utils/browse-path', { method: 'POST', body: JSON.stringify({ path }) }),

  // 服务控制与多模型路由管理
  getServerStatus: () => request('/api/server/status'),
  getRouterModels: () => request('/api/server/models'),
  startServer: (payload) => request('/api/server/start', { method: 'POST', body: JSON.stringify(payload || {}) }),
  stopServer: () => request('/api/server/stop', { method: 'POST' }),
  loadServerModels: (payload) => request('/api/server/models/load', { method: 'POST', body: JSON.stringify(payload) }),
  unloadServerModels: (payload) => request('/api/server/models/unload', { method: 'POST', body: JSON.stringify(payload) }),
  getLogs: (offset = 0) => request(`/api/server/logs?offset=${offset}`),
  clearLogs: () => request('/api/server/logs/clear', { method: 'POST' }),

  // 收藏夹
  getBookmarks: () => request('/api/bookmarks'),
  saveBookmark: (bookmark) => request('/api/bookmarks', { method: 'POST', body: JSON.stringify(bookmark) }),
  deleteBookmark: (id) => request(`/api/bookmarks/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  resetBookmarks: () => request('/api/bookmarks/reset', { method: 'POST' }),

  // 预设方案 (系统预设 + 用户自定义预设)
  getPresets: (model) => request(`/api/presets${model ? `?model=${encodeURIComponent(model)}` : ''}`),
  savePreset: (preset, model) => request(`/api/presets${model ? `?model=${encodeURIComponent(model)}` : ''}`, { method: 'POST', body: JSON.stringify(preset) }),
  deletePreset: (id, model) => request(`/api/presets/${encodeURIComponent(id)}${model ? `?model=${encodeURIComponent(model)}` : ''}`, { method: 'DELETE' }),
  resetPresets: (payload = {}, model) => {
    const actualPayload = typeof payload === 'object' && payload !== null ? payload : {};
    const actualModel = typeof payload === 'string' ? payload : model;
    return request(`/api/presets/reset${actualModel ? `?model=${encodeURIComponent(actualModel)}` : ''}`, {
      method: 'POST',
      body: JSON.stringify(actualPayload)
    });
  },

  // HF 链接解析与下载
  parseHf: (input) => request('/api/hf/parse', { method: 'POST', body: JSON.stringify({ input }) }),
  getDownloadJobs: () => request('/api/download/jobs'),
  startDownload: (payload) => request('/api/download/start', { method: 'POST', body: JSON.stringify(payload) }),
  pauseDownload: (jobId) => request('/api/download/pause', { method: 'POST', body: JSON.stringify({ jobId }) }),
  resumeDownload: (payload) => request('/api/download/resume', { method: 'POST', body: JSON.stringify(typeof payload === 'string' ? { jobId: payload } : payload) }),
  cancelDownload: (jobId) => request('/api/download/cancel', { method: 'POST', body: JSON.stringify({ jobId }) }),
  deleteDownloadJob: (jobId, deleteFile = true) => request('/api/download/delete', { method: 'POST', body: JSON.stringify({ jobId, deleteFile }) }),
  pauseAllDownloads: () => request('/api/download/pause-all', { method: 'POST' }),
  resumeAllDownloads: () => request('/api/download/resume-all', { method: 'POST' }),
  clearCompletedDownloads: () => request('/api/download/clear-completed', { method: 'POST' }),

  // SSE 实时连接
  subscribeEvents: (onMessage) => {
    const es = new EventSource('/api/events');
    
    es.addEventListener('status', (e) => {
      onMessage('status', JSON.parse(e.data));
    });

    es.addEventListener('log', (e) => {
      onMessage('log', JSON.parse(e.data));
    });

    es.addEventListener('logs_cleared', () => onMessage('logs_cleared'));

    es.addEventListener('download_progress', (e) => {
      onMessage('download_progress', JSON.parse(e.data));
    });

    es.addEventListener('download_updated', (e) => {
      onMessage('download_updated', JSON.parse(e.data));
    });

    return () => es.close();
  }
};
