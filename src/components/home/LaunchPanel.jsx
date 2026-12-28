import React from 'react';
import { RotateCcw, Sliders, Bookmark, Save } from 'lucide-react';
import AdvancedOptions from './AdvancedOptions.jsx';
import LaunchActions from './LaunchActions.jsx';

export default function LaunchPanel({
  selectedModel, currentModelObj, onUpdateModelMeta, handleResetModelExclusiveParams,
  handleSaveModelExclusiveParams, handleSaveCurrentParamsAsPreset, params, setParams,
  isParamLocked, modelCapabilities, localMmprojModels, currentParamsVram,
  selectedModelStatus, isSelectedModelParamsDirty, runtime, serverActions
}) {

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
        <AdvancedOptions
          params={params}
          setParams={setParams}
          isParamLocked={isParamLocked}
          modelCapabilities={modelCapabilities}
          localMmprojModels={localMmprojModels}
        />

      </div>

      {/* 确认启动与显存预估主操作区 */}
      <LaunchActions
        currentParamsVram={currentParamsVram}
        selectedModelStatus={selectedModelStatus}
        selectedModel={selectedModel}
        isSelectedModelParamsDirty={isSelectedModelParamsDirty}
        runtime={runtime}
        serverActions={serverActions}
      />

    </div>
  );
}
