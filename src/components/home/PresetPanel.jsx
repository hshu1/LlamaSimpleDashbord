import React, { useState, useMemo } from 'react';
import { normalizeModelParams } from '../../utils/launchArgs.js';
import { RotateCcw, Copy, CheckCircle2, Sparkles, Plus, Trash2, Edit3 } from 'lucide-react';
import { estimateFullContextVram } from '../../utils/vramCalculator.js';

export default function PresetPanel({
  config, presetList, selectedModel, modelCapabilities, params, currentModelObj,
  resolveMmprojSizeBytes, setPresetToEdit, setIsPresetModalOpen, setParams,
  setIsResetPresetsModalOpen, selectedPresetId, models, isParamLocked,
  handleApplyPreset, setPresetToDelete
}) {
  // 筛选状态：方案分类 (全部/专属/通用/自定义/系统) / CTX 上下文 / 显存占用
  const [scopeFilter, setScopeFilter] = useState('all'); // 'all' | 'model' | 'global' | 'custom' | 'system'
  const [ctxFilter, setCtxFilter] = useState('all');
  const [vramFilter, setVramFilter] = useState('all');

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

  return (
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
  );
}
