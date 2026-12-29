import React, { useState, useEffect, useCallback } from 'react';
import Header from './components/Header.jsx';
import HomeView from './components/HomeView.jsx';

import DownloadModal from './components/DownloadTab.jsx';
import SettingsModal from './components/SettingsTab.jsx';
import ToastContainer from './components/Toast.jsx';
import { api } from './api/client.js';
import { resolveActualTheme } from './theme/themeConfig.js';

export default function App() {
  
  const [isSettingsOpen, setIsSettingsOpen] = useState(() => window.location.hash === '#setup');
  const [isDownloadOpen, setIsDownloadOpen] = useState(false);

  useEffect(() => {
    if (window.location.hash === '#setup') {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  }, []);

  const [theme, setTheme] = useState(() => localStorage.getItem('winllamacppdeck_theme') || 'system');
  const [config, setConfig] = useState(null);
  const [configMeta, setConfigMeta] = useState({ isCustomized: false, overriddenKeys: [] });
  const [models, setModels] = useState([]);
  const [bookmarks, setBookmarks] = useState([]);
  const [downloadJobs, setDownloadJobs] = useState([]);
  const [serverStatus, setServerStatus] = useState({ status: 'STOPPED' });
  const [logs, setLogs] = useState([]);
  const [presetResetVersion, setPresetResetVersion] = useState(0);
  const [toasts, setToasts] = useState([]);

  // 动态同步主题到 DOM 根节点及系统偏好监听
  useEffect(() => {
    const applyTheme = () => {
      const actual = resolveActualTheme(theme);
      document.documentElement.setAttribute('data-theme', actual);
    };

    applyTheme();

    if (theme === 'system' && window.matchMedia) {
      const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
      const listener = () => applyTheme();
      if (mediaQuery.addEventListener) {
        mediaQuery.addEventListener('change', listener);
        return () => mediaQuery.removeEventListener('change', listener);
      } else if (mediaQuery.addListener) {
        mediaQuery.addListener(listener);
        return () => mediaQuery.removeListener(listener);
      }
    }
  }, [theme]);

  const addToast = useCallback(({ type = 'info', title, message }) => {
    const id = Date.now() + Math.random().toString(36).substring(2, 6);
    setToasts((prev) => [...prev, { id, type, title, message }].slice(-3));
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const removeToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // 加载系统配置
  const fetchConfig = useCallback(async () => {
    try {
      const res = await api.getConfig();
      if (res.success) {
        setConfig(res.config);
        if (res.config.theme) {
          setTheme(res.config.theme);
          localStorage.setItem('winllamacppdeck_theme', res.config.theme);
        }
        setConfigMeta({
          exeExists: res.validation?.exeExists,
          isCustomized: res.isCustomized || false,
          overriddenKeys: res.overriddenKeys || []
        });
      }
    } catch (e) {
      console.error('Error fetching config:', e);
    }
  }, []);

  // 加载本地模型
  const fetchModels = useCallback(async () => {
    try {
      const res = await api.getModels();
      if (res.success) {
        setModels(res.models || []);
      }
    } catch (e) {
      console.error('Error fetching models:', e);
    }
  }, []);

  // 加载收藏夹
  const fetchBookmarks = useCallback(async () => {
    try {
      const res = await api.getBookmarks();
      if (res.success) {
        setBookmarks(res.bookmarks || []);
      }
    } catch (e) {
      console.error('Error fetching bookmarks:', e);
    }
  }, []);

  // 加载下载任务
  const fetchDownloadJobs = useCallback(async () => {
    try {
      const res = await api.getDownloadJobs();
      if (res.success) {
        setDownloadJobs(res.jobs || []);
      }
    } catch (e) {
      console.error('Error fetching download jobs:', e);
    }
  }, []);

  // 加载服务状态与初始日志
  const fetchServerStatusAndLogs = useCallback(async () => {
    try {
      const statusRes = await api.getServerStatus();
      if (statusRes.success) {
        setServerStatus(statusRes.status);
      }
      const logsRes = await api.getLogs();
      if (logsRes.success) {
        setLogs(logsRes.logs || []);
      }
    } catch (e) {
      console.error('Error fetching server info:', e);
    }
  }, []);

  // 初始化加载
  useEffect(() => {
    fetchConfig();
    fetchModels();
    fetchBookmarks();
    fetchDownloadJobs();
    fetchServerStatusAndLogs();
  }, [fetchConfig, fetchModels, fetchBookmarks, fetchDownloadJobs, fetchServerStatusAndLogs]);

  // 建立 SSE 实时事件通信
  useEffect(() => {
    const unsubscribe = api.subscribeEvents((event, data) => {
      if (event === 'status') {
        setServerStatus(data);
      } else if (event === 'log') {
        setLogs((prev) => [...prev, data].slice(-2000));
      } else if (event === 'logs_cleared') {
        setLogs([]);
      } else if (event === 'download_progress') {
        setDownloadJobs((prev) => {
          const index = prev.findIndex((j) => j.id === data.id);
          if (index >= 0) {
            const updated = [...prev];
            updated[index] = { ...updated[index], ...data };
            return updated;
          }
          return [data, ...prev];
        });
      } else if (event === 'download_updated') {
        // 清空队列广播（无 id）：前端同步移除已完成/已取消/失败记录
        if (data?.type === 'clear_completed') {
          const removed = new Set(data.ids);
          setDownloadJobs((prev) => prev.filter((j) => !removed.has(j.id)));
          return;
        }
        // 无 id 的事件无法匹配任务，直接忽略，避免注入幽灵条目
        if (!data?.id) return;

        setDownloadJobs((prev) => {
          if (data.status === 'deleted') return prev.filter(job => job.id !== data.id);
          const index = prev.findIndex((j) => j.id === data.id);
          if (index >= 0) {
            const updated = [...prev];
            updated[index] = { ...updated[index], ...data };
            return updated;
          }
          return [data, ...prev];
        });

        if (data.status === 'completed') {
          addToast({
            type: 'success',
            title: '模型下载完成',
            message: `模型 ${data.filename} 已下载完毕，已自动载入本地模型库！`
          });
          fetchModels();
          fetchBookmarks();
        } else if (data.status === 'failed') {
          addToast({
            type: 'error',
            title: '下载失败',
            message: data.error || `模型 ${data.filename} 下载异常终止`
          });
        }
      }
    });

    return () => unsubscribe();
  }, [addToast, fetchModels, fetchBookmarks]);

  // 启动服务处理
  const handleStartServer = async (payload) => {
    try {
      await api.startServer(payload);
      await fetchModels();
      addToast({
        type: 'info',
        title: '启动指令已下发',
        message: payload?.routerOnly
          ? '正在启动 Router 多模型网关（空载待命模式）...'
          : '正在启动 llama-server 服务...'
      });
    } catch (e) {
      addToast({ type: 'error', title: '启动失败', message: e.message });
    }
  };

  // 动态加载单个或批量模型（Router 多模型并行）
  const handleLoadModels = async (payload) => {
    try {
      const res = await api.loadServerModels(payload);
      await fetchModels();
      const count = Array.isArray(payload?.models) ? payload.models.length : 1;
      if (res?.action === 'reloaded_router_with_snapshot') {
        addToast({
          type: 'info',
          title: '已同步新参数并恢复模型',
          message: `路由配置已热刷新，正在自动加载 ${res.restored?.length || count} 个模型...`
        });
      } else {
        addToast({
          type: 'info',
          title: count > 1 ? `正在批量加载 ${count} 个模型` : '模型加载指令已下发',
          message: count > 1
            ? '路由网关正在按序加载所选模型至显存，请留意状态胶囊变化...'
            : `正在向路由网关请求加载 ${payload?.modelFilename || '所选模型'}...`
        });
      }
      return res;
    } catch (e) {
      addToast({ type: 'error', title: '加载模型失败', message: e.message });
      throw e;
    }
  };

  // 卸载单个、部分或一键暂停全部模型
  const handleUnloadModels = async (payload = {}) => {
    try {
      const res = await api.unloadServerModels(payload);
      if (payload.all) {
        addToast({
          type: 'success',
          title: '已暂停全部模型',
          message: '所有已驻留模型均已卸载并释放显存，路由网关保持在线待命，可重新多选开启其他模型。'
        });
      } else {
        const targetLabel = payload.modelFilename || (payload.modelFilenames || []).join(', ');
        addToast({
          type: 'info',
          title: '模型已卸载',
          message: `已卸载 ${targetLabel || '指定模型'} 并释放对应显存`
        });
      }
      return res;
    } catch (e) {
      addToast({ type: 'error', title: '卸载模型失败', message: e.message });
      throw e;
    }
  };

  // 停止服务处理
  const handleStopServer = async () => {
    try {
      await api.stopServer();
      addToast({ type: 'info', title: '正在停止', message: '正在安全关闭 llama-server 服务及所有子进程...' });
    } catch (e) {
      addToast({ type: 'error', title: '停止失败', message: e.message });
    }
  };

  // 重启服务处理（Router 模式下自动记忆并恢复此前已加载的所有模型）
  const handleRestartServer = async () => {
    try {
      const wasRouter = serverStatus?.mode === 'router' || (config?.serverMode || 'router') === 'router';
      const loadedFilenames = wasRouter
        ? (serverStatus?.loadedModels || []).map(m => m.filename).filter(Boolean)
        : [];
      const prevSingleModel = serverStatus?.activeModel;
      const prevParams = serverStatus?.currentParams || config?.launchParams;

      await api.stopServer();
      await new Promise((r) => setTimeout(r, 600));
      if (wasRouter) {
        await api.startServer({
          mode: 'router',
          modelFilenames: loadedFilenames,
          routerOnly: loadedFilenames.length === 0
        });
        addToast({
          type: 'info',
          title: '正在重启路由网关',
          message: loadedFilenames.length > 0
            ? `网关重启中，将自动恢复 ${loadedFilenames.length} 个已加载模型...`
            : '路由网关正在重启至待命状态...'
        });
      } else if (prevSingleModel) {
        await api.startServer({
          mode: 'single',
          modelFilename: prevSingleModel,
          params: prevParams
        });
        addToast({ type: 'info', title: '正在重启', message: '服务正在重启中...' });
      }
    } catch (e) {
      addToast({ type: 'error', title: '重启失败', message: e.message });
    }
  };

  // 从本地模型库或收藏夹一键载入并启动（Router 模式下零中断并行加开）
  const handleStartSpecificModel = async (filename) => {
    try {
      const useRouter = (config?.serverMode || 'router') === 'router';
      if (useRouter) {
        await handleLoadModels({ modelFilename: filename });
        return;
      }

      if (serverStatus.status === 'RUNNING') {
        await api.stopServer();
        await new Promise((r) => setTimeout(r, 800));
      }
      await api.startServer({
        mode: 'single',
        modelFilename: filename
      });
      
      addToast({ type: 'success', title: '已切换模型', message: `正在启动 ${filename}...` });
    } catch (e) {
      addToast({ type: 'error', title: '启动失败', message: e.message });
    }
  };

  // 更新模型元数据（隐藏、标记失效、自定义别名等）
  const handleUpdateModelMeta = async (payload) => {
    try {
      const res = await api.saveModelMeta(payload);
      if (res.success === false) throw new Error(res.error || '模型信息未保存');
      if (res.success && res.models) {
        setModels(res.models);
      } else {
        await fetchModels();
      }
      if (payload.apiAlias !== undefined) {
        const saved = res.models?.find(m => m.filename === payload.filename);
        if (saved?.apiAlias !== payload.apiAlias) throw new Error('API 别名未保存，请重启控制台后重试');
        addToast({ type: 'success', title: '模型名称已保存', message: payload.customName || payload.filename });
        return;
      }
      if (payload.launchParams === null) {
        addToast({
          type: 'success',
          title: '已恢复默认参数',
          message: `已清除 ${payload.filename} 的专属记忆参数`
        });
        return;
      }
      addToast({
        type: 'success',
        title: '已更新模型状态',
        message: `模型 ${payload.filename} 状态已更新`
      });
    } catch (e) {
      if (payload.apiAlias !== undefined) throw e;
      addToast({ type: 'error', title: '更新失败', message: e.message });
      return false;
    }
  };

  // 删除模型
  const handleDeleteModel = async (filename) => {
    await api.deleteModel(filename);
    await fetchModels();
  };

  // 打开目录
  const handleOpenFolder = async (folderPath) => {
    try {
      await api.openFolder(folderPath);
      addToast({ type: 'success', title: '已打开资源管理器', message: `已为您定位并打开目录: ${folderPath || '模型存储目录'}` });
    } catch (e) {
      addToast({ type: 'error', title: '打开失败', message: e.message });
    }
  };

  // 保存系统配置
  const handleSaveConfig = async (newConfig) => {
    const res = await api.saveConfig(newConfig);
    if (res.success) {
      setConfig(res.config);
      setConfigMeta({
        isCustomized: res.isCustomized || false,
        overriddenKeys: res.overriddenKeys || []
      });
      await fetchModels();
    }
  };

  // 重置系统配置回初始化参数
  const handleResetConfig = async () => {
    try {
      const res = await api.resetConfig();
      if (res.success) {
        setConfig(res.config);
        const resetTheme = res.config?.theme || 'system';
        setTheme(resetTheme);
        localStorage.setItem('winllamacppdeck_theme', resetTheme);
        setPresetResetVersion(version => version + 1);
        setConfigMeta({
          isCustomized: false,
          overriddenKeys: []
        });
        await fetchModels();
        addToast({
          type: 'success',
          title: '已重置配置',
          message: '已清空 SQLite 个人参数，系统已恢复为 JSON 出厂初始化配置！'
        });
      }
    } catch (e) {
      addToast({
        type: 'error',
        title: '重置失败',
        message: e.message
      });
    }
  };

  // 一键重置收藏夹为出厂默认
  const handleResetBookmarks = async () => {
    try {
      const res = await api.resetBookmarks();
      if (res.success) {
        setBookmarks(res.bookmarks || []);
        addToast({
          type: 'success',
          title: '已重置收藏夹',
          message: '已成功恢复出厂默认推荐模型收藏列表！'
        });
      }
    } catch (e) {
      addToast({ type: 'error', title: '重置失败', message: e.message });
    }
  };

  // 收藏模型
  const handleSaveBookmark = async (bookmark) => {
    const res = await api.saveBookmark(bookmark);
    if (res.success) {
      setBookmarks(res.bookmarks);
    }
  };

  // 删除收藏
  const handleDeleteBookmark = async (id) => {
    try {
      const res = await api.deleteBookmark(id);
      if (res.success) {
        setBookmarks(res.bookmarks);
        addToast({ type: 'info', title: '已移除', message: '已从收藏夹中移除该模型' });
      }
    } catch (e) {
      addToast({ type: 'error', title: '删除失败', message: e.message });
    }
  };

  // 发起下载
  const handleStartDownload = async (payload) => {
    try {
      const res = await api.startDownload(payload);
      if (res.success) {
        addToast({ type: 'info', title: '下载已开始', message: `正在从 ${payload.endpoint || 'hf-mirror'} 下载 ${payload.filename}` });
        fetchDownloadJobs();
      }
    } catch (e) {
      addToast({ type: 'error', title: '发起下载失败', message: e.message });
    }
  };

  // 暂停下载
  const handlePauseDownload = async (jobId) => {
    try {
      await api.pauseDownload(jobId);
      addToast({ type: 'info', title: '下载已暂停', message: '已安全暂停并保留断点续传进度' });
      fetchDownloadJobs();
    } catch (e) {
      addToast({ type: 'error', title: '暂停失败', message: e.message });
    }
  };

  // 恢复 / 继续下载
  const handleResumeDownload = async (jobId, { endpoint = config?.hfMirror, token } = {}) => {
    try {
      await api.resumeDownload({ jobId, endpoint, token });
      addToast({ type: 'info', title: '下载已继续', message: '正在通过断点续传恢复下载...' });
      fetchDownloadJobs();
    } catch (e) {
      addToast({ type: 'error', title: '恢复下载失败', message: e.message });
    }
  };

  // 取消下载
  const handleCancelDownload = async (jobId) => {
    try {
      await api.cancelDownload(jobId);
      addToast({ type: 'info', title: '已取消', message: '下载任务已取消' });
      fetchDownloadJobs();
    } catch (e) {
      addToast({ type: 'error', title: '取消失败', message: e.message });
    }
  };

  // 删除下载任务
  const handleDeleteDownloadJob = async (jobId, deleteFile = true) => {
    try {
      await api.deleteDownloadJob(jobId, deleteFile);
      addToast({ type: 'info', title: '任务已移除', message: '已从下载队列中移除任务' });
      fetchDownloadJobs();
    } catch (e) {
      addToast({ type: 'error', title: '移除任务失败', message: e.message });
    }
  };

  // 全部暂停
  const handlePauseAllDownloads = async () => {
    try {
      const res = await api.pauseAllDownloads();
      addToast({ type: 'info', title: '已全部暂停', message: `已暂停 ${res.pausedCount || 0} 个进行中的下载任务` });
      fetchDownloadJobs();
    } catch (e) {
      addToast({ type: 'error', title: '全部暂停失败', message: e.message });
    }
  };

  // 全部继续
  const handleResumeAllDownloads = async () => {
    try {
      const res = await api.resumeAllDownloads();
      addToast({ type: 'info', title: '已全部继续', message: `已恢复 ${res.resumedCount || 0} 个下载任务` });
      fetchDownloadJobs();
    } catch (e) {
      addToast({ type: 'error', title: '全部继续失败', message: e.message });
    }
  };

  // 清空已完成与异常任务
  const handleClearCompletedDownloads = async () => {
    try {
      const res = await api.clearCompletedDownloads();
      addToast({ type: 'info', title: '已清空队列', message: `已清理 ${res.clearedCount || 0} 条已完成/已取消记录` });
      fetchDownloadJobs();
    } catch (e) {
      addToast({ type: 'error', title: '清空失败', message: e.message });
    }
  };

  // 切换并持久化主题
  const handleThemeChange = async (newTheme) => {
    setTheme(newTheme);
    localStorage.setItem('winllamacppdeck_theme', newTheme);
    try {
      await handleSaveConfig({ theme: newTheme });
    } catch (e) {
      console.warn('Persisting theme to backend failed:', e);
    }
  };

  const handleClearLogs = async () => {
    try {
      await api.clearLogs();
      setLogs([]);
    } catch (e) {
      addToast({ type: 'error', title: '清空日志失败', message: e.message });
    }
  };

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      {/* 顶部导航 */}
      <Header
        pausedDownloads={downloadJobs.filter(job => job.restored && job.status === 'paused').length}
        theme={theme}
        onThemeChange={handleThemeChange}
        onDownloadClick={() => setIsDownloadOpen(true)}
        onSettingsClick={() => setIsSettingsOpen(true)}
        serverStatus={serverStatus}
        addToast={addToast}
      />

            {/* 主体内容 */}
      <main className="app-container" style={{ flex: 1, padding: '24px' }}>
        {config && (
          <HomeView
            config={config}
            models={models}
            serverStatus={serverStatus}
            logs={logs}
            onStartServer={handleStartServer}
            onStopServer={handleStopServer}
            onRestartServer={handleRestartServer}
            onLoadModels={handleLoadModels}
            onUnloadModels={handleUnloadModels}
            onUpdateModelMeta={handleUpdateModelMeta}
            onClearLogs={handleClearLogs}
            presetResetVersion={presetResetVersion}
            onDownloadClick={() => setIsDownloadOpen(true)}
            addToast={addToast}
          />
        )}
      </main>

      {/* Modals */}
      <SettingsModal
        onEnvironmentReady={fetchConfig}
        models={models}
        serverStatus={serverStatus}
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        config={config}
        configMeta={configMeta}
        theme={theme}
        onSaveConfig={handleSaveConfig}
        onResetConfig={handleResetConfig}
        onOpenFolder={handleOpenFolder}
        addToast={addToast}
      />

      <DownloadModal
        serverStatus={serverStatus}
        isOpen={isDownloadOpen}
        onClose={() => setIsDownloadOpen(false)}
        config={config}
        models={models}
        bookmarks={bookmarks}
        downloadJobs={downloadJobs}
        onStartDownload={handleStartDownload}
        onPauseDownload={handlePauseDownload}
        onResumeDownload={handleResumeDownload}
        onCancelDownload={handleCancelDownload}
        onDeleteJob={handleDeleteDownloadJob}
        onPauseAll={handlePauseAllDownloads}
        onResumeAll={handleResumeAllDownloads}
        onClearCompleted={handleClearCompletedDownloads}
        onSaveBookmark={handleSaveBookmark}
        onDeleteBookmark={handleDeleteBookmark}
        onResetBookmarks={handleResetBookmarks}
        onStartModel={handleStartSpecificModel}
        onDeleteModel={handleDeleteModel}
        onRefreshModels={fetchModels}
        onUpdateModelMeta={handleUpdateModelMeta}
        onOpenFolder={handleOpenFolder}
        onSaveConfig={handleSaveConfig}
        addToast={addToast}
      />

      {/* 浮动提示通知 */}
      <ToastContainer toasts={toasts} removeToast={removeToast} />
    </div>
  );
}
