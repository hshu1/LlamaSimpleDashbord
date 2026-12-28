import React from 'react';
import { DownloadCloud, Bookmark, Zap, HardDrive, Activity } from 'lucide-react';

export default function DownloadSidebar({
  setActiveTab, activeTab, bookmarks, models, downloadingCount, pausedCount,
  downloadJobs, visibleModelsCount, hiddenModelsCount, selectedMirror
}) {
  return (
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
        <button
          type="button"
          onClick={() => setActiveTab('import')}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            padding: '10px 12px',
            borderRadius: '6px',
            border: 'none',
            cursor: 'pointer',
            fontSize: '13px',
            fontWeight: activeTab === 'import' ? 600 : 500,
            background: activeTab === 'import' ? 'var(--primary)' : 'transparent',
            color: activeTab === 'import' ? '#FFFFFF' : 'var(--text-muted)',
            textAlign: 'left',
            transition: 'all 0.15s ease'
          }}
        >
          <Zap size={16} />
          <span>快捷解析与下载</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('bookmarks')}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            padding: '10px 12px',
            borderRadius: '6px',
            border: 'none',
            cursor: 'pointer',
            fontSize: '13px',
            fontWeight: activeTab === 'bookmarks' ? 600 : 500,
            background: activeTab === 'bookmarks' ? 'var(--primary)' : 'transparent',
            color: activeTab === 'bookmarks' ? '#FFFFFF' : 'var(--text-muted)',
            textAlign: 'left',
            transition: 'all 0.15s ease'
          }}
        >
          <Bookmark size={16} />
          <span style={{ flex: 1 }}>模型收藏库</span>
          <span
            className="badge badge-neutral"
            style={{
              fontSize: '10px',
              color: activeTab === 'bookmarks' ? '#FFFFFF' : 'var(--text-dim)',
              borderColor: activeTab === 'bookmarks' ? 'rgba(255,255,255,0.4)' : 'var(--border-color)'
            }}
          >
            {bookmarks.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('local')}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            padding: '10px 12px',
            borderRadius: '6px',
            border: 'none',
            cursor: 'pointer',
            fontSize: '13px',
            fontWeight: activeTab === 'local' ? 600 : 500,
            background: activeTab === 'local' ? 'var(--primary)' : 'transparent',
            color: activeTab === 'local' ? '#FFFFFF' : 'var(--text-muted)',
            textAlign: 'left',
            transition: 'all 0.15s ease'
          }}
        >
          <HardDrive size={16} />
          <span style={{ flex: 1 }}>本地已有模型</span>
          <span
            className="badge badge-neutral"
            style={{
              fontSize: '10px',
              color: activeTab === 'local' ? '#FFFFFF' : 'var(--text-dim)',
              borderColor: activeTab === 'local' ? 'rgba(255,255,255,0.4)' : 'var(--border-color)'
            }}
          >
            {models.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('jobs')}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            padding: '10px 12px',
            borderRadius: '6px',
            border: 'none',
            cursor: 'pointer',
            fontSize: '13px',
            fontWeight: activeTab === 'jobs' ? 600 : 500,
            background: activeTab === 'jobs' ? 'var(--primary)' : 'transparent',
            color: activeTab === 'jobs' ? '#FFFFFF' : 'var(--text-muted)',
            textAlign: 'left',
            transition: 'all 0.15s ease'
          }}
        >
          <DownloadCloud size={16} />
          <span style={{ flex: 1 }}>实时下载任务</span>
          {downloadingCount > 0 ? (
            <span className="badge badge-amber" style={{ fontSize: '10px', display: 'flex', alignItems: 'center', gap: '3px' }}>
              <Activity size={10} style={{ animation: 'pulse 1s infinite' }} />
              {downloadingCount}
            </span>
          ) : pausedCount > 0 ? (
            <span className="badge badge-neutral" style={{ fontSize: '10px' }}>
              暂停:{pausedCount}
            </span>
          ) : downloadJobs.length > 0 ? (
            <span
              className="badge badge-neutral"
              style={{
                fontSize: '10px',
                color: activeTab === 'jobs' ? '#FFFFFF' : 'var(--text-dim)',
                borderColor: activeTab === 'jobs' ? 'rgba(255,255,255,0.4)' : 'var(--border-color)'
              }}
            >
              {downloadJobs.length}
            </span>
          ) : null}
        </button>
      </div>

      {/* 侧边栏底部状态指示 */}
      <div style={{
        padding: '10px 12px',
        background: 'var(--bg-card)',
        borderRadius: '6px',
        border: '1px solid var(--border-color)',
        display: 'flex',
        flexDirection: 'column',
        gap: '4px'
      }}>
        <div style={{ fontSize: '11px', color: 'var(--text-dim)', fontWeight: 600 }}>模型管理概览</div>
        <div style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
          正常显示: <strong style={{ color: 'var(--c-emerald)' }}>{visibleModelsCount}</strong> · 隐藏: <strong style={{ color: 'var(--text-dim)' }}>{hiddenModelsCount}</strong>
        </div>
        <div style={{ fontSize: '11px', color: 'var(--text-muted)', wordBreak: 'break-all', lineHeight: '1.35', marginTop: '2px' }}>
          下载源: <strong style={{ color: 'var(--c-llama-sky)', fontFamily: 'var(--font-mono)' }}>
            {selectedMirror || 'https://hf-mirror.com'}
          </strong>
        </div>
      </div>
    </div>
  );
}
