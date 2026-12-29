import { copyText } from '../../utils/clipboard.js';

export function endpointActions({ config, serverStatus, isRunning, onClearLogs, addToast }) {
  const safeConnectHost = (h) => (!h || h === '0.0.0.0' || h === '::') ? '127.0.0.1' : h;

  const copyEndpoint = async () => {
    const ep = serverStatus?.endpoint || `http://${safeConnectHost(config.defaultHost)}:${config.defaultPort}`;
    try {
      await copyText(ep);
      addToast?.({ type: 'success', title: '已复制', message: `API 接口地址已复制: ${ep}` });
    } catch (e) {
      addToast?.({ type: 'error', title: '复制失败', message: e.message });
    }
  };

  // 1. 清空该监听端点的缓存（黑字按钮，直接执行）
  const handleClearCache = async () => {
    const ep = serverStatus?.endpoint || `http://${safeConnectHost(serverStatus?.host || config?.defaultHost)}:${serverStatus?.port || config?.defaultPort || 8080}`;

    // 清理 SessionStorage
    try {
      window.sessionStorage.clear();
    } catch (e) {
      console.warn('Clear sessionStorage failed:', e);
    }

    // 清理 CacheStorage (PWA / HTTP 缓存)
    try {
      if (window.caches) {
        const keys = await window.caches.keys();
        await Promise.all(keys.map(k => window.caches.delete(k)));
      }
    } catch (e) {
      console.warn('Clear caches failed:', e);
    }

    // 若 Llama 服务正在运行，发送指令重置槽位与 KV 缓存
    if (isRunning) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 2500);
        await fetch(`${ep}/slots/0?action=erase`, {
          method: 'POST',
          signal: controller.signal
        }).catch(() => {});
        clearTimeout(timeout);
      } catch (e) {
        // ignore network error
      }
    }

    addToast?.({
      type: 'success',
      title: '缓存已清空',
      message: `已成功清空监听端点 (${ep}) 的会话与临时 KV 缓存。`
    });
  };

  // 2. 清空该监听端点的数据（红字按钮，带二次确认提醒）
  const handleClearData = async () => {
    const ep = serverStatus?.endpoint || `http://${safeConnectHost(serverStatus?.host || config?.defaultHost)}:${serverStatus?.port || config?.defaultPort || 8080}`;

    const confirmed = window.confirm(
      `【清空数据确认】\n\n确定要彻底清空监听端点 (${ep}) 的所有本地数据吗？\n\n此操作将清空：\n• 浏览器本地存储 (LocalStorage / SessionStorage / IndexedDB)\n• 当前运行终端日志\n• Llama.cpp 上下文与槽位数据\n\n（你的系统基础设置与模型文件不会受影响）`
    );

    if (!confirmed) return;

    // 清理 SessionStorage
    try {
      window.sessionStorage.clear();
    } catch (e) {
      console.warn('Clear sessionStorage failed:', e);
    }

    // 清理 CacheStorage
    try {
      if (window.caches) {
        const keys = await window.caches.keys();
        await Promise.all(keys.map(k => window.caches.delete(k)));
      }
    } catch (e) {
      console.warn('Clear caches failed:', e);
    }

    // 清理 IndexedDB
    try {
      if (window.indexedDB && window.indexedDB.databases) {
        const dbs = await window.indexedDB.databases();
        dbs.forEach(db => {
          if (db.name) window.indexedDB.deleteDatabase(db.name);
        });
      }
    } catch (e) {
      console.warn('Clear indexedDB failed:', e);
    }

    // 清理 LocalStorage (保留主题)
    try {
      const savedTheme = localStorage.getItem('winllamacppdeck_theme');
      localStorage.clear();
      if (savedTheme) localStorage.setItem('winllamacppdeck_theme', savedTheme);
    } catch (e) {
      console.warn('Clear localStorage failed:', e);
    }

    // 清空日志
    try {
      await onClearLogs?.();
    } catch (e) {
      console.warn('Clear logs failed:', e);
    }

    // 重置 Llama 服务端槽位
    if (isRunning) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 2500);
        await fetch(`${ep}/slots/0?action=erase`, {
          method: 'POST',
          signal: controller.signal
        }).catch(() => {});
        clearTimeout(timeout);
      } catch (e) {
        // ignore
      }
    }

    addToast?.({
      type: 'success',
      title: '数据已彻底清空',
      message: `已成功清空端点 (${ep}) 关联的所有本地存储、会话及日志数据。`
    });
  };

  return { copyEndpoint, handleClearCache, handleClearData };
}
