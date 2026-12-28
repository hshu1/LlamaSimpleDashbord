import React from 'react';
import { Play, Square, RotateCcw, Gauge, Plus } from 'lucide-react';

export default function LaunchActions({
  currentParamsVram, selectedModelStatus, selectedModel, isSelectedModelParamsDirty,
  runtime, serverActions
}) {
  const {
    isRunning, isStarting, isStopping, isBusy, isRouterMode, actionBusy,
    activeRouterModels, runningModelsTotalVram
  } = runtime;
  const {
    handleStart, handleQuickUnloadModel, onRestartServer, onStopServer
  } = serverActions;

  return (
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
  );
}
