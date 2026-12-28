import React, { useMemo } from 'react';
import {
  DownloadCloud, Trash2, Play, Pause, CheckCircle2, AlertCircle, Clock, X,
  RotateCcw, HardDrive, FolderOpen, Activity
} from 'lucide-react';
import { formatDuration } from '../../utils/formatters.js';

export default function JobsPanel({
  downloadJobs, jobsFilter, downloadingCount, pausedCount, onPauseAll, onResumeAll,
  onClearCompleted, setJobsFilter, onPauseDownload, onCancelDownload,
  resumeWithCurrentSettings, onDeleteJob, onStartModel, onOpenFolder, config
}) {
  const completedCount = downloadJobs.filter(j => j.status === 'completed').length;
  const failedCount = downloadJobs.filter(j => j.status === 'failed' || j.status === 'cancelled').length;

  // 实时全局总下行速率聚合计算
  const totalSpeedFormatted = useMemo(() => {
    let totalBytesPerSec = 0;
    for (const job of downloadJobs) {
      if (job.status === 'downloading' && job.speed) {
        const match = job.speed.match(/([\d.]+)\s*(B|KB|MB|GB)\/s/i);
        if (match) {
          const val = parseFloat(match[1]);
          const unit = match[2].toUpperCase();
          if (unit === 'B') totalBytesPerSec += val;
          else if (unit === 'KB') totalBytesPerSec += val * 1024;
          else if (unit === 'MB') totalBytesPerSec += val * 1024 * 1024;
          else if (unit === 'GB') totalBytesPerSec += val * 1024 * 1024 * 1024;
        }
      }
    }
    if (totalBytesPerSec <= 0) return '0.00 B/s';
    if (totalBytesPerSec < 1024) return `${totalBytesPerSec.toFixed(1)} B/s`;
    if (totalBytesPerSec < 1024 * 1024) return `${(totalBytesPerSec / 1024).toFixed(1)} KB/s`;
    return `${(totalBytesPerSec / (1024 * 1024)).toFixed(2)} MB/s`;
  }, [downloadJobs]);

  // 根据当前筛选标签过滤任务
  const filteredDownloadJobs = downloadJobs.filter((job) => {
    if (jobsFilter === 'DOWNLOADING') return job.status === 'downloading';
    if (jobsFilter === 'PAUSED') return job.status === 'paused';
    if (jobsFilter === 'COMPLETED') return job.status === 'completed';
    if (jobsFilter === 'FAILED') return job.status === 'failed' || job.status === 'cancelled';
    return true;
  });

  return (
    <div style={{ flex: 1, overflowY: 'auto', padding: '18px 22px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
      {/* 迅雷风格顶部 HUD 统计与全局控制工具栏 */}
      <div style={{
        padding: '12px 16px',
        borderRadius: '8px',
        background: 'var(--bg-subtle)',
        border: '1px solid var(--border-color)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: '12px'
      }}>
        {/* 左侧：全局下载速度大字 HUD 与任务计数 */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
          <div style={{
            width: '38px',
            height: '38px',
            borderRadius: '8px',
            background: downloadingCount > 0 ? 'rgba(9, 105, 218, 0.15)' : 'var(--bg-card)',
            border: downloadingCount > 0 ? '1px solid var(--primary)' : '1px solid var(--border-color)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: downloadingCount > 0 ? 'var(--primary)' : 'var(--text-dim)'
          }}>
            <DownloadCloud size={20} style={{ animation: downloadingCount > 0 ? 'pulse 1.5s infinite' : 'none' }} />
          </div>

          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span style={{ fontSize: '12px', color: 'var(--text-dim)' }}>全局下行速率:</span>
              <strong style={{
                fontSize: '16px',
                fontWeight: 800,
                fontFamily: 'var(--font-mono)',
                color: downloadingCount > 0 ? 'var(--primary)' : 'var(--text-muted)'
              }}>
                ⚡ {totalSpeedFormatted}
              </strong>
            </div>
            <div style={{ fontSize: '11px', color: 'var(--text-dim)', marginTop: '2px' }}>
              下载中: <span style={{ color: 'var(--primary)', fontWeight: 600 }}>{downloadingCount}</span> ·
              已暂停: <span style={{ color: 'var(--c-amber)', fontWeight: 600 }}>{pausedCount}</span> ·
              已完成: <span style={{ color: 'var(--c-emerald)', fontWeight: 600 }}>{completedCount}</span> ·
              异常/已取消: <span style={{ color: 'var(--c-rose)', fontWeight: 600 }}>{failedCount}</span>
            </div>
          </div>
        </div>

        {/* 右侧：全局批量控制按钮 */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          {downloadingCount > 0 && (
            <button
              type="button"
              onClick={onPauseAll}
              className="btn btn-secondary"
              style={{ fontSize: '11.5px', padding: '4px 10px', display: 'flex', alignItems: 'center', gap: '5px' }}
              title="暂停当前全部正在下载的任务"
            >
              <Pause size={12} />
              全部暂停
            </button>
          )}

          {(pausedCount > 0 || failedCount > 0) && (
            <button
              type="button"
              onClick={onResumeAll}
              className="btn btn-primary"
              style={{ fontSize: '11.5px', padding: '4px 10px', display: 'flex', alignItems: 'center', gap: '5px' }}
              title="恢复继续所有暂停或中断的任务"
            >
              <Play size={12} />
              全部继续
            </button>
          )}

          {(completedCount > 0 || failedCount > 0) && (
            <button
              type="button"
              onClick={onClearCompleted}
              className="btn btn-ghost"
              style={{ fontSize: '11.5px', padding: '4px 10px', display: 'flex', alignItems: 'center', gap: '5px', color: 'var(--text-muted)' }}
              title="从队列中清空已完成与已取消的历史记录"
            >
              <Trash2 size={12} />
              清空完成/失效
            </button>
          )}
        </div>
      </div>

      {/* 分类筛选胶囊 */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', overflowX: 'auto', paddingBottom: '2px' }}>
        <button
          type="button"
          onClick={() => setJobsFilter('ALL')}
          className={`btn ${jobsFilter === 'ALL' ? 'btn-primary' : 'btn-secondary'}`}
          style={{ fontSize: '11px', padding: '3px 9px', height: '26px' }}
        >
          全部 ({downloadJobs.length})
        </button>
        <button
          type="button"
          onClick={() => setJobsFilter('DOWNLOADING')}
          className={`btn ${jobsFilter === 'DOWNLOADING' ? 'btn-primary' : 'btn-secondary'}`}
          style={{ fontSize: '11px', padding: '3px 9px', height: '26px' }}
        >
          下载中 ({downloadingCount})
        </button>
        <button
          type="button"
          onClick={() => setJobsFilter('PAUSED')}
          className={`btn ${jobsFilter === 'PAUSED' ? 'btn-primary' : 'btn-secondary'}`}
          style={{ fontSize: '11px', padding: '3px 9px', height: '26px' }}
        >
          已暂停 ({pausedCount})
        </button>
        <button
          type="button"
          onClick={() => setJobsFilter('COMPLETED')}
          className={`btn ${jobsFilter === 'COMPLETED' ? 'btn-primary' : 'btn-secondary'}`}
          style={{ fontSize: '11px', padding: '3px 9px', height: '26px' }}
        >
          已完成 ({completedCount})
        </button>
        <button
          type="button"
          onClick={() => setJobsFilter('FAILED')}
          className={`btn ${jobsFilter === 'FAILED' ? 'btn-primary' : 'btn-secondary'}`}
          style={{ fontSize: '11px', padding: '3px 9px', height: '26px' }}
        >
          异常/已取消 ({failedCount})
        </button>
      </div>

      {/* 任务列表 */}
      {filteredDownloadJobs.length === 0 ? (
        <div style={{
          padding: '48px 24px',
          borderRadius: '8px',
          background: 'var(--bg-subtle)',
          border: '1px dashed var(--border-color)',
          textAlign: 'center',
          color: 'var(--text-muted)'
        }}>
          <DownloadCloud size={32} style={{ opacity: 0.25, margin: '0 auto 10px' }} />
          <div style={{ fontSize: '13px', fontWeight: 600 }}>暂无匹配的下载任务</div>
          <div style={{ fontSize: '12px', color: 'var(--text-dim)', marginTop: '4px' }}>
            可在「快捷解析与下载」中粘贴链接或在「模型收藏库」中点击一键下载发起
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {filteredDownloadJobs.map((job) => {
            const isDownloading = job.status === 'downloading';
            const isPaused = job.status === 'paused';
            const isCompleted = job.status === 'completed';
            const isFailed = job.status === 'failed';
            const isCancelled = job.status === 'cancelled';

            return (
              <div
                key={job.id}
                className="glass-panel"
                style={{
                  padding: '12px 15px',
                  borderRadius: '8px',
                  background: 'var(--bg-card)',
                  borderColor: isDownloading
                    ? 'rgba(9, 105, 218, 0.45)'
                    : isPaused
                    ? 'rgba(245, 158, 11, 0.35)'
                    : isCompleted
                    ? 'rgba(31, 136, 61, 0.35)'
                    : 'var(--border-color)',
                  boxShadow: isDownloading ? '0 4px 14px -4px rgba(9, 105, 218, 0.18)' : 'none',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '9px',
                  transition: 'all 0.2s ease'
                }}
              >
                {/* 1. 任务头部：名称、状态标签、来源信息与操作按钮 */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                    <HardDrive size={15} style={{ color: isDownloading ? 'var(--primary)' : isCompleted ? 'var(--c-emerald)' : 'var(--text-dim)', flexShrink: 0 }} />
                    <span style={{ fontWeight: 700, fontSize: '13px', color: 'var(--text-main)', wordBreak: 'break-all' }}>
                      {job.filename}
                    </span>

                    {/* 状态徽章 */}
                    {isDownloading && (
                      <span className="badge badge-primary" style={{ fontSize: '10px', display: 'flex', alignItems: 'center', gap: '3px' }}>
                        <Activity size={10} style={{ animation: 'pulse 1s infinite' }} />
                        下载中
                      </span>
                    )}
                    {isPaused && (
                      <span className="badge badge-amber" style={{ fontSize: '10px', display: 'flex', alignItems: 'center', gap: '3px' }}>
                        <Pause size={10} />
                        已暂停
                      </span>
                    )}
                    {isCompleted && (
                      <span className="badge badge-emerald" style={{ fontSize: '10px', display: 'flex', alignItems: 'center', gap: '3px' }}>
                        <CheckCircle2 size={10} />
                        下载完成
                      </span>
                    )}
                    {isFailed && (
                      <span className="badge badge-rose" style={{ fontSize: '10px', display: 'flex', alignItems: 'center', gap: '3px' }}>
                        <AlertCircle size={10} />
                        下载中断
                      </span>
                    )}
                    {isCancelled && (
                      <span className="badge badge-neutral" style={{ fontSize: '10px' }}>
                        已取消
                      </span>
                    )}
                  </div>

                  {/* 右侧动作控制按钮 (迅雷风格独立按键) */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    {isDownloading && (
                      <>
                        <button
                          type="button"
                          onClick={() => onPauseDownload?.(job.id)}
                          className="btn btn-secondary"
                          style={{ fontSize: '11px', padding: '3px 8px', display: 'flex', alignItems: 'center', gap: '4px' }}
                          title="安全暂停当前下载并保存进度"
                        >
                          <Pause size={12} />
                          暂停
                        </button>
                        <button
                          type="button"
                          onClick={() => onCancelDownload?.(job.id)}
                          className="btn btn-ghost"
                          style={{ fontSize: '11px', padding: '3px 6px', color: 'var(--c-rose)' }}
                          title="取消下载"
                        >
                          <X size={13} />
                        </button>
                      </>
                    )}

                    {isPaused && (
                      <>
                        <button
                          type="button"
                          onClick={() => resumeWithCurrentSettings(job.id)}
                          className="btn btn-primary"
                          style={{ fontSize: '11px', padding: '3px 10px', display: 'flex', alignItems: 'center', gap: '4px', fontWeight: 600 }}
                          title="利用断点续传继续下载"
                        >
                          <Play size={12} />
                          继续下载
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteJob?.(job.id, true)}
                          className="btn btn-ghost"
                          style={{ fontSize: '11px', padding: '3px 6px', color: 'var(--text-dim)' }}
                          title="删除任务并清理未完成的临时文件"
                        >
                          <Trash2 size={12} />
                        </button>
                      </>
                    )}

                    {(isFailed || isCancelled) && (
                      <>
                        <button
                          type="button"
                          onClick={() => resumeWithCurrentSettings(job.id)}
                          className="btn btn-secondary"
                          style={{ fontSize: '11px', padding: '3px 8px', display: 'flex', alignItems: 'center', gap: '4px' }}
                          title="重试并恢复下载"
                        >
                          <RotateCcw size={12} />
                          重新下载
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteJob?.(job.id, true)}
                          className="btn btn-ghost"
                          style={{ fontSize: '11px', padding: '3px 6px', color: 'var(--text-dim)' }}
                          title="删除任务记录"
                        >
                          <Trash2 size={12} />
                        </button>
                      </>
                    )}

                    {isCompleted && (
                      <>
                        <button
                          type="button"
                          onClick={() => onStartModel?.(job.filename)}
                          className="btn btn-success"
                          style={{ fontSize: '11px', padding: '3px 10px', display: 'flex', alignItems: 'center', gap: '4px', fontWeight: 700 }}
                          title="载入模型并立即启动 Llama 服务"
                        >
                          <Play size={12} />
                          立即启动服务
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenFolder?.(job.filePath || config?.modelsPath)}
                          className="btn btn-secondary"
                          style={{ fontSize: '11px', padding: '3px 7px' }}
                          title="在文件资源管理器中打开"
                        >
                          <FolderOpen size={12} />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteJob?.(job.id, false)}
                          className="btn btn-ghost"
                          style={{ fontSize: '11px', padding: '3px 5px', color: 'var(--text-dim)' }}
                          title="从任务列表中清除记录 (保留已下载模型文件)"
                        >
                          <Trash2 size={12} />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* 2. 迅雷风格流光进度条 */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <div style={{
                    flex: 1,
                    height: '7px',
                    borderRadius: '4px',
                    background: 'var(--bg-subtle)',
                    border: '1px solid var(--border-color)',
                    overflow: 'hidden',
                    position: 'relative'
                  }}>
                    <div style={{
                      width: `${job.percent || (isCompleted ? 100 : 0)}%`,
                      height: '100%',
                      borderRadius: '3px',
                      background: isCompleted
                        ? 'var(--c-emerald)'
                        : isFailed
                        ? 'var(--c-rose)'
                        : isPaused
                        ? 'var(--c-amber)'
                        : 'linear-gradient(90deg, var(--primary), #38bdf8)',
                      transition: 'width 0.25s ease'
                    }} />
                  </div>
                  <span style={{
                    fontSize: '12px',
                    fontFamily: 'var(--font-mono)',
                    fontWeight: 700,
                    minWidth: '46px',
                    textAlign: 'right',
                    color: isCompleted ? 'var(--c-emerald)' : isDownloading ? 'var(--primary)' : 'var(--text-muted)'
                  }}>
                    {job.percent ? `${job.percent}%` : isCompleted ? '100%' : '0%'}
                  </span>
                </div>

                {/* 3. 迅雷风格实时速度与指标详情栏 */}
                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '6px',
                  fontSize: '11px',
                  color: 'var(--text-dim)'
                }}>
                  {/* 左侧指标 */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                    <span>
                      📦 已下载: <strong style={{ color: 'var(--text-main)', fontFamily: 'var(--font-mono)' }}>{job.downloadedFormatted}</strong> / {job.totalFormatted}
                    </span>

                    {isDownloading && (
                      <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                        ⚡ 实时速度: <strong style={{ color: 'var(--primary)', fontFamily: 'var(--font-mono)', fontSize: '12px' }}>{job.speed || '0 B/s'}</strong>
                      </span>
                    )}

                    {isPaused && (
                      <span style={{ color: 'var(--c-amber)' }}>
                        {job.restored ? '服务已重启，点击「继续下载」从原下载源恢复' : '已暂停，可继续下载'}
                      </span>
                    )}

                    {isCompleted && (
                      <span style={{ color: 'var(--c-emerald)' }}>
                        ✅ 100% 完整校验完毕
                      </span>
                    )}

                    {job.error && (
                      <span style={{ color: 'var(--c-rose)' }} title={job.error}>
                        ❌ 错误: {job.error}
                      </span>
                    )}
                  </div>

                  {/* 右侧指标 */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    {isDownloading && job.etaSeconds > 0 && (
                      <span style={{ color: '#8b5cf6', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '3px' }}>
                        <Clock size={11} />
                        预计剩余: {formatDuration(job.etaSeconds)}
                      </span>
                    )}
                    <span style={{ color: 'var(--text-dim)' }}>
                      来源: {job.repoId}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
