import React, { useState, useEffect, useMemo } from 'react';
import { endpointActions } from './endpointActions.js';
import {
  Play, Square, RotateCcw, ExternalLink, Copy, Clock, Activity, Terminal,
  MessageSquare, Trash2, Globe, Pause
} from 'lucide-react';
import LogViewer from '../LogViewer.jsx';
import ChatPlayground from '../ChatPlayground.jsx';
import { formatDuration } from '../../utils/formatters.js';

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

export default function ServicePanel({
  config, serverStatus, logs, addToast, onClearLogs, models, checkedModels,
  selectedModel, runtime, serverActions
}) {
  const {
    isRunning, isStarting, isStopping, isBusy, isRouterMode, actionBusy, loadedCount,
    modelsMax, activeRouterModels, runningModelsTotalVram
  } = runtime;
  const {
    handleStart, handleStartRouterStandby, handlePauseAllModels,
    handleBatchLoadChecked, onRestartServer, onStopServer
  } = serverActions;

  const { copyEndpoint, handleClearCache, handleClearData } = endpointActions({
    config, serverStatus, isRunning, onClearLogs, addToast
  });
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

  return (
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
  );
}
