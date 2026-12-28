import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { getModelCapabilities, normalizeModelParams, resolveModelParams } from '../utils/launchArgs.js';
import PresetModal from './PresetModal.jsx';
import ResetPresetsModal from './ResetPresetsModal.jsx';
import { api } from '../api/client.js';
import { estimateFullContextVram } from '../utils/vramCalculator.js';
import { DEFAULT_PRESETS } from './home/defaultPresets.js';
import ServicePanel from './home/ServicePanel.jsx';
import ModelPanel from './home/ModelPanel.jsx';
import PresetPanel from './home/PresetPanel.jsx';
import LaunchPanel from './home/LaunchPanel.jsx';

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

  // 选中的模型
  const [modelSelection, setSelectedModel] = useState(config?.activeModel || '');
  const initialModel = !modelSelection && models.find(m => m.filename === config?.activeModel);
  const selectedModel = models.some(m => m.filename === modelSelection) ? modelSelection
    : (initialModel || models[0])?.filename || '';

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

  // 兼容旧后端进程未重启时的前端兜底识别
  const isMmprojFile = useCallback((m) => Boolean(
    m?.isMmprojModel || m?.ggufMeta?.architecture === 'clip' || /mmproj/i.test(m?.filename || '')
  ), []);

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

  // 另存当前参数为方案
  const handleSaveCurrentParamsAsPreset = () => {
    setPresetToEdit(null);
    setIsPresetModalOpen(true);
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

  const runtime = {
    isRunning, isStarting, isStopping, isBusy, isRouterMode, actionBusy, loadedCount,
    modelsMax, activeRouterModels, runningModelsTotalVram
  };
  const serverActions = {
    handleStart, handleStartRouterStandby, handlePauseAllModels, handleQuickLoadModel,
    handleQuickUnloadModel, handleBatchLoadChecked, handleBatchUnloadChecked,
    onRestartServer, onStopServer
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* 顶部服务状态卡片 */}
      <ServicePanel
        config={config}
        serverStatus={serverStatus}
        logs={logs}
        addToast={addToast}
        onClearLogs={onClearLogs}
        models={models}
        checkedModels={checkedModels}
        selectedModel={selectedModel}
        runtime={runtime}
        serverActions={serverActions}
      />

      {/* 核心三列看板布局 (流水线式：1.已选模型 -> 2.一键方案 -> 3.参数启动) */}
      <div className="three-column-grid">

        {/* 第 1 列：已有的模型 */}
        <ModelPanel
          models={models}
          isMmprojFile={isMmprojFile}
          checkedModels={checkedModels}
          setCheckedModels={setCheckedModels}
          onDownloadClick={onDownloadClick}
          selectedModel={selectedModel}
          getModelRuntimeStatus={getModelRuntimeStatus}
          setSelectedModel={setSelectedModel}
          getParamsForModel={getParamsForModel}
          checkedModelsTotalVram={checkedModelsTotalVram}
          runtime={runtime}
          serverActions={serverActions}
        />

        {/* 第 2 列：一键预设方案 (两列展示预设卡片) */}
        <PresetPanel
          config={config}
          presetList={presetList}
          selectedModel={selectedModel}
          modelCapabilities={modelCapabilities}
          params={params}
          currentModelObj={currentModelObj}
          resolveMmprojSizeBytes={resolveMmprojSizeBytes}
          setPresetToEdit={setPresetToEdit}
          setIsPresetModalOpen={setIsPresetModalOpen}
          setParams={setParams}
          setIsResetPresetsModalOpen={setIsResetPresetsModalOpen}
          selectedPresetId={selectedPresetId}
          models={models}
          isParamLocked={isParamLocked}
          handleApplyPreset={handleApplyPreset}
          setPresetToDelete={setPresetToDelete}
        />

        {/* 第 3 列：具体启动参数与启动执行 (重要参数置顶) */}
        <LaunchPanel
          selectedModel={selectedModel}
          currentModelObj={currentModelObj}
          onUpdateModelMeta={onUpdateModelMeta}
          handleResetModelExclusiveParams={handleResetModelExclusiveParams}
          handleSaveModelExclusiveParams={handleSaveModelExclusiveParams}
          handleSaveCurrentParamsAsPreset={handleSaveCurrentParamsAsPreset}
          params={params}
          setParams={setParams}
          isParamLocked={isParamLocked}
          modelCapabilities={modelCapabilities}
          localMmprojModels={localMmprojModels}
          currentParamsVram={currentParamsVram}
          selectedModelStatus={selectedModelStatus}
          isSelectedModelParamsDirty={isSelectedModelParamsDirty}
          runtime={runtime}
          serverActions={serverActions}
        />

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
