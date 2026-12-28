import { useEffect, useRef, useState } from 'react';
import { FIXED_URLS, resumeOptions } from './mirrors.js';

// 切换标签页时保留当前镜像和未保存的凭据。
export default function useDownloadSettings({
  config, downloadJobs, onSaveConfig, onStartDownload, onResumeDownload, setActiveTab, addToast
}) {
  // HuggingFace 下载镜像源与 Token
  const [selectedMirror, setSelectedMirror] = useState(config?.hfMirror || 'https://hf-mirror.com');
  const [customMirrors, setCustomMirrors] = useState(
    (config?.customMirrors || []).filter(m => !FIXED_URLS.has(m))
  );
  const [isMirrorDropdownOpen, setIsMirrorDropdownOpen] = useState(false);
  const mirrorDropdownRef = useRef(null);

  const [hfToken, setHfToken] = useState('');
  const [isSavingHfConfig, setIsSavingHfConfig] = useState(false);
  const savedMirror = config?.hfMirror || 'https://hf-mirror.com';
  const [clearToken, setClearToken] = useState(false);
  const savedCustomMirrors = JSON.stringify(config?.customMirrors || []);

  useEffect(() => {
    setSelectedMirror(savedMirror);
  }, [savedMirror]);

  useEffect(() => {
    setHfToken('');
    setClearToken(false);
  }, [selectedMirror]);

  useEffect(() => {
    setCustomMirrors(JSON.parse(savedCustomMirrors).filter(m => !FIXED_URLS.has(m)));
  }, [savedCustomMirrors]);

  // 点击外部收起下拉框
  useEffect(() => {
    function handleClickOutside(event) {
      if (mirrorDropdownRef.current && !mirrorDropdownRef.current.contains(event.target)) {
        setIsMirrorDropdownOpen(false);
      }
    }
    if (isMirrorDropdownOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }
  }, [isMirrorDropdownOpen]);

  const resumeWithCurrentSettings = jobId => {
    const job = downloadJobs.find(item => item.id === jobId);
    return onResumeDownload?.(jobId, resumeOptions(job, selectedMirror, savedMirror, hfToken, clearToken));
  };

  // 写入失败时保留原列表、镜像选择及尚未保存的表单。
  const saveMirrors = async (hfMirror, nextList, credentials = {}) => {
    const urls = [...new Set([...FIXED_URLS, ...nextList])];
    await onSaveConfig?.({ hfMirror, customMirrors: urls, ...credentials });
    setCustomMirrors(nextList);
  };

  // 保存 HF 默认下载配置到 SQLite
  const handleSaveHfConfig = async () => {
    setIsSavingHfConfig(true);
    try {
      const cleanMirror = selectedMirror.trim() || 'https://hf-mirror.com';
      const nextList = FIXED_URLS.has(cleanMirror) || customMirrors.includes(cleanMirror)
        ? customMirrors : [...customMirrors, cleanMirror];
      await saveMirrors(cleanMirror, nextList, { hfToken: clearToken ? '' : hfToken.trim() || undefined });
      if (onSaveConfig) {
        setHfToken('');
        setClearToken(false);
        addToast?.({ type: 'success', title: '配置已保存', message: 'HuggingFace 镜像源与 Token 已持久化保存到系统配置' });
      }
    } catch (e) {
      addToast?.({ type: 'error', title: '保存失败', message: e.message });
    } finally {
      setIsSavingHfConfig(false);
    }
  };

  // 删除自定义保存的镜像源
  const handleDeleteCustomMirror = async (e, mirrorUrl) => {
    e.stopPropagation();
    const nextList = customMirrors.filter(m => m !== mirrorUrl);
    const nextSelected = selectedMirror === mirrorUrl ? 'https://hf-mirror.com' : selectedMirror;
    try {
      await saveMirrors(nextSelected, nextList);
      setSelectedMirror(current => current === mirrorUrl ? nextSelected : current);
      addToast?.({ type: 'info', title: '已移除下载源', message: `已从保存列表中移除 ${mirrorUrl}` });
    } catch (err) {
      addToast?.({ type: 'error', title: '删除失败', message: err.message });
    }
  };

  // 添加当前输入的网址为自定义镜像源
  const handleAddCurrentAsCustom = async () => {
    const clean = selectedMirror.trim();
    if (!clean) return;
    const isFixed = FIXED_URLS.has(clean);
    if (isFixed || customMirrors.includes(clean)) {
      addToast?.({ type: 'info', title: '提示', message: '该下载源已存在于列表中' });
      return;
    }
    try {
      await saveMirrors(clean, [...customMirrors, clean]);
      addToast?.({ type: 'success', title: '已保存', message: `已将 ${clean} 添加为常用下载源` });
    } catch (e) {
      addToast?.({ type: 'error', title: '保存失败', message: e.message });
    }
  };

  const startDownload = ({ repoId, filename }) => {
    onStartDownload({
      repoId, filename, endpoint: selectedMirror,
      token: clearToken ? '' : hfToken.trim() || undefined
    });
    setActiveTab('jobs');
  };

  return {
    startDownload, resumeWithCurrentSettings,
    settings: {
      selectedMirror, setSelectedMirror, customMirrors, clearToken, setClearToken,
      hfToken, setHfToken, isSavingHfConfig, mirrorDropdownRef, isMirrorDropdownOpen,
      setIsMirrorDropdownOpen, handleAddCurrentAsCustom, handleDeleteCustomMirror,
      handleSaveHfConfig
    }
  };
}
