import React, { useState, useEffect } from 'react';
import { 
  Settings, 
  Save, 
  CheckCircle2, 
  AlertCircle, 
  FolderOpen, 
  Code, 
  Copy, 
  ExternalLink, 
  ShieldCheck, 
  Globe,
  Sparkles,
  Download,
  RefreshCw,
  FolderSearch,
  FileCode,
  HardDrive,
  Database,
  RotateCcw,
  Palette,
  Sun,
  Moon,
  Monitor,
  Check,
  X
} from 'lucide-react';
import { api } from '../api/client.js';
import { copyText } from '../utils/clipboard.js';
import FileBrowserModal from './FileBrowserModal.jsx';

import { modelAlias, runningAlias } from '../utils/modelNames.js';

function EnvironmentSummary({ result, hasRuntime }) {
  const { hardware, backend, label } = result;
  const device = backend?.devices?.[0]?.split(' · ').pop()
    .replace(/^NVIDIA (GeForce )?/, '').replace(/ Laptop GPU$/, ' Laptop');
  const runtime = backend?.runtime || label;
  const cpuOnly = !hasRuntime && backend?.verified && !device;
  const routerWarning = result.compatibility?.router === 'unsupported';
  const StatusIcon = routerWarning ? AlertCircle : CheckCircle2;
  const summary = [
    cpuOnly ? 'CPU 模式' : device || hardware?.cards?.[0]?.name || 'llama-server ' + result.version,
    runtime,
    !hasRuntime && (backend?.pending ? '正在验证设备' : device ? 'GPU 可用' : !cpuOnly && 'GPU 待运行确认')
  ].filter(Boolean).join(' · ');
  return (
    <span role="status" style={{ display: 'flex', gap: 6, alignItems: 'center', minWidth: 0 }}>
      <StatusIcon size={15} style={{ color: cpuOnly || routerWarning ? '#d99b22' : 'var(--c-emerald)', flexShrink: 0 }} />
      <span>{routerWarning ? '缺少路由参数，请查看详情' : result.installed ? '已安装' : '检测通过'} · {summary}</span>
    </span>
  );
}

function EnvironmentDetails({ result }) {
  const compatibility = result.compatibility;
  const { hardware, backend, label, available, reason } = result;
  if (!hardware) return null;
  const hasDevices = backend?.devices.length > 0;
  const deviceStatus = backend?.pending ? '正在验证设备' : backend?.warning || (hasDevices ? backend.devices.join('、')
    : backend?.verified ? '未列出 GPU 设备，使用 CPU' : '未能确认计算设备');
  const runtime = label || backend?.runtime || (hasDevices ? '已安装的加速版本'
    : backend?.verified ? 'CPU' : '版本类型未知');
  const rows = [
    result.version && ['llama-server', result.version],
    result.buildTag && ['构建标签', result.buildTag],
    compatibility && ['多模型路由参数', compatibility.router === 'supported' ? '已识别预设文件与驻留数量参数'
      : compatibility.router === 'unsupported' ? '缺少 ' + compatibility.missing.join('、') + '，请切换版本或使用单模型模式'
      : '未能识别帮助信息，启动时保留原参数'],
    compatibility?.unavailable?.length > 0 && ['未列出的可选参数', compatibility.unavailable.join('、')],
    result.executablePath && ['检测路径', result.executablePath],
    ['处理器', hardware.cpu],
    ['显示适配器', hardware.cards.length ? hardware.cards.map(card =>
      card.name + (card.memory ? ' · ' + card.memory : '')).join('、') : '未检测到显卡或无法读取设备信息'],
    ['NVIDIA 驱动', hardware.driver || '未检测到可用的 NVIDIA 驱动'],
    ['驱动支持的 CUDA', hardware.cuda || '未检测到'],
    available?.length && ['可选 CUDA 包', available.join('、')],
    (backend || label) && [backend ? '所选程序版本' : '已选安装包', runtime],
    backend && ['可用计算设备', deviceStatus]
  ].filter(Boolean);
  return (
    <div style={{ marginTop: 10, fontSize: 12, lineHeight: 1.6, overflowWrap: 'anywhere' }}>
      <dl style={{ display: 'grid', gridTemplateColumns: 'max-content minmax(0, 1fr)', gap: '5px 16px', margin: 0 }}>
        {rows.map(([key, value]) => <React.Fragment key={key}>
          <dt style={{ color: 'var(--text-muted)' }}>{key}</dt>
          <dd style={{ margin: 0, fontWeight: 500 }}>{value}</dd>
        </React.Fragment>)}
      </dl>
      <div style={{ color: 'var(--text-muted)', marginTop: 8 }}>
        {reason || (backend ? '检测所选程序。更改启动路径后请保存个人配置。' : '')}
        {!reason && (hardware.cuda ? ' 点击安装后优先选不高于驱动报告版本的 CUDA 包，找不到时选纯 CPU 版。'
          : ' 点击安装后将选择纯 CPU 版，无需 CUDA。')}
      </div>
    </div>
  );
}

export default function SettingsModal({
  models = [],
  serverStatus,
  onEnvironmentReady,
  isOpen,
  onClose,
  config,
  configMeta = {},
  theme = 'system',
  onSaveConfig,
  onResetConfig,
  onOpenFolder,
  addToast
}) {
  const [activeTab, setActiveTab] = useState('core');
  const [showDetails, setShowDetails] = useState(false);
  const [environment, setEnvironment] = useState({ state: 'idle' });
  const [updateCheck, setUpdateCheck] = useState({ state: 'idle', data: null, error: '' });
  const [selectedReleaseTag, setSelectedReleaseTag] = useState('');
  const [selectedVariantId, setSelectedVariantId] = useState('');
  const checking = environment.state === 'running';
  const checkingUpdates = updateCheck.state === 'loading';
  useEffect(() => {
    if (!isOpen || !environment.backend?.pending) return;
    let stopped = false;
    let timer;
    const poll = async () => {
      const next = await api.environmentStatus().catch(() => null);
      if (stopped) return;
      if (next?.probeId !== environment.probeId) {
        setEnvironment(prev => prev === environment ? { ...prev, backend: { ...prev.backend, pending: false } } : prev);
      } else if (next.backend?.pending) {
        timer = setTimeout(poll, 300);
      } else {
        setEnvironment(prev => prev === environment ? next : prev);
      }
    };
    timer = setTimeout(poll, 150);
    return () => { stopped = true; clearTimeout(timer); };
  }, [environment, isOpen]);
  const refreshedPath = React.useRef(null);
  const checkGeneration = React.useRef(0);
  const [formData, setFormData] = useState({
    theme: 'system',
    executablePath: '',
    modelsPath: '',
    defaultHost: '127.0.0.1',
    defaultPort: 8080,
    hfMirror: 'https://hf-mirror.com',

    hideOfficialPresets: false,
    serverMode: 'router',
    routerConfig: {
      modelsMax: 5,
      modelsAutoload: true,
      sleepIdleSeconds: -1
    }
  });

  const [pathCheck, setPathCheck] = useState(null);
  const liveLayers = serverStatus?.runtimeExecutable === formData.executablePath ? serverStatus?.gpuLayers || [] : [];
  const pathMissing = !formData.executablePath.trim() || (pathCheck?.path === formData.executablePath
    ? !pathCheck.exists
    : formData.executablePath === config?.executablePath && configMeta.exeExists === false);

  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [activeCodeTab, setActiveCodeTab] = useState('python');

  // 文件/目录树浏览弹窗状态
  const [browserModal, setBrowserModal] = useState({
    isOpen: false,
    mode: 'folder',
    title: '',
    initialPath: '',
    filterExt: '',
    targetField: ''
  });

  useEffect(() => {
    if (refreshedPath.current) {
      const preserveDraft = isOpen && config?.executablePath === refreshedPath.current;
      refreshedPath.current = null;
      if (preserveDraft) return;
    }
    if (isOpen && config) {
      checkGeneration.current++;
      setEnvironment(prev => {
        if (prev.installing) return prev;
        const path = prev.executablePath ?? prev.requested;
        return prev.state === 'running' || (path !== undefined && path !== config.executablePath) ? { state: 'idle' } : prev;
      });
      setFormData({
        theme: config.theme || theme || 'system',
        executablePath: config.executablePath || '',
        modelsPath: config.modelsPath || '',
        defaultHost: config.defaultHost || '127.0.0.1',
        defaultPort: config.defaultPort || 8080,
        hfMirror: config.hfMirror || 'https://hf-mirror.com',

        hideOfficialPresets: config.hideOfficialPresets === true,
        serverMode: config.serverMode === 'single' ? 'single' : 'router',
        routerConfig: {
          modelsMax: config.routerConfig?.modelsMax ?? 5,
          modelsAutoload: config.routerConfig?.modelsAutoload !== false,
          sleepIdleSeconds: config.routerConfig?.sleepIdleSeconds ?? -1
        }
      });
    }
  }, [isOpen, config, theme]);

  const handleResetDefaults = async () => {
    if (!window.confirm('确定要清空 SQLite 个人参数并恢复为出厂默认初始化配置 (JSON) 吗？主题也将重置为系统默认。')) {
      return;
    }
    setResetting(true);
    try {
      if (onResetConfig) {
        await onResetConfig();
      }
    } catch (e) {
      addToast?.({ type: 'error', title: '重置失败', message: e.message });
    } finally {
      setResetting(false);
    }
  };

  const [picking, setPicking] = useState(null);
  useEffect(() => {
    if (isOpen && activeTab === 'core') api.preparePicker().catch(() => {});
  }, [isOpen, activeTab]);

  const selectPath = async mode => {
    if (picking) return;
    const file = mode === 'file';
    const targetField = file ? 'executablePath' : 'modelsPath';
    const initialPath = formData[targetField] || '';
    const title = file ? '选择 llama-server.exe 可执行文件' : '选择本地 GGUF 模型存储目录';
    setPicking(mode);
    try {
      const result = file ? await api.selectFile({ title, initialPath }) : await api.selectFolder({ title, initialPath });
      if (result.busy) {
        addToast?.({ type: 'info', title: '已有选择窗口', message: '请先完成或取消当前选择' });
      } else if (result.error) {
        throw new Error(result.error);
      } else if (result.success && result.path) {
        if (file) {
          setPathCheck({ path: result.path, exists: true });
          setEnvironment({ state: 'idle' });
          setUpdateCheck({ state: 'idle', data: null, error: '' });
        }
        setFormData(prev => ({ ...prev, [targetField]: result.path }));
        addToast?.({ type: 'success', title: file ? '已选择文件' : '已选择模型目录', message: result.path });
      }
    } catch {
      setBrowserModal({ isOpen: true, mode, title, initialPath, filterExt: file ? '.exe' : '', targetField });
    } finally {
      setPicking(null);
    }
  };

  const checkEnvironment = async (install = false, tag = null, cuda = null) => {
    const generation = ++checkGeneration.current;
    const stale = () => !install && generation !== checkGeneration.current;
    setShowDetails(false);
    setEnvironment({
      state: 'running',
      installing: install,
      tag: tag || null,
      message: install && tag ? `正在准备下载版本 ${tag}…` : '正在检测本地环境…'
    });
    try {
      const selectedPath = formData.executablePath.trim();
      let result = install
        ? await api.installEnvironment(selectedPath, tag, cuda)
        : await api.checkEnvironment(selectedPath);
      while (result.state === 'running') {
        if (stale()) return;
        setEnvironment(result);
        await new Promise(resolve => setTimeout(resolve, install ? 750 : 150));
        result = await api.environmentStatus();
      }
      if (stale()) return;
      if (result.requested !== selectedPath) {
        throw new Error('检测结果与所选路径不一致，请重新启动控制台后再检测');
      }
      if (result.state === 'missing') setPathCheck({ path: formData.executablePath, exists: false });
      if (result.state === 'error' && result.executablePath && selectedPath) {
        setPathCheck({ path: formData.executablePath, exists: true });
      }
      if (result.state === 'error' || result.state === 'missing') {
        setEnvironment(result);
        return;
      }
      if (result.state !== 'ready') throw new Error('检测中断，请重试');
      setFormData(prev => ({ ...prev, executablePath: result.executablePath }));
      setPathCheck({ path: result.executablePath, exists: true });
      if (install) {
        setUpdateCheck({ state: 'idle', data: null, error: '' });
        addToast?.({
          type: 'success',
          title: 'llama.cpp 更新完成',
          message: `已切换至 ${result.tag || result.version}：${result.executablePath}`
        });
      }
      // 检测草稿路径不刷新已保存的配置，避免覆盖用户的其他输入。
      if (install || !selectedPath) {
        refreshedPath.current = result.executablePath;
        await onEnvironmentReady();
      }
      setEnvironment(result);
    } catch (err) {
      if (!stale()) setEnvironment({ state: 'error', message: err.message });
    }
  };

  const handleCheckUpdates = async () => {
    setUpdateCheck({ state: 'loading', data: null, error: '' });
    try {
      const selectedPath = formData.executablePath.trim();
      const res = await api.checkEnvironmentUpdates(selectedPath);
      const list = Array.isArray(res.releases) ? res.releases : [];
      const first = list[0];
      setSelectedReleaseTag(first?.tag || '');
      const defaultVariant = first?.variants?.find(v => v.recommended) || first?.variants?.[0];
      setSelectedVariantId(defaultVariant?.id || first?.cuda || '');
      setUpdateCheck({ state: 'ready', data: res, error: '' });
    } catch (err) {
      setUpdateCheck({ state: 'error', data: null, error: err.message || '检查更新失败' });
    }
  };

  const handleAutoDetect = async () => {
    setDetecting(true);
    try {
      let res;
      try {
        res = await api.detectPaths();
      } catch (e1) {
        const configRes = await api.getConfig();
        if (configRes.success && configRes.detected) {
          res = configRes;
        } else if (configRes.success && configRes.config) {
          res = {
            success: true,
            detected: {
              executablePath: configRes.config.executablePath,
              modelsPath: configRes.config.modelsPath
            },
            validation: configRes.validation
          };
        } else {
          throw e1;
        }
      }

      if (res && res.success && res.detected) {
        const { executablePath, modelsPath } = res.detected;
        const { exeExists, modelsDirExists } = res.validation || {};
        if (typeof exeExists === 'boolean') {
          setPathCheck({ path: executablePath, exists: exeExists });
          if (exeExists || environment.state === 'ready') setEnvironment({ state: 'idle' });
        }

        setFormData(prev => ({
          ...prev,
          executablePath: executablePath || prev.executablePath,
          modelsPath: modelsPath || prev.modelsPath
        }));

        if (exeExists && modelsDirExists) {
          addToast?.({
            type: 'success',
            title: '自动扫描成功',
            message: '已成功自动识别到 llama-server 及本地模型库路径！'
          });
        } else if (exeExists) {
          addToast?.({
            type: 'info',
            title: '扫描完成',
            message: `已找到 llama-server (${executablePath})，未找到 models 目录`
          });
        } else if (modelsDirExists) {
          addToast?.({
            type: 'info',
            title: '扫描完成',
            message: `已找到模型库目录 (${modelsPath})，未找到 llama-server`
          });
        } else {
          addToast?.({
            type: 'warning',
            title: '已生成推导路径',
            message: '未能自动发现已存在的文件，已填入默认相对推导路径，请确认。'
          });
        }
      }
    } catch (err) {
      addToast?.({ type: 'error', title: '扫描失败', message: err.message });
    } finally {
      setDetecting(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSaveConfig(formData);
      addToast?.({ type: 'success', title: '保存成功', message: '系统设置与核心参数已成功持久化到 SQLite' });
    } catch (err) {
      addToast?.({ type: 'error', title: '保存失败', message: err.message });
    } finally {
      setSaving(false);
    }
  };

  const copyCode = async (text) => {
    try {
      await copyText(text);
      addToast?.({ type: 'success', title: '已复制', message: '代码示例已复制到剪贴板' });
    } catch (e) {
      addToast?.({ type: 'error', title: '复制失败', message: e.message });
    }
  };

  const displayHost = (!formData.defaultHost || formData.defaultHost === '0.0.0.0' || formData.defaultHost === '::')
    ? '127.0.0.1'
    : formData.defaultHost;
  const currentEndpoint = `http://${displayHost}:${formData.defaultPort || 8080}`;

  const exampleFile = serverStatus?.activeModel || config?.activeModel || 'Qwen3.8-9B-Q4_K_M.gguf';
  const activeAliasExample = runningAlias(serverStatus, exampleFile)
    || modelAlias(models.find(m => m.filename === exampleFile) || { filename: exampleFile });

  const pythonSnippet = `from openai import OpenAI

# 连接本地单端口多模型路由网关 (Router Mode)
client = OpenAI(
    base_url="${currentEndpoint}/v1",
    api_key="no-key-required"
)

# 1. 调用指定对话大模型（支持多模型同时驻留，通过 model 别名区分）
response = client.chat.completions.create(
    model="${activeAliasExample}",
    messages=[
        {"role": "system", "content": "You are a helpful assistant."},
        {"role": "user", "content": "你好！请写一段快速排序的 Python 实现。"}
    ],
    temperature=0.7,
    stream=True
)

for chunk in response:
    content = chunk.choices[0].delta.content or ""
    print(content, end="", flush=True)

# 2. 同一端口直接调用并行开启的向量模型 (例如 Qwen3-Embedding-0.6B-Q8_0)
# emb = client.embeddings.create(model="Qwen3-Embedding-0.6B-Q8_0", input="检索文本")
`;

  const curlSnippet = `# 查看路由网关内所有模型及实时加载状态 (loaded / unloaded)
curl ${currentEndpoint}/models

# 调用指定模型进行对话（若开启按需加载，未驻留模型会自动唤醒）
curl ${currentEndpoint}/v1/chat/completions \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${activeAliasExample}",
    "messages": [{"role": "user", "content": "你好，请做个自我介绍"}],
    "temperature": 0.7
  }'`;

  if (!isOpen) return null;

  return (
    <div style={{
      position: 'fixed',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: 'rgba(0,0,0,0.65)',
      backdropFilter: 'blur(8px)',
      zIndex: 1000,
      display: 'flex',
      justifyContent: 'center',
      alignItems: 'center',
      padding: '20px'
    }}>
      {/* 严格固定尺寸的设置面板外框 */}
      <div className="glass-panel" style={{
        width: '880px',
        maxWidth: '95vw',
        height: '590px',
        maxHeight: '90vh',
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        boxShadow: '0 20px 50px rgba(0,0,0,0.4)',
        border: '1px solid var(--border-color)',
        background: 'var(--bg-card)'
      }}>
        {/* 顶部标题栏 */}
        <div style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          padding: '14px 20px',
          borderBottom: '1px solid var(--border-color)',
          background: 'var(--bg-card)'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Settings size={18} style={{ color: 'var(--c-llama-sky)' }} />
            <h2 style={{ fontSize: '16px', fontWeight: 700, margin: 0, color: 'var(--text-main)' }}>
              系统设置
            </h2>
          </div>
          <button 
            onClick={onClose} 
            className="btn btn-ghost" 
            style={{ padding: '4px 8px', fontSize: '16px', lineHeight: 1 }}
            title="关闭窗口"
          >
            <X size={18} />
          </button>
        </div>

        {/* 主体分栏：左侧导航 + 右侧内容面板 */}
        <div style={{ display: 'flex', flex: 1, overflow: 'hidden' }}>
          {/* 左侧侧边栏 */}
          <div style={{
            width: '210px',
            minWidth: '210px',
            background: 'var(--bg-subtle)',
            borderRight: '1px solid var(--border-color)',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            padding: '12px'
          }}>
            {/* Tab 导航项 */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              {[
                ['core', FolderOpen, '运行环境与目录'],
                ['service', Monitor, '服务监听与网络'],
                ['api', Globe, 'API 接口与接入']
              ].map(([id, Icon, label]) => (
                <button key={id} type="button" onClick={() => setActiveTab(id)}
                  aria-pressed={activeTab === id}
                  style={{
                    display: 'flex', alignItems: 'center', gap: '10px', padding: '10px 12px',
                    borderRadius: '6px', border: 'none', cursor: 'pointer', fontSize: '13px',
                    fontWeight: activeTab === id ? 600 : 500,
                    background: activeTab === id ? 'var(--primary)' : 'transparent',
                    color: activeTab === id ? '#FFFFFF' : 'var(--text-muted)'
                  }}>
                  <Icon size={16} />
                  <span>{label}</span>
                </button>
              ))}
            </div>

            {/* 侧边栏底部状态指示 */}
            <div style={{
              padding: '10px 12px',
              background: 'var(--bg-card)',
              borderRadius: '6px',
              border: '1px solid var(--border-color)',
              display: 'flex',
              flexDirection: 'column',
              gap: '6px'
            }}>
              <div style={{ fontSize: '11px', color: 'var(--text-dim)', fontWeight: 600 }}>配置存储模式</div>
              <span 
                className={`badge ${configMeta.isCustomized ? 'badge-amber' : 'badge-emerald'}`} 
                style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '3px 8px', fontSize: '11px', width: 'fit-content' }}
                title={configMeta.isCustomized ? '已启用 SQLite 个人易变参数覆盖' : '使用出厂 JSON 初始化参数'}
              >
                <Database size={12} />
                {configMeta.isCustomized ? 'SQLite 个人参数' : 'JSON 出厂默认'}
              </span>
            </div>
          </div>

          {/* 右侧主工作区 */}
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', background: 'var(--bg-card)' }}>
            {activeTab !== 'api' && (
              <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', flex: 1, overflow: 'hidden' }}>
                {/* 可滚动表单区域 */}
                <div key={activeTab} style={{ flex: 1, overflowY: 'auto', padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
                  {activeTab === 'core' ? <>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '2px' }}>
                    <div>
                      <h3 style={{ fontSize: '15px', fontWeight: 700, margin: 0, color: 'var(--text-main)' }}>运行环境与目录</h3>

                    </div>

                    <button
                      type="button"
                      onClick={handleAutoDetect}
                      disabled={detecting || checking}
                      className="btn btn-secondary"
                      style={{
                        padding: '5px 12px',
                        fontSize: '12px',
                        color: 'var(--c-llama-sky)',
                        borderColor: 'rgba(14, 165, 233, 0.4)',
                        background: 'rgba(14, 165, 233, 0.08)'
                      }}
                    >
                      <Sparkles size={14} />
                      {detecting ? '正在扫描...' : '自动扫描路径'}
                    </button>
                  </div>

                  <div style={{ background: 'var(--bg-subtle)', border: '1px solid var(--border-color)', borderRadius: 8, padding: '9px 12px' }}>
                    <div style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 12, lineHeight: 1.5 }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        {environment.state === 'ready' ? <EnvironmentSummary result={environment} hasRuntime={liveLayers.length > 0} />
                          : environment.state === 'missing'
                            ? <span role="status" style={{ color: 'var(--c-rose)' }}>{environment.canInstall ? '未找到可用的 llama.cpp，请点击安装或重新选择文件。' : '未找到可用的 llama.cpp，请重新选择文件。'}</span>
                            : environment.installing ? '安装 llama.cpp' : '仅检测本机显卡、驱动和 llama.cpp。'}
                      </div>
                      {environment.hardware && (
                        <button type="button" className="btn btn-ghost" style={{ fontSize: 12, padding: '4px 6px' }}
                          aria-expanded={showDetails} onClick={() => setShowDetails(open => !open)}>
                          {showDetails ? '收起' : '详情'}
                        </button>
                      )}
                      <button type="button" className={environment.canInstall ? 'btn btn-ghost' : 'btn btn-primary'}
                        style={{ flexShrink: 0, fontSize: 12, padding: '5px 10px' }}
                        disabled={checking || checkingUpdates || detecting || saving || resetting || !!picking} onClick={() => checkEnvironment()}>
                        <RefreshCw size={14} />{checking ? (environment.installing ? '安装中…' : '检测中…') : '环境检测'}
                      </button>
                      <button type="button" className="btn btn-secondary"
                        style={{ flexShrink: 0, fontSize: 12, padding: '5px 10px' }}
                        disabled={checking || checkingUpdates || detecting || saving || resetting || !!picking}
                        onClick={handleCheckUpdates}
                        title="查询 GitHub 官方最近 5 个 llama.cpp 版本并选择下载更新">
                        <Download size={14} />{checkingUpdates ? '检查中…' : '检查更新'}
                      </button>
                      {(environment.canInstall || (environment.state === 'error' && environment.installing)) && (
                        <button type="button" className="btn btn-primary" style={{ flexShrink: 0, fontSize: 12, padding: '5px 10px' }}
                          disabled={checking || checkingUpdates || detecting || saving || resetting || !!picking} onClick={() => checkEnvironment(true)}
                          title="从 GitHub 官方发布页下载并安装匹配的 Windows 版本">
                          <Download size={14} />{environment.canInstall ? '下载安装' : '重试安装'}
                        </button>
                      )}
                    </div>
                    {updateCheck.state === 'error' && (
                      <div role="status" style={{ marginTop: 8, fontSize: 12, color: 'var(--c-rose)', overflowWrap: 'anywhere' }}>
                        检查更新失败：{updateCheck.error}
                      </div>
                    )}
                    {updateCheck.state === 'ready' && updateCheck.data && (() => {
                      const info = updateCheck.data;
                      const list = info.releases || [];
                      const chosen = list.find(r => r.tag === selectedReleaseTag) || list[0];
                      const variants = chosen?.variants?.length
                        ? chosen.variants
                        : (chosen ? [{ id: chosen.cuda || 'auto', label: chosen.label, targetDir: chosen.targetDir, recommended: true }] : []);
                      const chosenVariant = variants.find(v => v.id === selectedVariantId)
                        || variants.find(v => v.recommended)
                        || variants[0];
                      const currentLabel = [info.currentTag, info.currentRuntime].filter(Boolean).join(' · ');
                      const driverCuda = info.hardware?.cuda;
                      return (
                        <div style={{
                          marginTop: 10,
                          padding: '9px 10px',
                          borderRadius: 6,
                          background: 'var(--bg-card)',
                          border: '1px solid var(--border-color)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 8,
                          fontSize: 12
                        }}>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                            <span style={{ fontWeight: 600, color: info.hasUpdate ? 'var(--c-llama-sky)' : 'var(--c-emerald)' }}>
                              {info.hasUpdate
                                ? `发现新版本 ${info.latestTag}${currentLabel ? `（当前 ${currentLabel}）` : '（未检测到本地版本）'}`
                                : `当前已是最新版本 ${currentLabel || info.latestTag || ''}（可切换最近 5 个版本）`}
                            </span>
                            <button
                              type="button"
                              className="btn btn-ghost"
                              style={{ padding: '2px 5px', fontSize: 11 }}
                              onClick={() => setUpdateCheck({ state: 'idle', data: null, error: '' })}
                              title="收起更新列表"
                            >
                              <X size={13} />
                            </button>
                          </div>
                          {list.length > 0 && (
                            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                              <select
                                aria-label="选择 llama.cpp 版本"
                                className="input-text"
                                style={{ flex: '1 1 170px', minWidth: 160, fontSize: 12, padding: '5px 8px' }}
                                disabled={checking || info.pinned}
                                value={selectedReleaseTag || list[0].tag}
                                onChange={(e) => {
                                  const nextTag = e.target.value;
                                  setSelectedReleaseTag(nextTag);
                                  const nextItem = list.find(r => r.tag === nextTag);
                                  const nextVariants = nextItem?.variants || [];
                                  if (nextVariants.length && !nextVariants.some(v => v.id === selectedVariantId)) {
                                    const def = nextVariants.find(v => v.recommended) || nextVariants[0];
                                    setSelectedVariantId(def?.id || '');
                                  }
                                }}
                              >
                                {list.map((item, idx) => (
                                  <option key={item.tag} value={item.tag}>
                                    {item.tag}
                                    {item.publishedAt ? ` · ${item.publishedAt.slice(0, 10)}` : ''}
                                    {idx === 0 ? ' (最新/默认)' : ''}
                                    {item.isCurrent ? ' [当前版本]' : ''}
                                  </option>
                                ))}
                              </select>
                              {variants.length > 0 && (
                                <select
                                  aria-label="选择运行库版本"
                                  className="input-text"
                                  style={{ flex: '1 1 160px', minWidth: 150, fontSize: 12, padding: '5px 8px' }}
                                  disabled={checking || info.pinned}
                                  value={chosenVariant?.id || ''}
                                  onChange={(e) => setSelectedVariantId(e.target.value)}
                                >
                                  {variants.map(v => (
                                    <option key={v.id} value={v.id}>
                                      {v.label}
                                      {v.recommended ? ' (推荐)' : ''}
                                      {v.higherThanDriver && driverCuda ? ` (高于驱动 ${driverCuda})` : ''}
                                      {v.isCurrent ? ' [当前]' : ''}
                                    </option>
                                  ))}
                                </select>
                              )}
                              <button
                                type="button"
                                className="btn btn-primary"
                                style={{ flexShrink: 0, fontSize: 12, padding: '5px 12px' }}
                                disabled={checking || info.pinned || !chosen}
                                onClick={() => checkEnvironment(true, chosen.tag, chosenVariant?.id)}
                                title={info.pinned ? '已通过环境变量 LLAMA_SERVER_EXECUTABLE 固定路径，无法切换' : '下载所选版本并自动切换路径'}
                              >
                                <Download size={14} />下载所选版本
                              </button>
                            </div>
                          )}
                          {chosenVariant && (
                            <div style={{ color: 'var(--text-muted)', fontSize: 11.5, overflowWrap: 'anywhere' }}>
                              安装目标：{chosenVariant.targetDir}
                              {info.usesDefaultDir ? '（未找到原目录，将按项目默认目录配置）' : '（下载到原引擎同级目录）'}
                            </div>
                          )}
                        </div>
                      );
                    })()}
                    {liveLayers.map(({ id, layers }) => (
                      <div key={id} style={{ marginTop: 6, fontSize: 12, overflowWrap: 'anywhere' }}>
                        {id} · {layers.startsWith('0/') ? '未卸载模型层到 GPU' : 'GPU 加速运行中'} · GPU 层数 {layers}
                      </div>
                    ))}
                    {showDetails && <EnvironmentDetails result={environment} />}
                    {(checking || environment.state === 'error') && (
                      <div role="status" style={{ marginTop: 10, fontSize: 12, overflowWrap: 'anywhere',
                        color: environment.state === 'error' ? 'var(--c-rose)' : 'var(--text-main)' }}>
                        {environment.message}
                        {environment.state === 'error' && (
                          <div style={{ color: 'var(--text-muted)', marginTop: 6 }}>
                            手动安装可前往 <a href="https://github.com/ggml-org/llama.cpp/releases" target="_blank"
                              rel="noopener noreferrer" style={{ color: 'var(--c-llama-sky)' }}>官方发布页</a>，
                            解压后选择 llama-server.exe 并保存配置。
                          </div>
                        )}
                        {checking && environment.percent != null && <>
                          <span> {environment.percent}%</span>
                          <progress value={environment.percent} max={100} style={{ width: '100%' }} />
                        </>}
                      </div>
                    )}
                  </div>

                  {/* llama-server.exe 路径 */}
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '5px' }}>
                      <label htmlFor="llama-executable" className="input-label" style={{ margin: 0, color: pathMissing ? 'var(--c-rose)' : undefined }}>
                        llama-server.exe 可执行文件完整路径{pathMissing && '（未找到）'}
                      </label>
                      <div style={{ display: 'flex', gap: '6px' }}>
                        <button
                          type="button"
                          onClick={() => selectPath('file')}
                          disabled={!!picking || checking}
                          className="btn btn-primary"
                          style={{ fontSize: '11.5px', padding: '2px 8px' }}
                        >
                          <FolderOpen size={12} />
                          {picking === 'file' ? '等待选择…' : '选择文件'}
                        </button>
                        <button
                          type="button"
                          disabled={checking}
                          onClick={() => {
                            setBrowserModal({
                              isOpen: true,
                              mode: 'file',
                              title: '浏览选择 llama-server.exe 文件',
                              initialPath: formData.executablePath || '',
                              filterExt: '.exe',
                              targetField: 'executablePath'
                            });
                          }}
                          className="btn btn-secondary"
                          style={{ fontSize: '11.5px', padding: '2px 8px' }}
                          title="可视化树形浏览"
                        >
                          <FolderSearch size={12} />
                          树形浏览
                        </button>
                      </div>
                    </div>
                    <input
                      type="text"
                      id="llama-executable"
                      readOnly={checking}
                      aria-invalid={pathMissing}
                      value={formData.executablePath}
                      onChange={(e) => {
                        setFormData({ ...formData, executablePath: e.target.value });
                        if (!checking) {
                          setEnvironment({ state: 'idle' });
                          setUpdateCheck({ state: 'idle', data: null, error: '' });
                        }
                      }}
                      className="input-text"
                      style={{ fontFamily: 'var(--font-mono)', fontSize: '12.5px', padding: '7px 10px' }}
                      placeholder="例如: D:\99_lamma\lamma\llama-b9994-bin-win-cuda-13.3-x64\llama-server.exe"
                    />
                  </div>

                  {/* 模型存放目录 */}
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '5px' }}>
                      <label className="input-label" style={{ margin: 0 }}>
                        本地 GGUF 模型存储目录 (扫描与下载存放路径):
                      </label>
                      <div style={{ display: 'flex', gap: '6px' }}>
                        <button
                          type="button"
                          onClick={() => selectPath('folder')}
                          disabled={!!picking}
                          className="btn btn-primary"
                          style={{ fontSize: '11.5px', padding: '2px 8px' }}
                        >
                          <FolderOpen size={12} />
                          {picking === 'folder' ? '等待选择…' : '选择文件夹'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setBrowserModal({
                              isOpen: true,
                              mode: 'folder',
                              title: '浏览选择模型存储目录',
                              initialPath: formData.modelsPath || '',
                              filterExt: '',
                              targetField: 'modelsPath'
                            });
                          }}
                          className="btn btn-secondary"
                          style={{ fontSize: '11.5px', padding: '2px 8px' }}
                          title="可视化树形浏览"
                        >
                          <FolderSearch size={12} />
                          树形浏览
                        </button>
                      </div>
                    </div>
                    <input
                      type="text"
                      value={formData.modelsPath}
                      onChange={(e) => setFormData({ ...formData, modelsPath: e.target.value })}
                      className="input-text"
                      style={{ fontFamily: 'var(--font-mono)', fontSize: '12.5px', padding: '7px 10px' }}
                      placeholder="例如: D:\99_lamma\models"
                    />
                  </div>

                  </> : <>
                  <div>
                    <h3 style={{ fontSize: 15, margin: 0 }}>服务监听与网络</h3>
                    <p style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 4 }}>
                      配置模型服务的访问范围、端口和多模型路由。监听设置在下次启动模型服务时生效。
                    </p>
                  </div>
                  {/* 监听 Host 与 Port */}
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' }}>
                    <div>
                      <label className="input-label">默认服务监听 Host:</label>
                      <select
                        value={formData.defaultHost}
                        onChange={(e) => setFormData({ ...formData, defaultHost: e.target.value })}
                        className="input-select"
                        style={{ fontSize: '12.5px', padding: '7px 10px' }}
                      >
                        <option value="127.0.0.1">127.0.0.1 (仅允许本机访问，安全)</option>
                        <option value="0.0.0.0">0.0.0.0 (允许局域网其他设备访问)</option>
                      </select>
                    </div>

                    <div>
                      <label className="input-label">默认服务监听端口 (Port):</label>
                      <input
                        type="number"
                        value={formData.defaultPort}
                        onChange={(e) => setFormData({ ...formData, defaultPort: parseInt(e.target.value, 10) || 8080 })}
                        className="input-text"
                        style={{ fontSize: '12.5px', padding: '7px 10px' }}
                      />
                    </div>
                  </div>

                  {/* 多模型路由策略配置 (Router Mode) */}
                  <div style={{
                    padding: '13px 14px',
                    borderRadius: '8px',
                    background: 'var(--bg-subtle)',
                    border: '1px solid var(--border-color)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '12px'
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: '13px', color: 'var(--text-main)' }}>
                          多模型并行与路由网关模式 (Llama Router Mode)
                        </div>
                        <div style={{ fontSize: '11px', color: 'var(--text-dim)', marginTop: '2px' }}>
                          单端口同时托管多个对话模型与 Embedding 模型，支持中途暂停全部模型、多选批量启动与 LRU 自动显存淘汰
                        </div>
                      </div>

                      <select
                        value={formData.serverMode}
                        onChange={(e) => setFormData({ ...formData, serverMode: e.target.value })}
                        className="input-select"
                        style={{ width: 'auto', minWidth: '230px', fontSize: '12px', padding: '5px 8px', fontWeight: 600 }}
                      >
                        <option value="router">Router 多模型动态路由网关 (推荐)</option>
                        <option value="single">Single 传统单模型独占模式</option>
                      </select>
                    </div>

                    {formData.serverMode === 'router' && (
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', paddingTop: '6px', borderTop: '1px dashed var(--border-color)' }}>
                        <div>
                          <label className="input-label" style={{ fontSize: '11.5px', marginBottom: '4px' }}>
                            最大同时驻留显存模型数 (--models-max):
                          </label>
                          <input
                            type="number"
                            min="0"
                            max="32"
                            value={formData.routerConfig?.modelsMax ?? 5}
                            onChange={(e) => {
                              const val = parseInt(e.target.value, 10);
                              setFormData({
                                ...formData,
                                routerConfig: {
                                  ...formData.routerConfig,
                                  modelsMax: Number.isNaN(val) ? 5 : Math.max(0, val)
                                }
                              });
                            }}
                            className="input-text"
                            style={{ fontSize: '12px', padding: '5px 8px' }}
                            title="默认 5 个；设为 0 表示不限制上限，超出上限时按 LRU 自动卸载最久未使用的模型"
                          />
                          <div style={{ fontSize: '10.5px', color: 'var(--text-dim)', marginTop: '3px' }}>
                            默认 5 个（设为 0 表示不限制，超出自动按 LRU 释放旧模型）
                          </div>
                        </div>

                        <div>
                          <label className="input-label" style={{ fontSize: '11.5px', marginBottom: '4px' }}>
                            空闲自动休眠秒数 (--sleep-idle-seconds):
                          </label>
                          <input
                            type="number"
                            min="-1"
                            max="86400"
                            value={formData.routerConfig?.sleepIdleSeconds ?? -1}
                            onChange={(e) => {
                              const val = parseInt(e.target.value, 10);
                              setFormData({
                                ...formData,
                                routerConfig: {
                                  ...formData.routerConfig,
                                  sleepIdleSeconds: Number.isNaN(val) ? -1 : val
                                }
                              });
                            }}
                            className="input-text"
                            style={{ fontSize: '12px', padding: '5px 8px' }}
                            title="-1 表示不自动休眠常驻显存；例如填 300 表示空闲 5 分钟后自动休眠释放显存"
                          />
                          <div style={{ fontSize: '10.5px', color: 'var(--text-dim)', marginTop: '3px' }}>
                            -1 表示常驻不休眠；正整数（如 300）表示空闲超时自动释放
                          </div>
                        </div>

                        <label style={{
                          gridColumn: '1 / -1',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '8px',
                          cursor: 'pointer',
                          fontSize: '12px',
                          color: 'var(--text-main)',
                          fontWeight: 600
                        }}>
                          <input
                            type="checkbox"
                            checked={formData.routerConfig?.modelsAutoload !== false}
                            onChange={(e) => setFormData({
                              ...formData,
                              routerConfig: {
                                ...formData.routerConfig,
                                modelsAutoload: e.target.checked
                              }
                            })}
                            style={{ width: '15px', height: '15px', accentColor: 'var(--primary)' }}
                          />
                          <span>允许外部 OpenAI API 请求到达时按需自动唤醒未加载模型 (--models-autoload)</span>
                        </label>
                      </div>
                    )}
                  </div>

                  {/* 屏蔽官方预设方案开关 */}
                  <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '12px 14px',
                    borderRadius: '8px',
                    background: 'var(--bg-subtle)',
                    border: `1px solid ${formData.hideOfficialPresets ? 'rgba(14, 165, 233, 0.4)' : 'var(--border-color)'}`
                  }}>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: '12.5px', color: 'var(--text-main)' }}>
                        屏蔽官方预设方案
                      </div>
                      <div style={{ fontSize: '11px', color: 'var(--text-dim)', marginTop: '2px', lineHeight: '1.4' }}>
                        开启后，启动参数中的"官方"预设方案将不再显示，仅保留你自定义的预设方案
                      </div>
                    </div>
                    <label style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', cursor: 'pointer', flexShrink: 0 }}>
                      <input
                        type="checkbox"
                        checked={formData.hideOfficialPresets}
                        onChange={(e) => setFormData({ ...formData, hideOfficialPresets: e.target.checked })}
                        style={{ width: '16px', height: '16px', accentColor: 'var(--primary)', cursor: 'pointer' }}
                      />
                      <span style={{ marginLeft: '6px', fontSize: '12px', color: formData.hideOfficialPresets ? 'var(--primary)' : 'var(--text-muted)', fontWeight: 600 }}>
                        {formData.hideOfficialPresets ? '已开启' : '已关闭'}
                      </span>
                    </label>
                  </div>
                  </>}
                </div>

                {/* 底部固定操作栏 */}
                <div style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '12px 24px',
                  borderTop: '1px solid var(--border-color)',
                  background: 'var(--bg-subtle)'
                }}>
                  <button
                    type="button"
                    onClick={handleResetDefaults}
                    disabled={resetting || saving || checking}
                    className="btn btn-ghost"
                    style={{
                      color: 'var(--c-rose)',
                      borderColor: 'rgba(239, 68, 68, 0.3)',
                      background: 'rgba(239, 68, 68, 0.06)',
                      fontSize: '12px',
                      padding: '6px 14px'
                    }}
                    title="清空 SQLite 中的个人参数，回退至出厂 JSON 初始化模板"
                  >
                    <RotateCcw size={14} />
                    {resetting ? '正在恢复...' : '恢复出厂配置 (JSON)'}
                  </button>

                  <button 
                    type="submit" 
                    disabled={saving || resetting || checking}
                    className="btn btn-primary" 
                    style={{ padding: '7px 20px', fontSize: '13px' }}
                  >
                    <Save size={15} />
                    {saving ? '正在保存...' : '保存个人配置 (SQLite)'}
                  </button>
                </div>
              </form>
            )}

            {activeTab === 'api' && (
              <div style={{ flex: 1, overflowY: 'auto', padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <div>
                  <h3 style={{ fontSize: '15px', fontWeight: 700, margin: 0, color: 'var(--text-main)' }}>OpenAI 兼容 API 接入指南</h3>
                  <p style={{ fontSize: '12px', color: 'var(--text-dim)', marginTop: '2px', lineHeight: '1.4' }}>
                    Llama.cpp 原生提供标准 OpenAI 协议接口，可直接接入主流桌面客户端与开发脚本。
                  </p>
                </div>

                {/* 快速端点卡片 */}
                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '10px 14px',
                  background: 'var(--bg-input)',
                  borderRadius: '8px',
                  border: '1px solid var(--border-color)'
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <span className="badge badge-emerald">Base URL</span>
                    <span style={{ fontFamily: 'var(--font-mono)', fontSize: '13px', color: 'var(--text-main)' }}>
                      {currentEndpoint}/v1
                    </span>
                    {formData.defaultHost === '0.0.0.0' && (
                      <span className="badge badge-primary" style={{ fontSize: '10.5px' }}>
                        Docker / Dify: http://host.docker.internal:{formData.defaultPort || 8080}/v1
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => copyCode(`${currentEndpoint}/v1`)}
                    className="btn btn-ghost"
                    style={{ fontSize: '11.5px', padding: '3px 8px' }}
                  >
                    <Copy size={13} />
                    复制
                  </button>
                </div>

                {/* 常用客户端配置卡片 */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                  <div style={{ padding: '12px', borderRadius: '8px', background: 'var(--bg-input)', border: '1px solid var(--border-color)' }}>
                    <div style={{ fontWeight: 700, fontSize: '13px', color: 'var(--c-llama-sky)', marginBottom: '4px' }}>
                      Cherry Studio / Chatbox
                    </div>
                    <div style={{ fontSize: '12px', color: 'var(--text-muted)', lineHeight: '1.5' }}>
                      <div>• 提供商: <strong>OpenAI 兼容 / 自定义</strong></div>
                      <div>• API URL: <strong style={{ color: 'var(--text-main)', fontFamily: 'var(--font-mono)' }}>{currentEndpoint}/v1</strong></div>
                      <div>• API Key: <strong>任意填写 (如 123)</strong></div>
                    </div>
                  </div>

                  <div style={{ padding: '12px', borderRadius: '8px', background: 'var(--bg-input)', border: '1px solid var(--border-color)' }}>
                    <div style={{ fontWeight: 700, fontSize: '13px', color: 'var(--c-emerald)', marginBottom: '4px' }}>
                      NextChat (ChatGPT-Next-Web)
                    </div>
                    <div style={{ fontSize: '12px', color: 'var(--text-muted)', lineHeight: '1.5' }}>
                      <div>• 接口地址: <strong style={{ color: 'var(--text-main)', fontFamily: 'var(--font-mono)' }}>{currentEndpoint}</strong></div>
                      <div>• 模型名称: <strong>输入当前运行的模型名称</strong></div>
                      <div>• API Key: <strong>空或任意值</strong></div>
                    </div>
                  </div>
                </div>

                {/* 代码示例 */}
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                    <div style={{ display: 'flex', gap: '6px' }}>
                      <button
                        type="button"
                        onClick={() => setActiveCodeTab('python')}
                        className={`btn ${activeCodeTab === 'python' ? 'btn-primary' : 'btn-ghost'}`}
                        style={{ padding: '3px 10px', fontSize: '11.5px' }}
                      >
                        Python (OpenAI SDK)
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveCodeTab('curl')}
                        className={`btn ${activeCodeTab === 'curl' ? 'btn-primary' : 'btn-ghost'}`}
                        style={{ padding: '3px 10px', fontSize: '11.5px' }}
                      >
                        cURL 命令行
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => copyCode(activeCodeTab === 'python' ? pythonSnippet : curlSnippet)}
                      className="btn btn-ghost"
                      style={{ fontSize: '11.5px', padding: '3px 8px' }}
                    >
                      <Copy size={13} />
                      复制代码
                    </button>
                  </div>

                  <pre style={{
                    background: 'var(--terminal-bg)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '8px',
                    padding: '12px',
                    fontFamily: 'var(--font-mono)',
                    fontSize: '12px',
                    color: '#e2e8f0',
                    overflowX: 'auto',
                    lineHeight: '1.45',
                    maxHeight: '170px',
                    margin: 0
                  }}>
                    <code>{activeCodeTab === 'python' ? pythonSnippet : curlSnippet}</code>
                  </pre>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* 可视化文件/文件夹树形浏览模态框 */}
        <FileBrowserModal
          isOpen={browserModal.isOpen}
          onClose={() => setBrowserModal(prev => ({ ...prev, isOpen: false }))}
          mode={browserModal.mode}
          title={browserModal.title}
          initialPath={browserModal.initialPath}
          filterExt={browserModal.filterExt}
          onSelect={(selectedPath) => {
            if (browserModal.targetField === 'executablePath') {
              setPathCheck({ path: selectedPath, exists: true });
              setEnvironment({ state: 'idle' });
            }
            if (browserModal.targetField) {
              setFormData(prev => ({ ...prev, [browserModal.targetField]: selectedPath }));
              addToast?.({ type: 'success', title: '已选择路径', message: selectedPath });
            }
          }}
          addToast={addToast}
        />
      </div>
    </div>
  );
}
