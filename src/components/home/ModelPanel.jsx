import React, { useState, useMemo } from 'react';
import {
  Play, Square, CheckCircle2, HardDrive, Search, Plus, Eye, EyeOff, AlertTriangle,
  Image as ImageIcon
} from 'lucide-react';

export default function ModelPanel({
  models, isMmprojFile, checkedModels, setCheckedModels, onDownloadClick,
  selectedModel, getModelRuntimeStatus, setSelectedModel, getParamsForModel,
  checkedModelsTotalVram, runtime, serverActions
}) {
  const {
    isBusy, isRouterMode, actionBusy, modelsMax
  } = runtime;
  const {
    handleQuickLoadModel, handleQuickUnloadModel, handleBatchLoadChecked,
    handleBatchUnloadChecked
  } = serverActions;

  const [modelSearch, setModelSearch] = useState('');

  // 是否显示已隐藏模型
  const [showHiddenModels, setShowHiddenModels] = useState(false);

  // 隐藏模型数量（排除视觉投影附件）
  const hiddenModelsCount = useMemo(() => {
    return models.filter(m => m.isHidden && !isMmprojFile(m)).length;
  }, [models, isMmprojFile]);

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

  // 切换模型多选勾选框
  const toggleCheckModel = (filename, e) => {
    e?.stopPropagation();
    setCheckedModels(prev =>
      prev.includes(filename) ? prev.filter(f => f !== filename) : [...prev, filename]
    );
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
  );
}
