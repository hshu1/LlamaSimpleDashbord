import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { getModelCapabilities, normalizeModelParams, resolveModelParams } from '../utils/launchArgs.js';
import { copyText } from '../utils/clipboard.js';
import { 
  Play, 
  Square, 
  RotateCcw, 
  ExternalLink, 
  Copy, 
  Sliders, 
  Layers, 
  Cpu, 
  Zap, 
  CheckCircle2, 
  AlertCircle, 
  Clock, 
  Activity, 
  ChevronDown, 
  ChevronUp, 
  Sparkles,
  Terminal,
  MessageSquare,
  Filter,
  HardDrive,
  Gauge,
  Search,
  Plus,
  Trash2,
  Edit3,
  Bookmark,
  Star,
  Globe,
  Tag,
  Eye,
  EyeOff,
  AlertTriangle,
  Pause,
  Save,
  X,
  Image as ImageIcon
} from 'lucide-react';
import LogViewer from './LogViewer.jsx';
import ChatPlayground from './ChatPlayground.jsx';
import PresetModal from './PresetModal.jsx';
import ResetPresetsModal from './ResetPresetsModal.jsx';
import { api } from '../api/client.js';
import { formatDuration } from '../utils/formatters.js';
import { estimateFullContextVram } from '../utils/vramCalculator.js';

const DEFAULT_PRESETS = [
  {
    id: 'daily_8k',
    name: '日常8196 (8K 基础版)',
    desc: '全层 GPU 加速，8K 上下文，启动迅速，适合日常极速对话与常规问答。',
    tags: ['日常对话', '8K', '纯GPU', '默认精度'],
    rawCommand: './llama-b9994-bin-win-cuda-13.3-x64/llama-server.exe -m ../models/Qwen3.5-9B-DeepSeek-V4-Flash-Q4_K_M.gguf --n-gpu-layers 99 --ctx-size 8000 --port 8080',
    priority: 30.0,
    isCustom: false,
    modelFilename: null,
    params: {
      nGpuLayers: 99,
      ctxSize: 8000,
      batchSize: 2048,
      threads: 8,
      parallel: 1,
      flashAttn: false,
      cacheTypeK: 'f16',
      cacheTypeV: 'f16',
      mcpProxy: false,
      extraArgs: ''
    }
  },
  {
    id: 'scheme_a_32k',
    name: '方案A: 高频长对话 / 代码重构 (32K)',
    desc: '适合高频长对话、大型代码重构与中长篇文档总结，开启 Flash Attention 与 Q4 KV 缓存，平衡显存与速度。',
    tags: ['代码重构', '32K', 'FlashAttn', 'Q4缓存', '中长文档', '纯GPU'],
    rawCommand: './llama-b9994-bin-win-cuda-13.3-x64/llama-server.exe -m ../models/Qwen3.5-9B-DeepSeek-V4-Flash-Q4_K_M.gguf --n-gpu-layers 99 --ctx-size 32768 -np 1 -fa on --cache-type-k q4_0 --cache-type-v q4_0 --port 8080',
    priority: 30.0,
    isCustom: false,
    modelFilename: null,
    params: {
      nGpuLayers: 99,
      ctxSize: 32768,
      batchSize: 2048,
      threads: 8,
      parallel: 1,
      flashAttn: true,
      cacheTypeK: 'q4_0',
      cacheTypeV: 'q4_0',
      mcpProxy: false,
      extraArgs: ''
    }
  },
  {
    id: 'scheme_b_hybrid_64k',
    name: '方案B: CPU+GPU 混合卸载 (极限 64K~128K)',
    desc: '显存有限但需极限超长上下文，卸载 28 层至 GPU，剩余由 CPU 内存分担，彻底防爆显存。',
    tags: ['混合卸载', '64K', '超长文本', '低显存占用', 'CPU辅助'],
    rawCommand: './llama-b9994-bin-win-cuda-13.3-x64/llama-server.exe -m ../models/Qwen3.5-9B-DeepSeek-V4-Flash-Q4_K_M.gguf --n-gpu-layers 28 --ctx-size 65536 -np 1 -fa on --cache-type-k q4_0 --cache-type-v q4_0 -t 8 --port 8080',
    priority: 30.0,
    isCustom: false,
    modelFilename: null,
    params: {
      nGpuLayers: 28,
      ctxSize: 65536,
      batchSize: 2048,
      threads: 8,
      parallel: 1,
      flashAttn: true,
      cacheTypeK: 'q4_0',
      cacheTypeV: 'q4_0',
      mcpProxy: false,
      extraArgs: ''
    }
  },
  {
    id: 'scheme_c_gpu_64k',
    name: '方案C: 纯 GPU 满血加速 (64K 顶配)',
    desc: '大显存显卡专享，全层 GPU 加速 + 64K 超长上下文 + Q4 KV 缓存，极速超长文本推理。',
    tags: ['纯GPU', '64K', '超长文本', '高性能', 'FlashAttn', 'Q4缓存'],
    rawCommand: './llama-b9994-bin-win-cuda-13.3-x64/llama-server.exe -m ../models/Qwen3.5-9B-DeepSeek-V4-Flash-Q4_K_M.gguf --n-gpu-layers 99 --ctx-size 65536 -np 1 -fa on --cache-type-k q4_0 --cache-type-v q4_0 --port 8080',
    priority: 30.0,
    isCustom: false,
    modelFilename: null,
    params: {
      nGpuLayers: 99,
      ctxSize: 65536,
      batchSize: 2048,
      threads: 8,
      parallel: 1,
      flashAttn: true,
      cacheTypeK: 'q4_0',
      cacheTypeV: 'q4_0',
      mcpProxy: false,
      extraArgs: ''
    }
  },
  {
    id: 'scheme_d_high_precision_32k',
    name: '方案D: 极高精度方案 (32K Q8 Cache)',
    desc: '32K 上下文并启用 Q8_0 高精度量化缓存与 Flash Attention，追求更高注意力精度。',
    tags: ['高精度', '32K', 'Q8缓存', '代码重构', 'FlashAttn', '纯GPU'],
    rawCommand: './llama-b9994-bin-win-cuda-13.3-x64/llama-server.exe -m ../models/Qwen3.5-9B-DeepSeek-V4-Flash-Q4_K_M.gguf --n-gpu-layers 99 --ctx-size 32768 -np 1 -fa on --cache-type-k q8_0 --cache-type-v q8_0 --port 8080',
    priority: 30.0,
    isCustom: false,
    modelFilename: null,
    params: {
      nGpuLayers: 99,
      ctxSize: 32768,
      batchSize: 2048,
      threads: 8,
      parallel: 1,
      flashAttn: true,
      cacheTypeK: 'q8_0',
      cacheTypeV: 'q8_0',
      mcpProxy: false,
      extraArgs: ''
    }
  },
  {
    id: 'scheme_d_plus_mcp_32k',
    name: '方案D+: 极高精度 + MCP 智能体 (32K)',
    desc: '极高精度方案（32k 上下文追求更高注意力精度 + WebUI MCP 代理支持），完美适配智能体工具链。',
    tags: ['高精度', '32K', 'MCP智能体', 'WebUI扩展', 'Q8缓存', 'FlashAttn', '纯GPU'],
    rawCommand: './llama-b9994-bin-win-cuda-13.3-x64/llama-server.exe -m ../models/Qwen3.5-9B-DeepSeek-V4-Flash-Q4_K_M.gguf --n-gpu-layers 99 --ctx-size 32768 -np 1 -fa on --cache-type-k q8_0 --cache-type-v q8_0 --webui-mcp-proxy --port 8080',
    priority: 30.0,
    isCustom: false,
    modelFilename: null,
    params: {
      nGpuLayers: 99,
      ctxSize: 32768,
      batchSize: 2048,
      threads: 8,
      parallel: 1,
      flashAttn: true,
      cacheTypeK: 'q8_0',
      cacheTypeV: 'q8_0',
      mcpProxy: true,
      extraArgs: ''
    }
  }
];

function detectBackendLabel(executablePath) {
  if (!executablePath || typeof executablePath !== 'string') return null;
  const cudaMatch = executablePath.match(/cuda[-_]?(\d+(?:\.\d+)?)/i);
  if (cudaMatch) return `CUDA ${cudaMatch[1]}`;
  if (/vulkan/i.test(executablePath)) return 'Vulkan';
  if (/rocm|hip/i.test(executablePath)) return 'ROCm';
  if (/sycl/i.test(executablePath)) return 'SYCL';
  if (/opencl/i.test(executablePath)) return 'OpenCL';
  if (/metal/i.test(executablePath)) return 'Metal';
  if (/[-_/\\]cpu[-_/\\]/i.test(executablePath)) return 'CPU';
  return null;
}

export default function HomeView({
  config,
  models,
  serverStatus,
  logs,
  onStartServer,
  onStopServer,
  onRestartServer,
  onLoadModels,
  onUnloadModels,
  onUpdateModelMeta,
  onClearLogs,
  presetResetVersion,
  addToast,
  onNavigateToModels,
  onDownloadClick
}) {
  const isRunning = serverStatus?.status === 'RUNNING';
  const isStarting = serverStatus?.status === 'STARTING';
  const isStopping = serverStatus?.status === 'STOPPING';
  const isBusy = isStarting || isStopping;
  const [actionBusy, setActionBusy] = useState(false);

  // 判断当前是否为 Router 多模型网关模式
  const isRouterMode = (isRunning || isStarting)
    ? serverStatus?.mode !== 'single'
    : (config?.serverMode || 'router') !== 'single';

  const modelsMax = (isRunning && serverStatus?.routerConfig?.modelsMax !== undefined)
    ? serverStatus.routerConfig.modelsMax
    : (config?.routerConfig?.modelsMax ?? 5);

  const backendLabel = useMemo(() => detectBackendLabel(config?.executablePath), [config?.executablePath]);

  // 本地每秒计时，基于后端返回的 startTime 实时计算运行时长（后端仅在状态变化时推送，不会持续更新 uptime）
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!serverStatus?.startTime || serverStatus.status === 'STOPPED') return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [serverStatus?.startTime, serverStatus?.status]);

  const uptimeSeconds = serverStatus?.startTime
    ? Math.max(0, Math.floor((now - new Date(serverStatus.startTime).getTime()) / 1000))
    : (serverStatus?.uptime || 0);

  // 选中的模型
  const [modelSelection, setSelectedModel] = useState(config?.activeModel || '');
  const initialModel = !modelSelection && models.find(m => m.filename === config?.activeModel);
  const selectedModel = models.some(m => m.filename === modelSelection) ? modelSelection
    : (initialModel || models[0])?.filename || '';
  const [modelSearch, setModelSearch] = useState('');

  // 预设方案列表 (系统预设 + 用户自定义预设)
  const [presetResult, setPresetResult] = useState(null);
  const [presetRevision, setPresetRevision] = useState(0);
  const presetList = presetResult?.model === selectedModel ? presetResult.presets : DEFAULT_PRESETS;
  const [presetByModel, setPresetByModel] = useState({});

  // 预设弹窗、删除弹窗与重置管理弹窗
  const [isPresetModalOpen, setIsPresetModalOpen] = useState(false);
  const [isResetPresetsModalOpen, setIsResetPresetsModalOpen] = useState(false);
  const [presetToEdit, setPresetToEdit] = useState(null);
  const [presetToDelete, setPresetToDelete] = useState(null);

  // 筛选状态：方案分类 (全部/专属/通用/自定义/系统) / CTX 上下文 / 显存占用
  const [scopeFilter, setScopeFilter] = useState('all'); // 'all' | 'model' | 'global' | 'custom' | 'system'
  const [ctxFilter, setCtxFilter] = useState('all');
  const [vramFilter, setVramFilter] = useState('all');

  // 当前细化参数与每模型独立草稿记忆字典
  const [draftParamsByModel, setDraftParamsByModel] = useState({});
  const [checkedModels, setCheckedModels] = useState([]);

  // 获取当前选中的模型对象
  const currentModelObj = useMemo(() => {
    return models.find(m => m.filename === selectedModel) || null;
  }, [models, selectedModel]);

  // 根据模型解析其默认/历史专属参数（自动区分 Embedding 与 Rerank，并按模型能力清洗不支持项）
  const resolveParamsForModel = useCallback((filename, modelsSource = models) => {
    const modelObj = modelsSource.find(m => m.filename === filename);
    return resolveModelParams(config?.launchParams, modelObj?.launchParams, modelObj || filename);
  }, [models, config?.launchParams]);

  const getParamsForModel = useCallback(filename => Object.hasOwn(draftParamsByModel, filename)
    ? draftParamsByModel[filename] : resolveParamsForModel(filename), [draftParamsByModel, resolveParamsForModel]);
  const params = useMemo(() => getParamsForModel(selectedModel), [getParamsForModel, selectedModel]);

  // 当前焦点模型的参数支持能力（驱动不支持项置灰禁用与提示）
  const modelCapabilities = useMemo(
    () => getModelCapabilities(currentModelObj || selectedModel, params),
    [currentModelObj, selectedModel, params.flashAttn]
  );

  const hasDraft = Object.hasOwn(draftParamsByModel, selectedModel);
  const selectedPresetId = hasDraft ? presetByModel[selectedModel] : null;

  // 包装 setParams：同步更新当前焦点模型的独立草稿参数
  const setParams = useCallback((nextOrUpdater, presetId = null) => {
    setPresetByModel(map => ({ ...map, [selectedModel]: presetId }));
    setDraftParamsByModel(map => {
      const previous = Object.hasOwn(map, selectedModel) ? map[selectedModel] : resolveParamsForModel(selectedModel);
      const next = typeof nextOrUpdater === 'function' ? nextOrUpdater(previous) : nextOrUpdater;
      return { ...map, [selectedModel]: next };
    });
  }, [selectedModel, resolveParamsForModel]);

  // 动态根据当前选中的模型从后端加载最新有效预设
  useEffect(() => {
    let active = true;
    api.getPresets(selectedModel).then(res => {
      if (active && res.success && Array.isArray(res.presets)) {
        setPresetResult({ model: selectedModel, presets: res.presets });
      }
    }).catch(e => console.warn('获取预设方案列表失败:', e));
    return () => { active = false; };
  }, [selectedModel, config?.hideOfficialPresets, presetRevision, presetResetVersion]);

  // 是否显示已隐藏模型
  const [showHiddenModels, setShowHiddenModels] = useState(false);

  // 兼容旧后端进程未重启时的前端兜底识别
  const isMmprojFile = useCallback((m) => Boolean(
    m?.isMmprojModel || m?.ggufMeta?.architecture === 'clip' || /mmproj/i.test(m?.filename || '')
  ), []);

  // 隐藏模型数量（排除视觉投影附件）
  const hiddenModelsCount = useMemo(() => {
    return models.filter(m => m.isHidden && !isMmprojFile(m)).length;
  }, [models, isMmprojFile]);

  // 本地可用的视觉投影模型 (mmproj) 列表
  const localMmprojModels = useMemo(() => {
    return models.filter(m => isMmprojFile(m) && !m.isBroken);
  }, [models, isMmprojFile]);

  // 按文件名解析本地视觉投影模型字节数，供显存预估使用
  const resolveMmprojSizeBytes = useCallback((mmprojFilename) => {
    if (!mmprojFilename) return 0;
    const target = String(mmprojFilename).replace(/\\/g, '/').toLowerCase();
    const base = target.split('/').pop();
    const found = localMmprojModels.find(m => {
      const f = String(m.filename || '').replace(/\\/g, '/').toLowerCase();
      return f === target || f.split('/').pop() === base;
    });
    return found?.sizeBytes || 0;
  }, [localMmprojModels]);

  // 根据搜索关键字与隐藏状态过滤可运行模型列表（视觉投影附件不在左侧作为独立模型启动）
  const filteredModels = useMemo(() => {
    let list = models.filter(m => !isMmprojFile(m));
    if (!showHiddenModels) {
      list = list.filter(m => !m.isHidden);
    }
    if (!modelSearch.trim()) return list;
    const q = modelSearch.toLowerCase();
    return list.filter(m => 
      m.filename.toLowerCase().includes(q) ||
      m.customName?.toLowerCase().includes(q) ||
      m.defaultName?.toLowerCase().includes(q) ||
      m.apiAlias?.toLowerCase().includes(q) ||
      (m.family && m.family.toLowerCase().includes(q)) ||
      (m.quant && m.quant.toLowerCase().includes(q))
    );
  }, [models, modelSearch, showHiddenModels, isMmprojFile]);
  const selectableModels = filteredModels.filter(m => !m.isBroken).map(m => m.filename);
  const allVisibleModelsChecked = selectableModels.length > 0 && selectableModels.every(name => checkedModels.includes(name));

  // 根据 范围分类 / CTX / 显存范围 进行三重过滤
  const filteredPresets = useMemo(() => {
    const hideOfficial = config?.hideOfficialPresets === true;
    return presetList.filter((preset) => {
      // 0. 屏蔽官方预设：开启后隐藏所有非自定义方案
      if (hideOfficial && !preset.isCustom) return false;

      // 1. 归属分类筛选
      if (scopeFilter === 'model') {
        if (!preset.modelFilename || (selectedModel && preset.modelFilename.toLowerCase() !== selectedModel.toLowerCase())) {
          return false;
        }
      } else if (scopeFilter === 'global') {
        if (preset.modelFilename) return false;
      } else if (scopeFilter === 'custom') {
        if (!preset.isCustom) return false;
      } else if (scopeFilter === 'system') {
        if (preset.isCustom) return false;
      }

      // 2. CTX 上下文大小筛选
      if (ctxFilter !== 'all') {
        const targetCtx = parseInt(ctxFilter, 10);
        if (preset.params.ctxSize !== targetCtx) return false;
      }

      // 3. 满上下文显存/内存占用范围筛选
      if (vramFilter !== 'all') {
        const effectiveMmproj = modelCapabilities.mmproj?.supported ? (params.mmproj || '') : '';
        const vramEst = estimateFullContextVram({
          modelSizeBytes: currentModelObj?.sizeBytes || currentModelObj?.size || 0,
          modelFilename: currentModelObj?.filename || '',
          mmproj: effectiveMmproj,
          mmprojSizeBytes: resolveMmprojSizeBytes(effectiveMmproj),
          ...preset.params
        });
        const vramNum = vramEst.totalVramNumber;

        if (vramFilter === 'low' && vramNum > 8.0) return false;
        if (vramFilter === 'medium' && (vramNum <= 8.0 || vramNum > 10.0)) return false;
        if (vramFilter === 'high' && vramNum <= 10.0) return false;
        if (vramFilter === 'hybrid' && !vramEst.isPartialOffload) return false;
      }

      return true;
    });
  }, [presetList, scopeFilter, ctxFilter, vramFilter, currentModelObj, selectedModel, config?.hideOfficialPresets, modelCapabilities.mmproj?.supported, params.mmproj, resolveMmprojSizeBytes]);

  // 当前参数下满上下文显存占用估算
  const currentParamsVram = useMemo(() => {
    const effectiveMmproj = modelCapabilities.mmproj?.supported ? (params.mmproj || '') : '';
    return estimateFullContextVram({
      modelSizeBytes: currentModelObj?.sizeBytes || currentModelObj?.size || 0,
      modelFilename: currentModelObj?.filename || '',
      numLayers: currentModelObj?.ggufMeta?.blockCount ?? null,
      numKvHeads: currentModelObj?.ggufMeta?.kvHeadCount ?? null,
      headDim: currentModelObj?.ggufMeta?.headDim || 128,
      ...params,
      mmproj: effectiveMmproj,
      mmprojSizeBytes: resolveMmprojSizeBytes(effectiveMmproj)
    });
  }, [currentModelObj, params, modelCapabilities.mmproj?.supported, resolveMmprojSizeBytes]);

  // Router 模式下所有模型的运行状态映射表
  const routerModelsMap = useMemo(() => {
    const map = new Map();
    const list = serverStatus?.routerModels || [];
    for (const rm of list) {
      if (rm?.filename) {
        map.set(rm.filename, rm);
      }
    }
    return map;
  }, [serverStatus?.routerModels]);

  // 获取任意模型的实时运行状态: 'unloaded' | 'loading' | 'loaded' | 'failed'
  const getModelRuntimeStatus = useCallback((filename) => {
    if (!isRunning || !filename) return 'unloaded';
    if (!isRouterMode) {
      return serverStatus?.activeModel === filename ? 'loaded' : 'unloaded';
    }
    return routerModelsMap.get(filename)?.status || 'unloaded';
  }, [isRunning, isRouterMode, serverStatus?.activeModel, routerModelsMap]);

  const selectedModelStatus = useMemo(
    () => getModelRuntimeStatus(selectedModel),
    [getModelRuntimeStatus, selectedModel]
  );

  // 当前所有已加载 / 正在加载的模型列表及总显存预估
  const activeRouterModels = useMemo(() => {
    if (!isRunning) return [];
    if (!isRouterMode) {
      if (!serverStatus?.activeModel) return [];
      return [{
        id: serverStatus.activeAlias || serverStatus.activeModel.replace(/\.gguf$/i, ''),
        filename: serverStatus.activeModel,
        status: 'loaded',
        params: serverStatus.currentParams || params
      }];
    }
    return (serverStatus?.routerModels || []).filter(m => m.status === 'loaded' || m.status === 'loading');
  }, [isRunning, isRouterMode, serverStatus, params]);

  const loadedCount = useMemo(
    () => activeRouterModels.filter(m => m.status === 'loaded').length,
    [activeRouterModels]
  );

  const runningModelsTotalVram = useMemo(() => {
    let sum = 0;
    for (const item of activeRouterModels) {
      const mObj = models.find(m => m.filename === item.filename);
      const p = item.params || getParamsForModel(item.filename);
      const est = estimateFullContextVram({
        modelSizeBytes: mObj?.sizeBytes || 0,
        modelFilename: item.filename,
        numLayers: mObj?.ggufMeta?.blockCount ?? null,
        numKvHeads: mObj?.ggufMeta?.kvHeadCount ?? null,
        headDim: mObj?.ggufMeta?.headDim || 128,
        ...p,
        mmprojSizeBytes: resolveMmprojSizeBytes(p?.mmproj)
      });
      sum += est.totalVramNumber || 0;
    }
    return sum;
  }, [activeRouterModels, models, getParamsForModel, resolveMmprojSizeBytes]);

  // 勾选模型的合计预估显存
  const checkedModelsTotalVram = useMemo(() => {
    let sum = 0;
    for (const fname of checkedModels) {
      const mObj = models.find(m => m.filename === fname);
      if (!mObj) continue;
      const p = getParamsForModel(fname);
      const est = estimateFullContextVram({
        modelSizeBytes: mObj.sizeBytes || 0,
        modelFilename: fname,
        numLayers: mObj.ggufMeta?.blockCount ?? null,
        numKvHeads: mObj.ggufMeta?.kvHeadCount ?? null,
        headDim: mObj.ggufMeta?.headDim || 128,
        ...p,
        mmprojSizeBytes: resolveMmprojSizeBytes(p?.mmproj)
      });
      sum += est.totalVramNumber || 0;
    }
    return sum;
  }, [checkedModels, models, getParamsForModel, resolveMmprojSizeBytes]);

  // 检测已加载的当前焦点模型是否被用户修改了启动参数（需要热重载生效）
  const isSelectedModelParamsDirty = useMemo(() => {
    if (!isRouterMode || selectedModelStatus !== 'loaded') return false;
    const applied = routerModelsMap.get(selectedModel)?.params;
    if (!applied) return false;
    const effective = normalizeModelParams(params, currentModelObj || selectedModel);
    return (
      Number(applied.nGpuLayers) !== Number(effective.nGpuLayers) ||
      Number(applied.ctxSize) !== Number(effective.ctxSize) ||
      Number(applied.batchSize ?? 2048) !== Number(effective.batchSize ?? 2048) ||
      Number(applied.threads ?? 8) !== Number(effective.threads ?? 8) ||
      Number(applied.parallel ?? 1) !== Number(effective.parallel ?? 1) ||
      Boolean(applied.flashAttn) !== Boolean(effective.flashAttn) ||
      (applied.cacheTypeK || 'f16') !== (effective.cacheTypeK || 'f16') ||
      (applied.cacheTypeV || 'f16') !== (effective.cacheTypeV || 'f16') ||
      Boolean(applied.mcpProxy) !== Boolean(effective.mcpProxy) ||
      Boolean(applied.embeddings) !== Boolean(effective.embeddings) ||
      Boolean(applied.reranking) !== Boolean(effective.reranking) ||
      (applied.mmproj || '').trim() !== (effective.mmproj || '').trim() ||
      (applied.extraArgs || '').trim() !== (effective.extraArgs || '').trim()
    );
  }, [isRouterMode, selectedModelStatus, routerModelsMap, selectedModel, currentModelObj, params]);

  // 参数面板锁定条件：仅在传统单模型运行中，或当前焦点模型正处于 loading 过程中才锁定
  const isParamLocked = (!isRouterMode && isRunning) || selectedModelStatus === 'loading';

  // 顶部面板抽屉展开状态：null (收起), 'logs' (实时终端), 'chat' (推断对话)
  const [topDrawer, setTopDrawer] = useState(null);

  const logGroups = useMemo(() => {
    const groups = new Map([[null, []]]);
    for (const entry of logs) {
      if (entry.run !== serverStatus?.startTime) continue;
      const id = entry.modelId || null;
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push(entry);
    }
    return groups;
  }, [logs, serverStatus?.startTime]);
  const [selectedLogId, setSelectedLogId] = useState('');
  const modelLogIds = [...logGroups.keys()].filter(id => id !== null);
  const activeLogId = logGroups.has(selectedLogId) ? selectedLogId : modelLogIds[0];

  // 当服务状态变为 STARTING 或 RUNNING 时，自动展开终端日志
  useEffect(() => {
    if (isRunning || isStarting) {
      setTopDrawer(prev => prev || 'logs');
    }
  }, [isRunning, isStarting]);

  useEffect(() => {
    setSelectedModel(selectedModel);
    setCheckedModels(prev => prev.filter(f => models.some(m => m.filename === f && !m.isBroken)));
    setDraftParamsByModel(prev => {
      const remaining = Object.entries(prev).filter(([filename]) => !filename || models.some(m => m.filename === filename));
      return remaining.length === Object.keys(prev).length ? prev : Object.fromEntries(remaining);
    });
  }, [models, selectedModel]);

  // 选择预设方案（按当前模型能力自动清洗不支持参数，避免污染专属模型类型）
  const handleApplyPreset = (preset) => {
    setParams((prev) => normalizeModelParams({
      ...prev,
      ...preset.params
    }, currentModelObj || selectedModel), preset.id);
  };

  // 保存自定义方案 (新建或更新)
  const handleSavePreset = async (presetPayload) => {
    try {
      const res = await api.savePreset(presetPayload, selectedModel);
      if (res.success) {
        setPresetRevision(revision => revision + 1);
        if (res.preset) {
          handleApplyPreset(res.preset);
        }
        addToast?.({
          type: 'success',
          title: '预设已保存',
          message: `预设方案「${presetPayload.name}」已保存至 SQLite 存储 (优先级: ${presetPayload.priority})`
        });
      }
    } catch (e) {
      addToast?.({ type: 'error', title: '保存预设失败', message: e.message });
    }
  };

  // 删除自定义方案
  const handleConfirmDeletePreset = async () => {
    if (!presetToDelete) return;
    try {
      const res = await api.deletePreset(presetToDelete.id, selectedModel);
      if (res.success) {
        setPresetRevision(revision => revision + 1);
        addToast?.({
          type: 'info',
          title: '已删除预设',
          message: `自定义方案「${presetToDelete.name}」已从 SQLite 库中移除`
        });
      }
    } catch (e) {
      addToast?.({ type: 'error', title: '删除失败', message: e.message });
    } finally {
      setPresetToDelete(null);
    }
  };

  // 预设方案重置与自定义方案多选清理确认
  const handleConfirmResetPresets = async ({ resetOfficial, deleteCustomIds, resetAllCustom }) => {
    try {
      const res = await api.resetPresets({
        resetOfficial,
        deleteCustomIds,
        resetAllCustom
      }, selectedModel);

      if (res.success) {
        setPresetRevision(revision => revision + 1);
        
        const deletedCount = deleteCustomIds?.length || 0;
        const msg = deletedCount > 0 || resetAllCustom
          ? `已恢复官方出厂预设，并成功清理了选中的 ${deletedCount > 0 ? deletedCount + ' 项' : '全部'} 自定义配置！`
          : '已成功将官方内置预设方案恢复为出厂基准！';

        addToast?.({
          type: 'success',
          title: '预设重置完成',
          message: msg
        });
      }
    } catch (e) {
      addToast?.({ type: 'error', title: '重置失败', message: e.message });
      throw e;
    }
  };

  // 基于现有系统/自定义方案复制另存
  const handleForkPreset = (preset, e) => {
    e?.stopPropagation();
    setPresetToEdit({
      ...preset,
      id: null,
      name: `${preset.name} (我的副本)`,
      isCustom: true,
      priority: 75.0,
      modelFilename: selectedModel || null
    });
    setIsPresetModalOpen(true);
  };

  // 编辑已有自定义方案
  const handleEditPreset = (preset, e) => {
    e?.stopPropagation();
    setPresetToEdit(preset);
    setIsPresetModalOpen(true);
  };

  // 另存当前参数为方案
  const handleSaveCurrentParamsAsPreset = () => {
    setPresetToEdit(null);
    setIsPresetModalOpen(true);
  };

  // 激活新建自定义方案模式 (载入默认参数并在预设栏高亮选中新建框)
  const handleSelectNewCustom = () => {
    setParams(normalizeModelParams({
      nGpuLayers: 99,
      ctxSize: 8000,
      batchSize: 2048,
      threads: 8,
      parallel: 1,
      flashAttn: true,
      cacheTypeK: 'f16',
      cacheTypeV: 'f16',
      mcpProxy: false,
      embeddings: false,
      reranking: false,
      extraArgs: ''
    }, currentModelObj || selectedModel), '__new_custom__');
  };

  const normalizeLoadParams = (launchParams, filename) => {
    const ctxSize = Number(launchParams.ctxSize);
    if (Number.isInteger(ctxSize) && ctxSize >= 1 && ctxSize <= 10000000) {
      const modelObj = models.find(m => m.filename === filename);
      return normalizeModelParams({ ...launchParams, ctxSize }, modelObj || filename);
    }
    addToast?.({
      type: 'warning', title: '上下文窗口无效',
      message: `${filename} 的上下文窗口需为 1 ~ 10,000,000 之间的正整数`
    });
    return null;
  };

  const handleStart = async () => {
    if (!selectedModel) {
      addToast?.({ type: 'warning', title: '请选择模型', message: '请先在左侧选择一个 GGUF 模型文件' });
      return;
    }
    const normalized = normalizeLoadParams(params, selectedModel);
    if (!normalized) return;
    if (isRouterMode && onLoadModels) {
      setActionBusy(true);
      try {
        await onLoadModels({
          modelFilename: selectedModel,
          params: Object.hasOwn(draftParamsByModel, selectedModel) ? normalized : undefined,
          applyNewParams: true
        });
      } catch {
        // App 已显示加载错误。
      } finally {
        setActionBusy(false);
      }
      return;
    }

    onStartServer({
      mode: 'single',
      modelFilename: selectedModel,
      params: Object.hasOwn(draftParamsByModel, selectedModel) ? normalized : undefined
    });
  };

  // 仅启动 Router 网关至空载待命模式
  const handleStartRouterStandby = () => {
    onStartServer({
      mode: 'router',
      routerOnly: true
    });
  };

  // 一键暂停全部已加载模型（释放全部显存，保持网关待命）
  const handlePauseAllModels = async () => {
    if (!onUnloadModels) return;
    setActionBusy(true);
    try {
      await onUnloadModels({ all: true });
    } catch {
      // App 已显示卸载错误。
    } finally {
      setActionBusy(false);
    }
  };

  // 卡片快捷单模型加载 / 卸载
  const handleQuickLoadModel = async (filename, e) => {
    e?.stopPropagation();
    if (!onLoadModels) return;
    const p = normalizeLoadParams(getParamsForModel(filename), filename);
    if (!p) return;
    setActionBusy(true);
    try {
      await onLoadModels({
        modelFilename: filename,
        params: Object.hasOwn(draftParamsByModel, filename) ? p : undefined,
        applyNewParams: true
      });
    } catch {
      // App 已显示加载错误。
    } finally {
      setActionBusy(false);
    }
  };

  const handleQuickUnloadModel = async (filename, e) => {
    e?.stopPropagation();
    if (!onUnloadModels) return;
    setActionBusy(true);
    try {
      await onUnloadModels({ modelFilename: filename });
    } catch {
      // App 已显示卸载错误。
    } finally {
      setActionBusy(false);
    }
  };

  // 切换模型多选勾选框
  const toggleCheckModel = (filename, e) => {
    e?.stopPropagation();
    setCheckedModels(prev =>
      prev.includes(filename) ? prev.filter(f => f !== filename) : [...prev, filename]
    );
  };

  // 批量加载已勾选模型
  const handleBatchLoadChecked = async () => {
    if (checkedModels.length === 0 || !onLoadModels) return;
    const items = [];
    for (const filename of checkedModels) {
      const launchParams = normalizeLoadParams(getParamsForModel(filename), filename);
      if (!launchParams) return;
      items.push({ filename, params: Object.hasOwn(draftParamsByModel, filename) ? launchParams : undefined });
    }
    setActionBusy(true);
    try {
      await onLoadModels({ models: items, applyNewParams: true });
    } catch {
      // App 已显示加载错误。
    } finally {
      setActionBusy(false);
    }
  };

  // 批量卸载已勾选中的运行模型
  const handleBatchUnloadChecked = async () => {
    if (checkedModels.length === 0 || !onUnloadModels) return;
    const activeChecked = checkedModels.filter(f => {
      const st = getModelRuntimeStatus(f);
      return st === 'loaded' || st === 'loading';
    });
    if (activeChecked.length === 0) return;
    setActionBusy(true);
    try {
      await onUnloadModels({ modelFilenames: activeChecked });
    } catch {
      // App 已显示卸载错误。
    } finally {
      setActionBusy(false);
    }
  };

  // 单独保存当前焦点模型的专属启动参数到 SQLite（方便预先配好多个模型再批量启动）
  const handleSaveModelExclusiveParams = async () => {
    if (!selectedModel || !onUpdateModelMeta) return;
    const cleanParams = normalizeLoadParams(params, selectedModel);
    if (!cleanParams) return;
    await onUpdateModelMeta({
      filename: selectedModel,
      launchParams: cleanParams
    });
    setDraftParamsByModel(map => {
      if (!Object.hasOwn(map, selectedModel)) return map;
      const next = { ...map };
      delete next[selectedModel];
      return next;
    });
  };

  // 清除当前焦点模型的已记忆专属参数，恢复为推荐默认或全局默认
  const handleResetModelExclusiveParams = async () => {
    if (!selectedModel || !onUpdateModelMeta) return;
    await onUpdateModelMeta({
      filename: selectedModel,
      launchParams: null
    });
    setDraftParamsByModel(map => {
      if (!Object.hasOwn(map, selectedModel)) return map;
      const next = { ...map };
      delete next[selectedModel];
      return next;
    });
    setPresetByModel(map => {
      if (!Object.hasOwn(map, selectedModel)) return map;
      const next = { ...map };
      delete next[selectedModel];
      return next;
    });
  };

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
      const savedTheme = localStorage.getItem('lamma_theme');
      localStorage.clear();
      if (savedTheme) localStorage.setItem('lamma_theme', savedTheme);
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

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* 顶部服务状态卡片 */}
      <div className="glass-panel" style={{ padding: '20px 24px' }}>
        <div style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '16px'
        }}>
          {/* 左侧状态指标 */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
            <div style={{
              width: '48px',
              height: '48px',
              borderRadius: '10px',
              background: isRunning 
                ? 'rgba(31, 136, 61, 0.15)' 
                : isStarting 
                ? 'rgba(154, 103, 0, 0.15)'
                : 'var(--bg-subtle)',
              border: isRunning ? '1px solid var(--c-emerald)' : '1px solid var(--border-color)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}>
              <Activity size={22} style={{ color: isRunning ? 'var(--c-emerald)' : isStarting ? 'var(--c-amber)' : 'var(--text-dim)' }} />
            </div>

            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <h2 style={{ fontSize: '18px', fontWeight: 800, margin: 0 }}>
                  {isRunning
                    ? (isRouterMode ? 'Llama.cpp 多模型路由网关运行中' : 'Llama.cpp 服务运行中')
                    : isStarting
                    ? '服务启动中...'
                    : isStopping
                    ? '服务停止中...'
                    : '服务已停止'}
                </h2>
                {isRunning && <span className="badge badge-emerald">HEALTHY</span>}
                {isStarting && <span className="badge badge-amber">LOADING</span>}
                <span className="badge badge-purple" title={isRouterMode ? '单端口动态多模型路由网关模式' : '传统单模型独占模式'}>
                  {isRouterMode
                    ? `ROUTER · ${loadedCount}/${modelsMax === 0 ? '∞' : modelsMax} 已加载`
                    : 'SINGLE 单模型'}
                </span>
                {backendLabel && (
                  <span className="badge badge-primary" title={config?.executablePath || undefined}>
                    {backendLabel}
                  </span>
                )}
                {isRunning && runningModelsTotalVram > 0 && (
                  <span className="badge badge-neutral" title="当前所有驻留/加载中模型的满上下文总显存预估">
                    显存占用 ~{runningModelsTotalVram.toFixed(1)} GB
                  </span>
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginTop: '6px', fontSize: '13px', color: 'var(--text-muted)', flexWrap: 'wrap' }}>
                <span>PID: <strong style={{ color: 'var(--text-main)' }}>{serverStatus?.pid || '--'}</strong></span>
                <span>•</span>
                <span>监听: <strong style={{ color: 'var(--text-main)' }}>{serverStatus?.host || config.defaultHost}:{serverStatus?.port || config.defaultPort}</strong></span>
                
                {/* 1. 清空缓存（黑字按钮） */}
                <button
                  type="button"
                  onClick={handleClearCache}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    padding: '2px 8px',
                    fontSize: '11.5px',
                    fontWeight: 600,
                    color: 'var(--text-main, #0F172A)',
                    background: 'var(--bg-card, #FFFFFF)',
                    border: '1px solid var(--border-color, #E2E8F0)',
                    borderRadius: '4px',
                    cursor: 'pointer',
                    transition: 'all 0.15s ease',
                    boxShadow: '0 1px 2px rgba(0,0,0,0.05)'
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.borderColor = 'var(--border-highlight, #94A3B8)';
                    e.currentTarget.style.background = 'var(--bg-card-hover, #F8FAFC)';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.borderColor = 'var(--border-color, #E2E8F0)';
                    e.currentTarget.style.background = 'var(--bg-card, #FFFFFF)';
                  }}
                  title={`清空 ${serverStatus?.host || config.defaultHost}:${serverStatus?.port || config.defaultPort} 的 SessionStorage 与 KV 临时缓存`}
                >
                  <RotateCcw size={11} />
                  <span>清空缓存</span>
                </button>

                {/* 2. 清空数据（红字按钮，带二次确认提醒） */}
                <button
                  type="button"
                  onClick={handleClearData}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    padding: '2px 8px',
                    fontSize: '11.5px',
                    fontWeight: 600,
                    color: 'var(--c-rose, #EF4444)',
                    background: 'rgba(239, 68, 68, 0.06)',
                    border: '1px solid rgba(239, 68, 68, 0.35)',
                    borderRadius: '4px',
                    cursor: 'pointer',
                    transition: 'all 0.15s ease',
                    boxShadow: '0 1px 2px rgba(239, 68, 68, 0.08)'
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.borderColor = 'var(--c-rose, #EF4444)';
                    e.currentTarget.style.background = 'rgba(239, 68, 68, 0.14)';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.borderColor = 'rgba(239, 68, 68, 0.35)';
                    e.currentTarget.style.background = 'rgba(239, 68, 68, 0.06)';
                  }}
                  title={`清空 ${serverStatus?.host || config.defaultHost}:${serverStatus?.port || config.defaultPort} 的本地所有存储数据、IndexedDB 与会话日志（需二次确认）`}
                >
                  <Trash2 size={11} />
                  <span>清空数据</span>
                </button>

                {isRunning && (
                  <>
                    <span>•</span>
                    <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <Clock size={13} />
                      运行时间: <strong style={{ color: 'var(--primary)' }}>{formatDuration(uptimeSeconds)}</strong>
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* 右侧快捷动作 */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            {/* 统一终端与抽屉显隐切换按钮 */}
            {(isRunning || isStarting || logs.length > 0) && (
              <button
                onClick={() => setTopDrawer(topDrawer ? null : 'logs')}
                className={`btn ${topDrawer ? 'btn-primary' : 'btn-secondary'}`}
                style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', padding: '6px 12px' }}
                title={topDrawer ? '收起终端' : '打开实时终端'}
              >
                <Terminal size={14} />
                {topDrawer ? '收起终端' : '打开终端'}
                {logs.length > 0 && (
                  <span style={{
                    fontSize: '10.5px',
                    padding: '0 5px',
                    borderRadius: '8px',
                    background: topDrawer ? 'rgba(255,255,255,0.25)' : 'var(--bg-input)',
                    marginLeft: '2px'
                  }}>
                    {logs.length}
                  </span>
                )}
              </button>
            )}

            {isRunning && (
              <>
                <button onClick={copyEndpoint} className="btn btn-secondary" style={{ fontSize: '13px', padding: '6px 12px' }}>
                  <Copy size={14} />
                  复制端点
                </button>
                <a
                  href={serverStatus?.endpoint}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-secondary"
                  style={{ textDecoration: 'none', fontSize: '13px', padding: '6px 12px' }}
                >
                  <ExternalLink size={14} />
                  WebUI
                </a>
              </>
            )}

            {!isRunning ? (
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                {isRouterMode && (
                  <button
                    onClick={handleStartRouterStandby}
                    disabled={isBusy || actionBusy || models.length === 0}
                    className="btn btn-secondary"
                    style={{ padding: '7px 13px', fontSize: '12.5px', fontWeight: 600 }}
                    title="启动 8080 路由网关但不预先占用显存，之后可随时勾选多个模型开启或由外部请求自动按需加载"
                  >
                    <Globe size={14} />
                    仅启动网关待命
                  </button>
                )}
                <button
                  onClick={isRouterMode && checkedModels.length > 1 ? handleBatchLoadChecked : handleStart}
                  disabled={isBusy || actionBusy || models.length === 0}
                  className="btn btn-primary"
                  style={{ padding: '8px 18px', fontSize: '13.5px', fontWeight: 700 }}
                >
                  <Play size={16} />
                  {isStarting
                    ? '启动中...'
                    : (isRouterMode && checkedModels.length > 1
                        ? `启动并加载已选 (${checkedModels.length})`
                        : '启动 Llama 服务')}
                </button>
              </div>
            ) : (
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                {isRouterMode && activeRouterModels.length > 0 && (
                  <button
                    onClick={handlePauseAllModels}
                    disabled={isBusy || actionBusy}
                    className="btn btn-secondary"
                    style={{
                      fontSize: '13px',
                      padding: '6px 12px',
                      color: 'var(--c-amber)',
                      borderColor: 'rgba(245, 158, 11, 0.45)',
                      background: 'rgba(245, 158, 11, 0.08)'
                    }}
                    title="卸载全部已加载模型释放 100% 显存，保持网关待命，方便重新多选开启其他多个模型"
                  >
                    <Pause size={14} />
                    暂停全部模型 ({activeRouterModels.length})
                  </button>
                )}
                <button
                  onClick={onRestartServer}
                  disabled={isBusy || actionBusy}
                  className="btn btn-secondary"
                  style={{ fontSize: '13px', padding: '6px 12px' }}
                  title="重启服务"
                >
                  <RotateCcw size={14} />
                  重启
                </button>
                <button
                  onClick={onStopServer}
                  disabled={isBusy || actionBusy}
                  className="btn btn-danger"
                  style={{ padding: '6px 16px', fontSize: '13px' }}
                >
                  <Square size={14} />
                  {isStopping ? '停止中...' : '停止服务'}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* 展开的抽屉面板：实时终端 或 推断对话（始终挂载，收起时仅隐藏，防止对话状态与生成请求丢失） */}
        <div style={{
            marginTop: '16px',
            paddingTop: '16px',
            borderTop: '1px solid var(--border-color)',
            animation: 'fadeIn 0.2s ease-out',
            display: topDrawer ? 'block' : 'none'
          }}>
            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: '10px'
            }}>
              <div style={{ display: 'flex', gap: '6px' }}>
                <button
                  onClick={() => setTopDrawer('logs')}
                  className={`btn ${topDrawer === 'logs' ? 'btn-primary' : 'btn-ghost'}`}
                  style={{ fontSize: '12.5px', padding: '4px 12px', borderRadius: '6px' }}
                >
                  <Terminal size={14} />
                  实时终端日志 ({logs.length})
                </button>
                {isRunning && (
                  <button
                    onClick={() => setTopDrawer('chat')}
                    className={`btn ${topDrawer === 'chat' ? 'btn-primary' : 'btn-ghost'}`}
                    style={{ fontSize: '12.5px', padding: '4px 12px', borderRadius: '6px' }}
                  >
                    <MessageSquare size={14} />
                    快速推断对话
                  </button>
                )}
              </div>

              <button
                onClick={() => setTopDrawer(null)}
                className="btn btn-ghost"
                style={{ fontSize: '12px', padding: '3px 8px' }}
              >
                收起面板
              </button>
            </div>

            {/* 两个面板均保持挂载，仅通过显隐切换，避免切走时对话状态丢失、生成中的请求无法停止 */}
            <div style={{ display: topDrawer === 'logs' ? 'block' : 'none' }}>
              {isRouterMode ? <div style={{
                display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 440px), 1fr))', gap: 12
              }}>
                <LogViewer title="网关日志" logs={logGroups.get(null)} addToast={addToast} onClear={onClearLogs} />
                <LogViewer title={activeLogId ? (
                  <select aria-label="切换模型日志" className="input-text" value={activeLogId}
                    onChange={event => setSelectedLogId(event.target.value)}>
                    {modelLogIds.map(id => <option key={id} value={id}>{id}</option>)}
                  </select>
                ) : '模型日志'} logs={logGroups.get(activeLogId) || []} addToast={addToast} />
              </div> : <LogViewer logs={logs} onClear={onClearLogs} addToast={addToast} />}
            </div>
            <div style={{ display: topDrawer === 'chat' ? 'block' : 'none' }}>
              <ChatPlayground
                serverStatus={serverStatus}
                models={models}
                selectedModel={selectedModel}
                addToast={addToast}
              />
            </div>
          </div>
      </div>

      {/* 核心三列看板布局 (流水线式：1.已选模型 -> 2.一键方案 -> 3.参数启动) */}
      <div className="three-column-grid">
        
        {/* 第 1 列：已有的模型 */}
        <div className="glass-panel" style={{
          padding: '16px',
          display: 'flex',
          flexDirection: 'column',
          gap: '10px',
          height: '100%',
          maxHeight: '100%',
          boxSizing: 'border-box',
          overflow: 'hidden'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
              <HardDrive size={16} style={{ color: 'var(--primary)' }} />
              <h3 style={{ fontSize: '14px', fontWeight: 700, margin: 0 }}>已有的模型</h3>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              {onDownloadClick && (
                <button
                  type="button"
                  onClick={onDownloadClick}
                  className="btn btn-ghost"
                  style={{
                    padding: '2px 7px',
                    fontSize: '11px',
                    color: 'var(--primary)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '3px',
                    height: '22px',
                    border: '1px solid rgba(9, 105, 218, 0.25)',
                    background: 'rgba(9, 105, 218, 0.06)',
                    borderRadius: '4px'
                  }}
                  title="下载与导入新模型"
                >
                  <Plus size={12} />
                  <span>添加</span>
                </button>
              )}
              <span className="badge badge-neutral" style={{ fontSize: '10.5px' }}>
                共 {models.length} 个
              </span>
            </div>
          </div>

          {/* 搜索框与隐藏切换 */}
          {(models.length > 1 || hiddenModelsCount > 0) && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <div style={{ position: 'relative', flex: 1 }}>
                <input
                  type="text"
                  placeholder="搜索模型/量化..."
                  value={modelSearch}
                  onChange={(e) => setModelSearch(e.target.value)}
                  className="input-text"
                  style={{
                    fontSize: '11.5px',
                    padding: '4px 8px 4px 26px',
                    background: 'var(--bg-input)',
                    width: '100%'
                  }}
                />
                <Search size={12} style={{ position: 'absolute', left: '8px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-dim)', pointerEvents: 'none' }} />
              </div>

              {hiddenModelsCount > 0 && (
                <button
                  type="button"
                  onClick={() => setShowHiddenModels(prev => !prev)}
                  className="btn btn-ghost"
                  style={{
                    padding: '3px 6px',
                    fontSize: '10.5px',
                    color: showHiddenModels ? 'var(--c-llama-sky)' : 'var(--text-dim)',
                    background: showHiddenModels ? 'rgba(14, 165, 233, 0.1)' : 'transparent',
                    border: '1px solid var(--border-subtle)',
                    whiteSpace: 'nowrap'
                  }}
                  title={showHiddenModels ? '点击隐藏已隐藏的模型' : '点击查看已隐藏的模型'}
                >
                  {showHiddenModels ? <Eye size={11} /> : <EyeOff size={11} />}
                  <span>{showHiddenModels ? '隐藏' : '包含'}({hiddenModelsCount})</span>
                </button>
              )}
            </div>
          )}

          {/* 多选快捷工具条（Router 模式下显示，支持批量勾选开关多个模型） */}
          {isRouterMode && filteredModels.length > 0 && (
            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              fontSize: '10.5px',
              color: 'var(--text-dim)',
              padding: '2px 4px'
            }}>
              <span>可勾选多个模型批量开启/卸载</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <button
                  type="button"
                  disabled={selectableModels.length === 0}
                  onClick={() => setCheckedModels(allVisibleModelsChecked ? [] : selectableModels)}
                  style={{
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--primary)',
                    cursor: 'pointer',
                    fontSize: '10.5px',
                    padding: 0,
                    fontWeight: 600
                  }}
                >
                  {allVisibleModelsChecked ? '取消全选' : '全选可见'}
                </button>
                {checkedModels.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setCheckedModels([])}
                    style={{
                      border: 'none',
                      background: 'transparent',
                      color: 'var(--text-muted)',
                      cursor: 'pointer',
                      fontSize: '10.5px',
                      padding: 0
                    }}
                  >
                    清空({checkedModels.length})
                  </button>
                )}
              </div>
            </div>
          )}

          {/* 模型卡片垂直列表 */}
          <div style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            paddingRight: '3px'
          }}>
            {filteredModels.length === 0 ? (
              <div style={{
                flex: 1,
                minHeight: '140px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '24px 16px',
                textAlign: 'center',
                color: 'var(--text-muted)',
                background: 'var(--bg-subtle)',
                borderRadius: '8px',
                fontSize: '12.5px',
                border: '1px dashed var(--border-color)'
              }}>
                {models.length === 0 ? '暂无本地模型，请点击右上角下载添加' : '未搜索到匹配的模型'}
              </div>
            ) : (
              filteredModels.map((m) => {
                const isSelected = selectedModel === m.filename;
                const runtimeSt = getModelRuntimeStatus(m.filename);
                const isModelLoaded = runtimeSt === 'loaded';
                const isModelLoading = runtimeSt === 'loading';
                const isModelFailed = runtimeSt === 'failed';
                const isChecked = checkedModels.includes(m.filename);
                const isRerank = m.isRerankModel || m.launchParams?.reranking || /rerank/i.test(m.filename);
                const isEmbed = !isRerank && (m.isEmbeddingModel || m.launchParams?.embeddings || /embed|bge/i.test(m.filename));

                return (
                  <div
                    key={m.filename}
                    onClick={() => setSelectedModel(m.filename)}
                    className="glass-panel glass-panel-hover"
                    style={{
                      padding: '10px 11px',
                      cursor: 'pointer',
                      background: isSelected ? 'rgba(9, 105, 218, 0.1)' : 'var(--bg-card)',
                      border: isSelected 
                        ? '1.5px solid var(--primary)' 
                        : isModelLoaded
                        ? '1.5px solid var(--c-emerald)' 
                        : isModelLoading
                        ? '1.5px solid var(--c-amber)'
                        : '1px solid var(--border-color)',
                      borderRadius: '8px',
                      transition: 'all 0.15s ease'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '8px' }}>
                      {isRouterMode && !m.isBroken && (
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => toggleCheckModel(m.filename, e)}
                          style={{
                            marginTop: '3px',
                            width: '14px',
                            height: '14px',
                            accentColor: 'var(--primary)',
                            cursor: 'pointer',
                            flexShrink: 0
                          }}
                          title="勾选以参与批量加载或批量卸载"
                        />
                      )}

                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{
                          fontSize: '12.5px',
                          fontWeight: isSelected ? 700 : 600,
                          color: isSelected ? 'var(--primary)' : 'var(--text-main)',
                          wordBreak: 'break-all',
                          lineHeight: '1.35'
                        }}>
                          <span title={m.filename}>{m.customName || m.defaultName || m.filename}</span>
                        </div>
                        <div style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '5px',
                          flexWrap: 'wrap',
                          marginTop: '4px',
                          fontSize: '10.5px',
                          color: 'var(--text-dim)'
                        }}>
                          <span>{m.sizeFormatted}</span>
                          <span>·</span>
                          <span className="badge badge-neutral" style={{ padding: '0px 4px', fontSize: '9.5px' }}>{m.quant}</span>
                          {isRerank && (
                            <span className="badge badge-amber" style={{ padding: '0px 4px', fontSize: '9px' }}>RERANK</span>
                          )}
                          {isEmbed && (
                            <span className="badge badge-purple" style={{ padding: '0px 4px', fontSize: '9px' }}>EMB</span>
                          )}
                          {!isRerank && !isEmbed && (getParamsForModel(m.filename)?.mmproj) && (
                            <span
                              className="badge badge-emerald"
                              style={{ padding: '0px 4px', fontSize: '9px', display: 'inline-flex', alignItems: 'center', gap: '2px' }}
                              title={`已挂载视觉投影: ${getParamsForModel(m.filename).mmproj}`}
                            >
                              <ImageIcon size={8} /> VL
                            </span>
                          )}
                          {!isRerank && !isEmbed && !(getParamsForModel(m.filename)?.mmproj) && m.supportsVision && (
                            <span
                              className="badge badge-emerald"
                              style={{ padding: '0px 4px', fontSize: '9px', display: 'inline-flex', alignItems: 'center', gap: '2px' }}
                              title={m.mmprojFilename
                                ? `支持图像输入（参照模型收藏库），可在右侧挂载视觉投影: ${m.mmprojFilename}`
                                : '支持图像输入（参照模型收藏库），可在右侧挂载本地 mmproj 视觉投影文件'}
                            >
                              <ImageIcon size={8} /> 支持图像
                            </span>
                          )}
                          {m.family && <span>· {m.family}</span>}
                        </div>
                      </div>

                      {/* 运行中状态徽章 + 独立加载/卸载小按钮 */}
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '4px', flexShrink: 0 }}>
                        {m.isBroken && (
                          <span className="badge badge-rose" style={{ fontSize: '9px', padding: '1px 4px' }}>
                            <AlertTriangle size={9} /> 失效
                          </span>
                        )}
                        {m.isHidden && (
                          <span className="badge badge-neutral" style={{ fontSize: '9px', padding: '1px 4px' }}>
                            <EyeOff size={9} /> 隐藏
                          </span>
                        )}
                        {isModelLoaded && (
                          <span className="badge badge-emerald" style={{ fontSize: '9px', padding: '1px 5px' }}>
                            运行中
                          </span>
                        )}
                        {isModelLoading && (
                          <span className="badge badge-amber" style={{ fontSize: '9px', padding: '1px 5px' }}>
                            加载中...
                          </span>
                        )}
                        {isModelFailed && (
                          <span className="badge badge-rose" style={{ fontSize: '9px', padding: '1px 5px' }}>
                            失败
                          </span>
                        )}

                        {isRouterMode && !m.isBroken && (
                          (isModelLoaded || isModelLoading) ? (
                            <button
                              type="button"
                              onClick={(e) => handleQuickUnloadModel(m.filename, e)}
                              disabled={actionBusy || isBusy}
                              style={{
                                fontSize: '10px',
                                padding: '2px 6px',
                                borderRadius: '4px',
                                border: '1px solid rgba(239, 68, 68, 0.35)',
                                background: 'rgba(239, 68, 68, 0.08)',
                                color: 'var(--c-rose)',
                                cursor: 'pointer',
                                fontWeight: 600
                              }}
                              title="单独卸载此模型并释放显存（不影响其他在跑模型）"
                            >
                              卸载
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={(e) => handleQuickLoadModel(m.filename, e)}
                              disabled={actionBusy || isBusy}
                              style={{
                                fontSize: '10px',
                                padding: '2px 6px',
                                borderRadius: '4px',
                                border: '1px solid rgba(14, 165, 233, 0.35)',
                                background: 'rgba(14, 165, 233, 0.08)',
                                color: 'var(--primary)',
                                cursor: 'pointer',
                                fontWeight: 600
                              }}
                              title="以此模型的专属参数并行加载开启"
                            >
                              + 加载
                            </button>
                          )
                        )}

                        {!isRouterMode && isSelected && !isModelLoaded && !m.isBroken && (
                          <CheckCircle2 size={13} style={{ color: 'var(--primary)' }} />
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* 底部多选批量启动/卸载操作条 */}
          {isRouterMode && checkedModels.length > 0 && (
            <div style={{
              marginTop: 'auto',
              padding: '8px 10px',
              borderRadius: '7px',
              background: 'rgba(14, 165, 233, 0.08)',
              border: '1px solid rgba(14, 165, 233, 0.3)',
              display: 'flex',
              flexDirection: 'column',
              gap: '6px'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '11px' }}>
                <span style={{ fontWeight: 700, color: 'var(--text-main)' }}>
                  已选 {checkedModels.length} 个模型
                  {modelsMax > 0 && checkedModels.length > modelsMax && (
                    <span style={{ color: 'var(--c-amber)', marginLeft: '4px', fontWeight: 600 }}>
                      (超上限 {modelsMax})
                    </span>
                  )}
                </span>
                <strong style={{ color: checkedModelsTotalVram > 16 ? 'var(--c-amber)' : 'var(--primary)' }}>
                  合计 ~{checkedModelsTotalVram.toFixed(1)} GB
                </strong>
              </div>
              <div style={{ display: 'flex', gap: '6px' }}>
                <button
                  type="button"
                  onClick={handleBatchLoadChecked}
                  disabled={actionBusy || isBusy}
                  className="btn btn-primary"
                  style={{ flex: 1, justifyContent: 'center', fontSize: '11.5px', padding: '5px 8px', fontWeight: 700 }}
                >
                  <Play size={12} />
                  批量加载 ({checkedModels.length})
                </button>
                {checkedModels.some(f => ['loaded', 'loading'].includes(getModelRuntimeStatus(f))) && (
                  <button
                    type="button"
                    onClick={handleBatchUnloadChecked}
                    disabled={actionBusy || isBusy}
                    className="btn btn-danger"
                    style={{ justifyContent: 'center', fontSize: '11.5px', padding: '5px 8px' }}
                  >
                    <Square size={11} />
                    批量卸载
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* 第 2 列：一键预设方案 (两列展示预设卡片) */}
        <div className="glass-panel" style={{
          padding: '16px',
          display: 'flex',
          flexDirection: 'column',
          gap: '10px',
          height: '100%',
          maxHeight: '100%',
          boxSizing: 'border-box',
          overflow: 'hidden'
        }}>
          {/* 头部标题与新建按钮 */}
          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Sparkles size={16} style={{ color: 'var(--primary)' }} />
              <h3 style={{ fontSize: '14px', fontWeight: 700, margin: 0 }}>
                预设模板（点击套用）
              </h3>
              <span className="badge badge-neutral" style={{ fontSize: '10px' }}>
                {filteredPresets.length} 可用
              </span>
            </div>
            
            <button
              onClick={handleSelectNewCustom}
              className="btn btn-primary"
              style={{ fontSize: '11px', padding: '2px 8px', borderRadius: '5px' }}
              title="载入默认参数并在右侧调整新建方案"
            >
              <Plus size={12} />
              新建预设
            </button>
          </div>

          {/* 筛选工具栏 */}
          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '6px',
            flexWrap: 'wrap',
            padding: '5px 8px',
            background: 'var(--bg-subtle)',
            borderRadius: '6px',
            border: '1px solid var(--border-color)'
          }}>
            {/* 分类 */}
            <select
              value={scopeFilter}
              onChange={(e) => setScopeFilter(e.target.value)}
              className="input-select"
              style={{ fontSize: '11px', padding: '2px 4px', width: 'auto', flex: 1, minWidth: '70px', background: 'var(--bg-input)' }}
              title="按方案类型过滤"
            >
              <option value="all">全部方案</option>
              <option value="model">模型专属</option>
              <option value="global">通用全局</option>
              <option value="custom">仅自定义</option>
              <option value="system">官方系统</option>
            </select>

            {/* CTX */}
            <select
              value={ctxFilter}
              onChange={(e) => setCtxFilter(e.target.value)}
              className="input-select"
              style={{ fontSize: '11px', padding: '2px 4px', width: 'auto', minWidth: '60px', background: 'var(--bg-input)' }}
              title="按上下文过滤"
            >
              <option value="all">全CTX</option>
              <option value="8000">8K</option>
              <option value="32768">32K</option>
              <option value="65536">64K</option>
            </select>

            {/* 显存 */}
            <select
              value={vramFilter}
              onChange={(e) => setVramFilter(e.target.value)}
              className="input-select"
              style={{ fontSize: '11px', padding: '2px 4px', width: 'auto', minWidth: '65px', background: 'var(--bg-input)' }}
              title="按显存占用过滤"
            >
              <option value="all">全显存</option>
              <option value="low">≤8G</option>
              <option value="medium">8~10G</option>
              <option value="high">&gt;10G</option>
              <option value="hybrid">混合</option>
            </select>

            {/* 重置预设方案与管理 */}
            <button
              onClick={() => setIsResetPresetsModalOpen(true)}
              className="btn btn-ghost"
              style={{ padding: '2px 5px', fontSize: '11px', color: 'var(--text-dim)' }}
              title="预设方案重置与自定义配置清理"
            >
              <RotateCcw size={12} />
            </button>
          </div>

          {/* 预设卡片两列网格列表 (内部平滑滚动) */}
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
            gap: '8px',
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            paddingRight: '3px',
            alignContent: 'start'
          }}>
            {/* 1. 方案卡片列表 */}
            {filteredPresets.map((preset) => {
              const isSelected = selectedPresetId === preset.id;
              // 优先匹配预设的专属模型，否则匹配当前选中模型
              const targetModelForPreset = preset.modelFilename 
                ? (models.find(m => m.filename.toLowerCase() === preset.modelFilename.toLowerCase()) || currentModelObj)
                : currentModelObj;

              const effectivePresetMmproj = preset.params?.mmproj || (modelCapabilities.mmproj?.supported ? (params.mmproj || '') : '');
              const vramEst = estimateFullContextVram({
                modelSizeBytes: targetModelForPreset?.sizeBytes || targetModelForPreset?.size || 0,
                modelFilename: targetModelForPreset?.filename || '',
                numLayers: targetModelForPreset?.ggufMeta?.blockCount ?? null,
                numKvHeads: targetModelForPreset?.ggufMeta?.kvHeadCount ?? null,
                headDim: targetModelForPreset?.ggufMeta?.headDim || 128,
                ...preset.params,
                mmproj: effectivePresetMmproj,
                mmprojSizeBytes: resolveMmprojSizeBytes(effectivePresetMmproj)
              });

              return (
                <div
                  key={preset.id}
                  onClick={() => !isParamLocked && handleApplyPreset(preset)}
                  className="glass-panel glass-panel-hover"
                  style={{
                    padding: '10px 11px',
                    cursor: isParamLocked ? 'not-allowed' : 'pointer',
                    opacity: isParamLocked ? 0.7 : 1,
                    background: isSelected ? 'rgba(9, 105, 218, 0.1)' : 'var(--bg-card)',
                    borderColor: isSelected ? 'var(--primary)' : 'var(--border-color)',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    gap: '6px',
                    borderRadius: '7px',
                    position: 'relative'
                  }}
                >
                    <div>
                      {/* 卡片头部：徽章 + 操作 */}
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '3px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '3px', flexWrap: 'wrap' }}>
                          {preset.isCustom ? (
                            <>
                              <span className="badge badge-purple" style={{ fontSize: '8.5px', padding: '0px 3px' }}>
                                自定义
                              </span>
                              <span 
                                className="badge"
                                style={{
                                  fontSize: '8.5px',
                                  padding: '0px 3px',
                                  background: 'rgba(245, 158, 11, 0.15)',
                                  color: 'var(--c-amber)',
                                  borderColor: 'rgba(245, 158, 11, 0.3)',
                                  fontWeight: 700
                                }}
                                title="排序优先级"
                              >
                                ★ {preset.priority ?? 50}
                              </span>
                              {preset.modelFilename && (
                                <span className="badge badge-primary" style={{ fontSize: '8.5px', padding: '0px 3px' }} title={`专属模型: ${preset.modelFilename}`}>
                                  专属
                                </span>
                              )}
                            </>
                          ) : (
                            <span className="badge badge-neutral" style={{ fontSize: '8.5px', padding: '0px 3px' }}>
                              官方
                            </span>
                          )}
                        </div>

                        {/* 动作组 */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: '1px' }}>
                          {preset.isCustom ? (
                            <>
                              <button
                                onClick={(e) => handleEditPreset(preset, e)}
                                className="btn btn-ghost"
                                style={{ padding: '1px 3px', height: '18px' }}
                                title="编辑方案"
                              >
                                <Edit3 size={10} style={{ color: 'var(--text-dim)' }} />
                              </button>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setPresetToDelete(preset);
                                }}
                                className="btn btn-ghost"
                                style={{ padding: '1px 3px', height: '18px', color: 'var(--c-rose)' }}
                                title="删除方案"
                              >
                                <Trash2 size={10} />
                              </button>
                            </>
                          ) : (
                            <button
                              onClick={(e) => handleForkPreset(preset, e)}
                              className="btn btn-ghost"
                              style={{ padding: '1px 3px', height: '18px' }}
                              title="以此为模板另存自定义方案"
                            >
                              <Copy size={10} style={{ color: 'var(--text-dim)' }} />
                            </button>
                          )}

                          {isSelected && (
                            <CheckCircle2 size={12} style={{ color: 'var(--primary)', marginLeft: '1px' }} />
                          )}
                        </div>
                      </div>

                      {/* 方案名称 & 描述 */}
                      <div style={{
                        fontWeight: 700,
                        fontSize: '12px',
                        color: isSelected ? 'var(--primary)' : 'var(--text-main)',
                        marginBottom: '2px',
                        lineHeight: '1.3'
                      }}>
                        {preset.name}
                      </div>
                      <p style={{
                        fontSize: '10px',
                        color: 'var(--text-dim)',
                        lineHeight: '1.3',
                        margin: '0 0 4px 0',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        display: '-webkit-box',
                        WebkitLineClamp: 2,
                        WebkitBoxOrient: 'vertical'
                      }}>
                        {preset.desc || '暂无描述'}
                      </p>
                    </div>

                    {/* 参数徽章 & 显存 */}
                    <div>
                      <div style={{ display: 'flex', gap: '3px', flexWrap: 'wrap', marginBottom: '4px' }}>
                        <span className="badge badge-primary" style={{ fontSize: '8.5px', padding: '0px 3px' }}>{preset.params.ctxSize >= 1000 ? `${preset.params.ctxSize/1000}K` : preset.params.ctxSize}</span>
                        <span className="badge badge-purple" style={{ fontSize: '8.5px', padding: '0px 3px' }}>GPU:{preset.params.nGpuLayers}</span>
                        <span className="badge badge-neutral" style={{ fontSize: '8.5px', padding: '0px 3px' }}>{preset.params.cacheTypeK}</span>
                        {preset.params.flashAttn && <span className="badge badge-emerald" style={{ fontSize: '8.5px', padding: '0px 3px' }}>FA</span>}
                      </div>

                      <div style={{
                        paddingTop: '4px',
                        borderTop: '1px dashed var(--border-color)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        fontSize: '10px'
                      }}>
                        <span style={{ color: 'var(--text-dim)' }}>满载显存:</span>
                        <strong style={{
                          color: vramEst.totalVramNumber > 11 ? 'var(--c-amber)' : vramEst.totalVramNumber > 8 ? 'var(--primary)' : 'var(--c-emerald)'
                        }}>
                          ~{vramEst.totalVram}G
                        </strong>
                      </div>
                    </div>
                  </div>
                );
              })}

            {/* 2. 新建自定义方案卡片 (除了官方系统分类外常驻展示，永远保持新增卡片形态) */}
            {scopeFilter !== 'system' && (() => {
              const isNewCustomSelected = selectedPresetId === '__new_custom__';

              return (
                <div
                  key="__new_custom__"
                  onClick={() => !isParamLocked && handleSelectNewCustom()}
                  className="glass-panel glass-panel-hover"
                  style={{
                    padding: '16px 12px',
                    cursor: isParamLocked ? 'not-allowed' : 'pointer',
                    opacity: isParamLocked ? 0.7 : 1,
                    background: isNewCustomSelected ? 'rgba(9, 105, 218, 0.08)' : 'var(--bg-subtle)',
                    borderColor: isNewCustomSelected ? 'var(--primary)' : 'var(--border-highlight)',
                    borderStyle: 'dashed',
                    borderWidth: isNewCustomSelected ? '1.5px' : '1px',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    textAlign: 'center',
                    gap: '8px',
                    borderRadius: '7px',
                    minHeight: '120px',
                    position: 'relative',
                    transition: 'all 0.15s ease'
                  }}
                  title={isNewCustomSelected ? "当前正在右侧配置自定义启动参数" : "点击载入默认参数并在右侧调整"}
                >
                  {/* 选中时右上角对勾标记 */}
                  {isNewCustomSelected && (
                    <div style={{ position: 'absolute', top: '8px', right: '8px' }}>
                      <CheckCircle2 size={13} style={{ color: 'var(--primary)' }} />
                    </div>
                  )}

                  {/* 新增圆形加号图标 */}
                  <div style={{
                    width: '32px',
                    height: '32px',
                    borderRadius: '50%',
                    background: isNewCustomSelected ? 'rgba(9, 105, 218, 0.18)' : 'rgba(9, 105, 218, 0.1)',
                    color: 'var(--primary)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    transition: 'all 0.15s ease'
                  }}>
                    <Plus size={18} />
                  </div>

                  <div>
                    <div style={{
                      fontSize: '12px',
                      fontWeight: 700,
                      color: isNewCustomSelected ? 'var(--primary)' : 'var(--text-main)',
                      marginBottom: '2px'
                    }}>
                      新建自定义方案
                    </div>
                    <div style={{
                      fontSize: '9.5px',
                      color: isNewCustomSelected ? 'var(--primary)' : 'var(--text-dim)',
                      lineHeight: '1.3'
                    }}>
                      {isNewCustomSelected
                        ? '已载入默认参数 · 请在右侧微调后另存'
                        : '点击载入默认参数 · 在右侧微调另存'}
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* 3. 官方系统无匹配时的空状态提示 */}
            {scopeFilter === 'system' && filteredPresets.length === 0 && (
              <div style={{
                gridColumn: '1 / -1',
                padding: '24px',
                textAlign: 'center',
                color: 'var(--text-muted)',
                background: 'var(--bg-subtle)',
                borderRadius: '8px',
                border: '1px dashed var(--border-color)',
                fontSize: '12px'
              }}>
                <p style={{ margin: 0 }}>
                  {config?.hideOfficialPresets
                    ? '已在系统设置中屏蔽官方预设方案，如需恢复请前往「设置」关闭屏蔽'
                    : '未找到匹配的官方系统预设方案'}
                </p>
              </div>
            )}
          </div>
        </div>

        {/* 第 3 列：具体启动参数与启动执行 (重要参数置顶) */}
        <div className="glass-panel" style={{
          padding: '16px',
          display: 'flex',
          flexDirection: 'column',
          gap: '10px',
          height: '100%',
          maxHeight: '100%',
          boxSizing: 'border-box',
          overflow: 'hidden'
        }}>
          {/* 头部标题与模型参数保存 / 另存方案按钮 */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
              <Sliders size={16} style={{ color: 'var(--primary)', flexShrink: 0 }} />
              <h3 style={{ fontSize: '14px', fontWeight: 700, margin: 0, whiteSpace: 'nowrap' }}>本次启动参数</h3>
              {selectedModel && currentModelObj?.launchParams ? (
                <span
                  className="badge"
                  style={{
                    fontSize: '10px',
                    padding: '1px 6px',
                    background: 'rgba(16, 185, 129, 0.14)',
                    color: 'var(--c-emerald)',
                    border: '1px solid rgba(16, 185, 129, 0.3)',
                    whiteSpace: 'nowrap'
                  }}
                  title="当前模型已记忆专属启动参数，优先于推荐默认与全局默认"
                >
                  已记忆
                </span>
              ) : selectedModel && currentModelObj?.recommendedParams ? (
                <span
                  className="badge"
                  style={{
                    fontSize: '10px',
                    padding: '1px 6px',
                    background: 'rgba(14, 165, 233, 0.14)',
                    color: 'var(--primary)',
                    border: '1px solid rgba(14, 165, 233, 0.3)',
                    whiteSpace: 'nowrap'
                  }}
                  title="当前已套用该推荐模型的初始化默认参数，可按需微调或记忆保存"
                >
                  推荐默认
                </span>
              ) : null}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexShrink: 0 }}>
              {selectedModel && onUpdateModelMeta && currentModelObj?.launchParams && (
                <button
                  type="button"
                  onClick={handleResetModelExclusiveParams}
                  className="btn btn-ghost"
                  style={{
                    fontSize: '11px',
                    padding: '2px 6px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '3px',
                    border: '1px solid var(--border-color)'
                  }}
                  title={currentModelObj?.recommendedParams ? '清除已记忆参数，恢复推荐默认参数' : '清除已记忆参数，恢复跟随全局默认'}
                >
                  <RotateCcw size={11} />
                  恢复默认
                </button>
              )}

              {selectedModel && onUpdateModelMeta && (
                <button
                  type="button"
                  onClick={handleSaveModelExclusiveParams}
                  className="btn btn-ghost"
                  style={{
                    fontSize: '11px',
                    padding: '2px 7px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '3px',
                    border: '1px solid var(--border-color)'
                  }}
                  title="将当前参数绑定记忆到此模型（方便预先配好多个模型后一键批量启动）"
                >
                  <Save size={11} style={{ color: 'var(--c-emerald)' }} />
                  记忆到模型
                </button>
              )}

              <button
                onClick={handleSaveCurrentParamsAsPreset}
                className="btn btn-secondary"
                style={{ fontSize: '11px', padding: '2px 8px', display: 'flex', alignItems: 'center', gap: '4px' }}
                title="将当前调整的参数另存为独立方案"
              >
                <Bookmark size={11} style={{ color: 'var(--primary)' }} />
                另存方案
              </button>
            </div>
          </div>

          {/* 参数表单区域 (可内部平滑滚动) */}
          <div style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            paddingRight: '3px'
          }}>
            {/* 🌟 核心重要参数（置顶区） */}
            <div style={{
              padding: '10px 11px',
              background: 'var(--bg-subtle)',
              borderRadius: '7px',
              border: '1px solid var(--border-color)',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px'
            }}>
              <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--primary)', display: 'flex', alignItems: 'center', gap: '4px' }}>
                <span>🌟 核心关键参数</span>
              </div>

              {/* 1. GPU 卸载层数 (-ngl) */}
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '3px' }}>
                  <label className="input-label" style={{ margin: 0, fontSize: '11.5px', fontWeight: 600 }}>GPU 卸载层数 (-ngl):</label>
                  <span style={{ color: 'var(--primary)', fontWeight: 700, fontSize: '12px' }}>{params.nGpuLayers}</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="99"
                  value={params.nGpuLayers}
                  onChange={(e) => setParams({ ...params, nGpuLayers: parseInt(e.target.value, 10) })}
                  disabled={isParamLocked}
                  className="range-slider"
                />
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '9.5px', color: 'var(--text-dim)', marginTop: '2px' }}>
                  <span>0 (纯CPU)</span>
                  <span>30 (部分显存)</span>
                  <span>99 (全层GPU)</span>
                </div>
              </div>

              {/* 2. 上下文窗口大小 (-c / --ctx-size)，支持 1 ~ 10,000,000 任意正整数自定义 */}
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '3px', gap: '6px' }}>
                  <label className="input-label" style={{ margin: 0, fontSize: '11.5px', fontWeight: 600 }}>上下文窗口 (-c / --ctx-size):</label>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                    {modelCapabilities.maxContextLength && (
                      <span
                        style={{ fontSize: '9.5px', color: 'var(--text-dim)', background: 'var(--bg-card)', padding: '0 4px', borderRadius: '3px', border: '1px solid var(--border-color)' }}
                        title={`该 GGUF 模型原生最大上下文长度为 ${modelCapabilities.maxContextLength.toLocaleString()} tokens`}
                      >
                        原生上限 {modelCapabilities.maxContextLength >= 1024 ? `${Math.round(modelCapabilities.maxContextLength / 1024)}K` : modelCapabilities.maxContextLength}
                      </span>
                    )}
                    <span style={{ color: 'var(--primary)', fontWeight: 700, fontSize: '12px' }}>
                      {Number(params.ctxSize) >= 1000 ? `${(Number(params.ctxSize) / 1000).toFixed(Number(params.ctxSize) % 1000 === 0 ? 0 : 1)}K` : params.ctxSize}
                    </span>
                  </div>
                </div>
                <input
                  type="number"
                  min="1"
                  max="10000000"
                  step="1"
                  value={params.ctxSize}
                  onChange={(e) => {
                    const v = parseInt(e.target.value, 10);
                    if (Number.isNaN(v)) {
                      setParams({ ...params, ctxSize: '' });
                    } else {
                      setParams({ ...params, ctxSize: Math.min(10000000, Math.max(1, v)) });
                    }
                  }}
                  disabled={isParamLocked}
                  className="input-text"
                  style={{ fontSize: '11.5px', padding: '5px 7px' }}
                  title="可输入任意正整数（1 ~ 10,000,000）"
                />
                {/* 常用档位快捷选择（超出模型原生上下文上限的档位自动置灰） */}
                <div style={{ display: 'flex', gap: '4px', marginTop: '4px', flexWrap: 'wrap' }}>
                  {[4096, 8000, 16384, 32768, 65536, 131072].map((v) => {
                    const exceedsNative = Boolean(modelCapabilities.maxContextLength && v > modelCapabilities.maxContextLength);
                    const btnDisabled = isParamLocked || exceedsNative;
                    return (
                      <button
                        key={v}
                        type="button"
                        disabled={btnDisabled}
                        onClick={() => !exceedsNative && setParams({ ...params, ctxSize: v })}
                        style={{
                          fontSize: '10px',
                          padding: '1px 6px',
                          borderRadius: '4px',
                          border: `1px solid ${params.ctxSize === v && !exceedsNative ? 'var(--primary)' : 'var(--border-color)'}`,
                          background: exceedsNative ? 'var(--bg-subtle)' : params.ctxSize === v ? 'rgba(14, 165, 233, 0.12)' : 'transparent',
                          color: exceedsNative ? 'var(--text-dim)' : params.ctxSize === v ? 'var(--primary)' : 'var(--text-dim)',
                          cursor: btnDisabled ? 'not-allowed' : 'pointer',
                          opacity: exceedsNative ? 0.4 : 1,
                          textDecoration: exceedsNative ? 'line-through' : 'none',
                          fontWeight: params.ctxSize === v && !exceedsNative ? 700 : 500
                        }}
                        title={exceedsNative ? `超出该模型原生上下文上限 (${modelCapabilities.maxContextLength.toLocaleString()})` : `设置为 ${v.toLocaleString()} tokens`}
                      >
                        {v / 1000}K
                      </button>
                    );
                  })}
                </div>
                {modelCapabilities.maxContextLength && Number(params.ctxSize) > modelCapabilities.maxContextLength && (
                  <div style={{ fontSize: '10px', color: 'var(--c-amber)', marginTop: '3px' }}>
                    ⚠️ 当前设置超出该模型原生上下文上限 ({modelCapabilities.maxContextLength.toLocaleString()})，运行可能截断或退化
                  </div>
                )}
              </div>

              {/* 3. Flash Attention 闪光注意力 (-fa on) */}
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  cursor: (isParamLocked || !modelCapabilities.flashAttn.supported) ? 'not-allowed' : 'pointer',
                  fontSize: '11.5px',
                  color: modelCapabilities.flashAttn.supported ? 'var(--text-main)' : 'var(--text-dim)',
                  opacity: modelCapabilities.flashAttn.supported ? 1 : 0.5,
                  fontWeight: 600
                }}
                title={modelCapabilities.flashAttn.reason || '启用 Flash Attention 可降低长上下文显存缓冲区占用，且为量化 KV Cache V 的前置条件'}
              >
                <input
                  type="checkbox"
                  checked={modelCapabilities.flashAttn.supported ? Boolean(params.flashAttn) : false}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setParams({
                      ...params,
                      flashAttn: checked,
                      ...(!checked ? { cacheTypeV: 'f16' } : {})
                    });
                  }}
                  disabled={isParamLocked || !modelCapabilities.flashAttn.supported}
                  style={{ width: '15px', height: '15px', accentColor: 'var(--primary)' }}
                />
                <span>启用 Flash Attention 闪光注意力 (-fa on)</span>
                {!modelCapabilities.flashAttn.supported && (
                  <span style={{ fontSize: '9.5px', color: 'var(--text-dim)', fontWeight: 500 }}>(当前架构不支持)</span>
                )}
              </label>
            </div>

            {/* ⚙️ 高级调优与并发参数 */}
            <div style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '9px',
              paddingTop: '4px'
            }}>
              {/* CPU 线程数 & 并发插槽 (并排双列) */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                <div>
                  <label className="input-label" style={{ marginBottom: '3px', fontSize: '11px' }}>CPU 线程 (-t):</label>
                  <input
                    type="number"
                    min="1"
                    max="64"
                    value={params.threads}
                    onChange={(e) => setParams({ ...params, threads: parseInt(e.target.value, 10) || 8 })}
                    disabled={isParamLocked}
                    className="input-text"
                    style={{ fontSize: '11.5px', padding: '4px 6px' }}
                  />
                </div>

                <div>
                  <label className="input-label" style={{ marginBottom: '3px', fontSize: '11px' }}>并发插槽 (-np):</label>
                  <input
                    type="number"
                    min="1"
                    max="8"
                    value={params.parallel}
                    onChange={(e) => setParams({ ...params, parallel: parseInt(e.target.value, 10) || 1 })}
                    disabled={isParamLocked}
                    className="input-text"
                    style={{ fontSize: '11.5px', padding: '4px 6px' }}
                  />
                </div>
              </div>

              {/* Prompt 批处理大小 (-b / --batch-size) */}
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '3px' }}>
                  <label className="input-label" style={{ margin: 0, fontSize: '11px' }}>Prompt 批处理 (-b):</label>
                  <span style={{ fontSize: '9.5px', color: 'var(--text-dim)' }}>长输入吞吐与工作显存</span>
                </div>
                <select
                  value={params.batchSize ?? 2048}
                  onChange={(e) => setParams({ ...params, batchSize: parseInt(e.target.value, 10) })}
                  disabled={isParamLocked}
                  className="input-select"
                  style={{ fontSize: '11px', padding: '4px 6px' }}
                >
                  <option value={512}>512 (省显存 / 轻量)</option>
                  <option value={1024}>1,024 (均衡模式)</option>
                  <option value={2048}>2,048 (标准推荐)</option>
                  <option value={4096}>4,096 (极速 / 长文本加速)</option>
                  <option value={8192}>8,192 (极限吞吐 / 大显存)</option>
                </select>
              </div>

              {/* KV Cache K & V 量化 (并排双列，不支持或未开启 FlashAttn 时置灰) */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                <div
                  style={{ opacity: modelCapabilities.cacheTypeK.supported ? 1 : 0.48 }}
                  title={modelCapabilities.cacheTypeK.reason || '设置 KV Cache K 量化格式以节省显存'}
                >
                  <label className="input-label" style={{ marginBottom: '3px', fontSize: '11px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '4px' }}>
                    <span>KV Cache K:</span>
                    {!modelCapabilities.cacheTypeK.supported && (
                      <span style={{ fontSize: '9.5px', color: 'var(--text-dim)', fontWeight: 500 }}>不适用</span>
                    )}
                  </label>
                  <select
                    value={modelCapabilities.cacheTypeK.supported ? params.cacheTypeK : 'f16'}
                    onChange={(e) => setParams({ ...params, cacheTypeK: e.target.value })}
                    disabled={isParamLocked || !modelCapabilities.cacheTypeK.supported}
                    className="input-select"
                    style={{
                      fontSize: '11px',
                      padding: '4px 5px',
                      cursor: (isParamLocked || !modelCapabilities.cacheTypeK.supported) ? 'not-allowed' : 'pointer'
                    }}
                  >
                    <option value="f16">f16 (标准)</option>
                    <option value="q8_0">q8_0 (8-bit)</option>
                    <option value="q4_0">q4_0 (4-bit省)</option>
                    <option value="q4_1">q4_1 (4-bit平)</option>
                  </select>
                </div>

                <div
                  style={{ opacity: modelCapabilities.cacheTypeV.supported ? 1 : 0.48 }}
                  title={modelCapabilities.cacheTypeV.reason || '设置 KV Cache V 量化格式以节省显存'}
                >
                  <label className="input-label" style={{ marginBottom: '3px', fontSize: '11px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '4px' }}>
                    <span>KV Cache V:</span>
                    {!modelCapabilities.cacheTypeV.supported && (
                      <span style={{ fontSize: '9.5px', color: 'var(--text-dim)', fontWeight: 500 }}>
                        {modelCapabilities.cacheTypeV.requiresFlashAttn ? '需先开 -fa' : '不适用'}
                      </span>
                    )}
                  </label>
                  <select
                    value={modelCapabilities.cacheTypeV.supported ? params.cacheTypeV : 'f16'}
                    onChange={(e) => setParams({ ...params, cacheTypeV: e.target.value })}
                    disabled={isParamLocked || !modelCapabilities.cacheTypeV.supported}
                    className="input-select"
                    style={{
                      fontSize: '11px',
                      padding: '4px 5px',
                      cursor: (isParamLocked || !modelCapabilities.cacheTypeV.supported) ? 'not-allowed' : 'pointer'
                    }}
                  >
                    <option value="f16">f16 (标准)</option>
                    <option value="q8_0">q8_0 (8-bit)</option>
                    <option value="q4_0">q4_0 (4-bit省)</option>
                    <option value="q4_1">q4_1 (4-bit平)</option>
                  </select>
                </div>
              </div>

              {/* MCP 代理 & RAG 向量嵌入 & Rerank 精排 (按模型类型能力自动置灰或锁定) */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    cursor: (isParamLocked || !modelCapabilities.mcpProxy.supported) ? 'not-allowed' : 'pointer',
                    fontSize: '11.5px',
                    color: modelCapabilities.mcpProxy.supported ? 'var(--text-main)' : 'var(--text-dim)',
                    opacity: modelCapabilities.mcpProxy.supported ? 1 : 0.48
                  }}
                  title={modelCapabilities.mcpProxy.reason || '开启 WebUI MCP CORS 代理以支持对话智能体工具调用'}
                >
                  <input
                    type="checkbox"
                    checked={modelCapabilities.mcpProxy.supported ? Boolean(params.mcpProxy) : false}
                    onChange={(e) => setParams({ ...params, mcpProxy: e.target.checked })}
                    disabled={isParamLocked || !modelCapabilities.mcpProxy.supported}
                    style={{ width: '14px', height: '14px', accentColor: 'var(--primary)' }}
                  />
                  <span>WebUI MCP 代理支持 (--webui-mcp-proxy)</span>
                  {!modelCapabilities.mcpProxy.supported && (
                    <span style={{ fontSize: '9.5px', color: 'var(--text-dim)' }}>(不支持)</span>
                  )}
                </label>

                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    cursor: (isParamLocked || !modelCapabilities.embeddings.supported || modelCapabilities.embeddings.forced) ? 'not-allowed' : 'pointer',
                    fontSize: '11.5px',
                    color: modelCapabilities.embeddings.supported ? 'var(--text-main)' : 'var(--text-dim)',
                    opacity: modelCapabilities.embeddings.forced ? 0.78 : modelCapabilities.embeddings.supported ? 1 : 0.48
                  }}
                  title={modelCapabilities.embeddings.reason}
                >
                  <input
                    type="checkbox"
                    checked={modelCapabilities.embeddings.forced ? true : (modelCapabilities.embeddings.supported && Boolean(params.embeddings))}
                    onChange={(e) => setParams({
                      ...params,
                      embeddings: e.target.checked,
                      reranking: e.target.checked ? false : params.reranking
                    })}
                    disabled={isParamLocked || !modelCapabilities.embeddings.supported || modelCapabilities.embeddings.forced}
                    style={{ width: '14px', height: '14px', accentColor: 'var(--primary)' }}
                  />
                  <span>启用 RAG 向量嵌入接口 (--embeddings)</span>
                  {modelCapabilities.embeddings.forced ? (
                    <span style={{ fontSize: '9.5px', color: 'var(--c-purple, var(--primary))', fontWeight: 600 }}>(已自动锁定)</span>
                  ) : !modelCapabilities.embeddings.supported && (
                    <span style={{ fontSize: '9.5px', color: 'var(--text-dim)' }}>(仅向量模型支持)</span>
                  )}
                </label>

                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    cursor: (isParamLocked || !modelCapabilities.reranking.supported || modelCapabilities.reranking.forced) ? 'not-allowed' : 'pointer',
                    fontSize: '11.5px',
                    color: modelCapabilities.reranking.supported ? 'var(--text-main)' : 'var(--text-dim)',
                    opacity: modelCapabilities.reranking.forced ? 0.78 : modelCapabilities.reranking.supported ? 1 : 0.48
                  }}
                  title={modelCapabilities.reranking.reason}
                >
                  <input
                    type="checkbox"
                    checked={modelCapabilities.reranking.forced ? true : (modelCapabilities.reranking.supported && Boolean(params.reranking))}
                    onChange={(e) => setParams({
                      ...params,
                      reranking: e.target.checked,
                      embeddings: e.target.checked ? false : params.embeddings
                    })}
                    disabled={isParamLocked || !modelCapabilities.reranking.supported || modelCapabilities.reranking.forced}
                    style={{ width: '14px', height: '14px', accentColor: 'var(--c-amber)' }}
                  />
                  <span>启用 Rerank 精排重排接口 (--reranking)</span>
                  {modelCapabilities.reranking.forced ? (
                    <span style={{ fontSize: '9.5px', color: 'var(--c-amber)', fontWeight: 600 }}>(已自动锁定)</span>
                  ) : !modelCapabilities.reranking.supported && (
                    <span style={{ fontSize: '9.5px', color: 'var(--text-dim)' }}>(仅重排模型支持)</span>
                  )}
                </label>
              </div>

              {/* 视觉投影模型 (--mmproj) 挂载选择 */}
              <div
                style={{ opacity: modelCapabilities.mmproj?.supported ? 1 : 0.48 }}
                title={modelCapabilities.mmproj?.reason || '为多模态主力模型挂载本地 mmproj 视觉投影文件，开启图像理解能力'}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '3px' }}>
                  <label className="input-label" style={{ margin: 0, fontSize: '11px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <ImageIcon size={11} style={{ color: 'var(--c-llama-sky)' }} />
                    <span>视觉投影模型 (--mmproj):</span>
                  </label>
                  <span style={{ fontSize: '9.5px', color: 'var(--text-dim)' }}>
                    {!modelCapabilities.mmproj?.supported
                      ? '不适用'
                      : localMmprojModels.length > 0
                      ? `本地 ${localMmprojModels.length} 个可用`
                      : '可在收藏库下载'}
                  </span>
                </div>
                <select
                  value={modelCapabilities.mmproj?.supported ? (params.mmproj || '') : ''}
                  onChange={(e) => setParams({ ...params, mmproj: e.target.value })}
                  disabled={isParamLocked || !modelCapabilities.mmproj?.supported}
                  className="input-select"
                  style={{
                    fontSize: '11px',
                    padding: '4px 6px',
                    cursor: (isParamLocked || !modelCapabilities.mmproj?.supported) ? 'not-allowed' : 'pointer'
                  }}
                >
                  <option value="">不使用（纯文本模式）</option>
                  {localMmprojModels.map((mm) => (
                    <option key={mm.filename} value={mm.filename}>
                      {mm.filename} ({mm.sizeFormatted})
                    </option>
                  ))}
                  {params.mmproj && !localMmprojModels.some(mm => mm.filename === params.mmproj) && (
                    <option value={params.mmproj}>
                      {params.mmproj} (本地未找到)
                    </option>
                  )}
                </select>
              </div>

              {/* 附加参数 */}
              <div>
                <label className="input-label" style={{ marginBottom: '3px', fontSize: '11px' }}>附加参数 (Extra Flags):</label>
                <input
                  type="text"
                  value={params.extraArgs}
                  onChange={(e) => setParams({ ...params, extraArgs: e.target.value })}
                  disabled={isParamLocked}
                  placeholder="例如: --api-key sk-123456 或 -ts 16,16"
                  className="input-text"
                  style={{ fontFamily: 'var(--font-mono)', fontSize: '11px', padding: '4px 6px' }}
                />
              </div>
            </div>
          </div>

          {/* 确认启动与显存预估主操作区 */}
          <div style={{
            marginTop: 'auto',
            paddingTop: '8px',
            borderTop: '1px solid var(--border-color)',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px'
          }}>
            {/* 满上下文显存即时预算分析条 */}
            <div style={{
              padding: '6px 8px',
              borderRadius: '6px',
              background: 'var(--bg-subtle)',
              border: '1px solid var(--border-color)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              fontSize: '11px'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '5px', minWidth: 0, overflow: 'hidden' }}>
                <Gauge size={13} style={{ color: 'var(--primary)', flexShrink: 0 }} />
                <span style={{ color: 'var(--text-main)', fontWeight: 600, fontSize: '11px', flexShrink: 0 }}>显存预估:</span>
                <span
                  style={{ color: 'var(--text-dim)', fontSize: '10px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                  title={`模型权重: ~${currentParamsVram.modelWeightVram}GB, KV缓存: ~${currentParamsVram.kvCacheVram}GB, 计算缓冲: ~${currentParamsVram.computeBufferVram}GB, CUDA运行时: ~${currentParamsVram.overheadVram}GB${currentParamsVram.hasMmproj ? `, 视觉投影(--mmproj): ~${currentParamsVram.mmprojVram}GB (权重 ${currentParamsVram.mmprojWeightVram}G + 视觉缓冲 ${currentParamsVram.mmprojComputeVram}G)` : ''}${currentParamsVram.isPureCpu || currentParamsVram.isPartialOffload ? `, CPU内存: ~${currentParamsVram.systemRam}GB` : ''}`}
                >
                  W:{currentParamsVram.modelWeightVram}G · KV:{currentParamsVram.kvCacheVram}G
                  {currentParamsVram.hasMmproj && !currentParamsVram.isPureCpu && ` · VL:${currentParamsVram.mmprojVram}G`}
                  {(currentParamsVram.isPureCpu || currentParamsVram.isPartialOffload) && ` · CPU:${currentParamsVram.systemRam}G`}
                </span>
              </div>
              <strong style={{
                fontSize: '11.5px',
                flexShrink: 0,
                color: currentParamsVram.totalVramNumber > 11 ? 'var(--c-amber)' : 'var(--primary)'
              }}>
                🔥 ~{currentParamsVram.totalVram} GB
              </strong>
            </div>

            {/* 多模型驻留累计显存提示（Router 运行中且已有驻留模型时显示） */}
            {isRouterMode && isRunning && runningModelsTotalVram > 0 && (
              <div style={{
                padding: '5px 8px',
                borderRadius: '6px',
                background: 'rgba(16, 185, 129, 0.06)',
                border: '1px solid rgba(16, 185, 129, 0.25)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                fontSize: '10.5px',
                color: 'var(--text-muted)'
              }}>
                <span>已驻留 {activeRouterModels.length} 个模型 (~{runningModelsTotalVram.toFixed(1)}G)</span>
                {selectedModelStatus === 'unloaded' && (
                  <strong style={{ color: (runningModelsTotalVram + currentParamsVram.totalVramNumber) > 16 ? 'var(--c-amber)' : 'var(--c-emerald)' }}>
                    加开后 ~{(runningModelsTotalVram + currentParamsVram.totalVramNumber).toFixed(1)} GB
                  </strong>
                )}
              </div>
            )}

            <div style={{
              fontSize: '11px',
              color: 'var(--text-muted)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'flex-start',
              gap: '8px'
            }}>
              <span style={{ flexShrink: 0, marginTop: '1px' }}>目标模型:</span>
              <strong style={{
                color: 'var(--text-main)',
                textAlign: 'right',
                wordBreak: 'break-all',
                lineHeight: '1.35',
                flex: 1
              }}>
                {selectedModel || '未选择'}
              </strong>
            </div>

            <div style={{ display: 'flex', gap: '8px' }}>
              {!isRouterMode ? (
                !isRunning ? (
                  <button
                    onClick={handleStart}
                    disabled={isBusy || !selectedModel}
                    className="btn btn-primary"
                    style={{ width: '100%', padding: '9px 14px', fontSize: '13.5px', fontWeight: 700, justifyContent: 'center' }}
                  >
                    <Play size={15} />
                    {isStarting ? '正在启动...' : '按当前参数启动'}
                  </button>
                ) : (
                  <>
                    <button
                      onClick={onRestartServer}
                      disabled={isBusy}
                      className="btn btn-secondary"
                      style={{ flex: 1, justifyContent: 'center', fontSize: '12px', padding: '7px' }}
                    >
                      <RotateCcw size={13} />
                      重启
                    </button>
                    <button
                      onClick={onStopServer}
                      disabled={isBusy}
                      className="btn btn-danger"
                      style={{ flex: 1, justifyContent: 'center', fontSize: '12px', padding: '7px' }}
                    >
                      <Square size={13} />
                      {isStopping ? '停止中...' : '停止服务'}
                    </button>
                  </>
                )
              ) : !isRunning ? (
                <button
                  onClick={handleStart}
                  disabled={isBusy || actionBusy || !selectedModel}
                  className="btn btn-primary"
                  style={{ width: '100%', padding: '9px 14px', fontSize: '13.5px', fontWeight: 700, justifyContent: 'center' }}
                >
                  <Play size={15} />
                  {isStarting ? '正在启动网关...' : '启动网关并加载此模型'}
                </button>
              ) : selectedModelStatus === 'loading' ? (
                <>
                  <button
                    disabled
                    className="btn btn-secondary"
                    style={{ flex: 1, justifyContent: 'center', fontSize: '12.5px', padding: '8px' }}
                  >
                    ⏳ 正在加载此模型...
                  </button>
                  <button
                    onClick={(e) => handleQuickUnloadModel(selectedModel, e)}
                    disabled={actionBusy}
                    className="btn btn-danger"
                    style={{ justifyContent: 'center', fontSize: '12px', padding: '8px 12px' }}
                  >
                    <Square size={12} />
                    取消
                  </button>
                </>
              ) : selectedModelStatus === 'loaded' ? (
                isSelectedModelParamsDirty ? (
                  <>
                    <button
                      onClick={handleStart}
                      disabled={isBusy || actionBusy}
                      className="btn btn-primary"
                      style={{ flex: 1.4, justifyContent: 'center', fontSize: '12.5px', padding: '8px', fontWeight: 700 }}
                      title="应用新修改的参数热刷新网关，并自动恢复当前所有已运行模型"
                    >
                      <RotateCcw size={13} />
                      应用新参数重载
                    </button>
                    <button
                      onClick={(e) => handleQuickUnloadModel(selectedModel, e)}
                      disabled={isBusy || actionBusy}
                      className="btn btn-danger"
                      style={{ flex: 0.9, justifyContent: 'center', fontSize: '12px', padding: '8px' }}
                    >
                      <Square size={12} />
                      卸载
                    </button>
                  </>
                ) : (
                  <button
                    onClick={(e) => handleQuickUnloadModel(selectedModel, e)}
                    disabled={isBusy || actionBusy}
                    className="btn btn-danger"
                    style={{ width: '100%', padding: '9px 14px', fontSize: '13px', fontWeight: 700, justifyContent: 'center' }}
                  >
                    <Square size={13} />
                    卸载此模型 (释放显存)
                  </button>
                )
              ) : (
                <button
                  onClick={handleStart}
                  disabled={isBusy || actionBusy || !selectedModel}
                  className="btn btn-primary"
                  style={{ width: '100%', padding: '9px 14px', fontSize: '13.5px', fontWeight: 700, justifyContent: 'center' }}
                >
                  <Plus size={15} />
                  并行加载此模型
                </button>
              )}
            </div>
          </div>
        </div>

      </div>

      {/* 预设新建/编辑模态弹窗 */}
      <PresetModal
        isOpen={isPresetModalOpen}
        onClose={() => setIsPresetModalOpen(false)}
        onSavePreset={handleSavePreset}
        initialPreset={presetToEdit}
        currentParams={params}
        activeModel={selectedModel}
        availableModels={models}
        addToast={addToast}
      />

      {/* 预设重置与自定义方案多选清理弹窗 */}
      <ResetPresetsModal
        isOpen={isResetPresetsModalOpen}
        onClose={() => setIsResetPresetsModalOpen(false)}
        presets={presetList}
        onConfirmReset={handleConfirmResetPresets}
        addToast={addToast}
      />

      {/* 删除预设确认弹窗 */}
      {presetToDelete && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: 'rgba(0, 0, 0, 0.7)',
          backdropFilter: 'blur(8px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 1100
        }}>
          <div className="glass-panel" style={{ width: '400px', padding: '24px', animation: 'scaleUp 0.18s ease-out' }}>
            <h3 style={{ fontSize: '16px', fontWeight: 800, color: 'var(--c-rose)', marginBottom: '10px' }}>
              确认删除预设方案？
            </h3>
            <p style={{ fontSize: '13px', color: 'var(--text-muted)', lineHeight: '1.5', marginBottom: '18px' }}>
              即将从 SQLite 库中永久删除自定义方案：<br />
              <strong style={{ color: 'var(--text-main)' }}>{presetToDelete.name}</strong>
              {presetToDelete.modelFilename && (
                <span style={{ display: 'block', fontSize: '11.5px', color: 'var(--text-dim)', marginTop: '4px' }}>
                  专属模型: {presetToDelete.modelFilename}
                </span>
              )}
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button onClick={() => setPresetToDelete(null)} className="btn btn-secondary">
                取消
              </button>
              <button onClick={handleConfirmDeletePreset} className="btn btn-danger">
                确认删除
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
