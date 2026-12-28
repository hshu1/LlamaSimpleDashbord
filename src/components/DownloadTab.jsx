import React, { useState, useEffect } from 'react';
import RenameModelDialog from './RenameModelDialog.jsx';
import { runningAlias } from '../utils/modelNames.js';
import { DownloadCloud, X } from 'lucide-react';
import { parseHfCommand } from '../utils/hfParser.js';
import { inferBookmarkCategoryClient } from './downloads/catalog.js';
import useDownloadSettings from './downloads/useDownloadSettings.js';
import DownloadSidebar from './downloads/DownloadSidebar.jsx';
import ImportPanel from './downloads/ImportPanel.jsx';
import BookmarkPanel from './downloads/BookmarkPanel.jsx';
import LocalModelsPanel from './downloads/LocalModelsPanel.jsx';
import JobsPanel from './downloads/JobsPanel.jsx';
import EditBookmarkDialog from './downloads/EditBookmarkDialog.jsx';
import DeleteModelDialog from './downloads/DeleteModelDialog.jsx';

export default function DownloadModal({
  isOpen,
  onClose,
  config,
  models = [],
  bookmarks = [],
  downloadJobs = [],
  onStartDownload,
  onPauseDownload,
  onResumeDownload,
  onCancelDownload,
  onDeleteJob,
  onPauseAll,
  onResumeAll,
  onClearCompleted,
  onSaveBookmark,
  onDeleteBookmark,
  onResetBookmarks,
  onStartModel,
  onDeleteModel,
  onRefreshModels,
  onUpdateModelMeta,
  serverStatus,
  onOpenFolder,
  onSaveConfig,
  addToast
}) {
  const [activeTab, setActiveTab] = useState('import'); // 'import' | 'bookmarks' | 'local' | 'jobs'

  // 下载任务队列筛选状态 ('ALL' | 'DOWNLOADING' | 'PAUSED' | 'COMPLETED' | 'FAILED')
  const [jobsFilter, setJobsFilter] = useState('ALL');

  // 本地模型管理状态
  const [localSearch, setLocalSearch] = useState('');
  const [localFilter, setLocalFilter] = useState('ALL'); // 'ALL' | 'VISIBLE' | 'HIDDEN' | 'BROKEN'
  const [localCategoryFilter, setLocalCategoryFilter] = useState('ALL'); // ALL, chat, embedding, rerank, mmproj
  const [editingModel, setEditingModel] = useState(null);
  const [modelToDelete, setModelToDelete] = useState(null);

  // 快捷解析与下载状态
  const [inputStr, setInputStr] = useState('');
  const [customName, setCustomName] = useState('');
  const [customDesc, setCustomDesc] = useState('');
  const [customCategory, setCustomCategory] = useState('chat');
  const [customSupportsVision, setCustomSupportsVision] = useState(false);

  // 收藏夹筛选与编辑状态
  const [bookmarkFilter, setBookmarkFilter] = useState('ALL'); // ALL, DOWNLOADED, PENDING
  const [bookmarkCategoryFilter, setBookmarkCategoryFilter] = useState('ALL'); // ALL, chat, embedding, rerank, mmproj
  const [bookmarkVisionOnly, setBookmarkVisionOnly] = useState(false);
  const [bookmarkSearch, setBookmarkSearch] = useState('');
  const [editingBookmark, setEditingBookmark] = useState(null);

  const { startDownload, resumeWithCurrentSettings, settings } = useDownloadSettings({
    config, downloadJobs, onSaveConfig, onStartDownload, onResumeDownload, setActiveTab, addToast
  });

  // 即时解析结果
  const parsed = parseHfCommand(inputStr);

  useEffect(() => {
    if (!parsed) return;
    const guessedCat = inferBookmarkCategoryClient({ repoId: parsed.repoId, filename: parsed.filename });
    setCustomCategory(guessedCat);
    setCustomSupportsVision(
      guessedCat === 'chat' && /(?:^|[-_./])(vl|vision|qwen3\.5)(?:$|[-_./])/i.test(`${parsed.repoId}/${parsed.filename}`)
    );
  }, [parsed?.repoId, parsed?.filename]);

  // 本地模型分类统计
  const visibleModelsCount = models.filter(m => !m.isHidden).length;
  const hiddenModelsCount = models.filter(m => m.isHidden).length;
  const brokenModelsCount = models.filter(m => m.isBroken).length;

  useEffect(() => {
    if (brokenModelsCount === 0) setLocalFilter(filter => filter === 'BROKEN' ? 'ALL' : filter);
  }, [brokenModelsCount]);

  const hasRestored = downloadJobs.some(job => job.restored && job.status === 'paused');
  useEffect(() => {
    if (isOpen && hasRestored) {
      setActiveTab('jobs');
      setJobsFilter('ALL');
    }
  }, [isOpen, hasRestored]);

  // 迅雷风格下载队列指标统计
  const downloadingCount = downloadJobs.filter(j => j.status === 'downloading').length;
  const pausedCount = downloadJobs.filter(j => j.status === 'paused').length;

  // 关闭时仅隐藏不卸载，保留已填写的链接、镜像源、Token 等表单状态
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
      display: isOpen ? 'flex' : 'none',
      justifyContent: 'center',
      alignItems: 'center',
      padding: '20px'
    }}>
      {/* 严格固定尺寸的模态框外框（整体扩大 20%: 1060x710） */}
      <div className="glass-panel" style={{
        width: '1060px',
        maxWidth: '95vw',
        height: '710px',
        maxHeight: '92vh',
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
            <DownloadCloud size={18} style={{ color: 'var(--c-llama-sky)' }} />
            <h2 style={{ fontSize: '16px', fontWeight: 700, margin: 0, color: 'var(--text-main)' }}>
              模型下载与管理中心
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
          <DownloadSidebar
            setActiveTab={setActiveTab}
            activeTab={activeTab}
            bookmarks={bookmarks}
            models={models}
            downloadingCount={downloadingCount}
            pausedCount={pausedCount}
            downloadJobs={downloadJobs}
            visibleModelsCount={visibleModelsCount}
            hiddenModelsCount={hiddenModelsCount}
            selectedMirror={settings.selectedMirror}
          />

          {/* 右侧主工作区 */}
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', background: 'var(--bg-card)' }}>

            {/* 1. 快捷解析与下载面板 */}
            {activeTab === 'import' && (
              <ImportPanel
                parsed={parsed}
                addToast={addToast}
                onSaveBookmark={onSaveBookmark}
                startDownload={startDownload}
                settings={settings}
                config={config}
                inputStr={inputStr}
                setInputStr={setInputStr}
                customName={customName}
                setCustomName={setCustomName}
                customDesc={customDesc}
                setCustomDesc={setCustomDesc}
                customCategory={customCategory}
                setCustomCategory={setCustomCategory}
                customSupportsVision={customSupportsVision}
                setCustomSupportsVision={setCustomSupportsVision}
              />
            )}

            {/* 2. 模型收藏库面板 */}
            {activeTab === 'bookmarks' && (
              <BookmarkPanel
                models={models}
                startDownload={startDownload}
                addToast={addToast}
                onResetBookmarks={onResetBookmarks}
                bookmarks={bookmarks}
                bookmarkFilter={bookmarkFilter}
                bookmarkCategoryFilter={bookmarkCategoryFilter}
                bookmarkVisionOnly={bookmarkVisionOnly}
                bookmarkSearch={bookmarkSearch}
                setBookmarkSearch={setBookmarkSearch}
                setBookmarkFilter={setBookmarkFilter}
                setBookmarkCategoryFilter={setBookmarkCategoryFilter}
                setBookmarkVisionOnly={setBookmarkVisionOnly}
                setEditingBookmark={setEditingBookmark}
                onDeleteBookmark={onDeleteBookmark}
                onStartModel={onStartModel}
              />
            )}

            {/* 3. 本地已有模型管理面板 */}
            {activeTab === 'local' && (
              <LocalModelsPanel
                onUpdateModelMeta={onUpdateModelMeta}
                addToast={addToast}
                models={models}
                localFilter={localFilter}
                localCategoryFilter={localCategoryFilter}
                localSearch={localSearch}
                setLocalSearch={setLocalSearch}
                setLocalFilter={setLocalFilter}
                visibleModelsCount={visibleModelsCount}
                hiddenModelsCount={hiddenModelsCount}
                brokenModelsCount={brokenModelsCount}
                onOpenFolder={onOpenFolder}
                config={config}
                onRefreshModels={onRefreshModels}
                setLocalCategoryFilter={setLocalCategoryFilter}
                serverStatus={serverStatus}
                setEditingModel={setEditingModel}
                setModelToDelete={setModelToDelete}
                onStartModel={onStartModel}
              />
            )}

            {/* 4. 实时下载任务面板 (迅雷风格) */}
            {activeTab === 'jobs' && (
              <JobsPanel
                downloadJobs={downloadJobs}
                jobsFilter={jobsFilter}
                downloadingCount={downloadingCount}
                pausedCount={pausedCount}
                onPauseAll={onPauseAll}
                onResumeAll={onResumeAll}
                onClearCompleted={onClearCompleted}
                setJobsFilter={setJobsFilter}
                onPauseDownload={onPauseDownload}
                onCancelDownload={onCancelDownload}
                resumeWithCurrentSettings={resumeWithCurrentSettings}
                onDeleteJob={onDeleteJob}
                onStartModel={onStartModel}
                onOpenFolder={onOpenFolder}
                config={config}
              />
            )}
          </div>
        </div>

        {isOpen && editingModel && <RenameModelDialog model={editingModel} models={models}
          current={runningAlias(serverStatus, editingModel.filename)}
          onSave={onUpdateModelMeta} onClose={() => setEditingModel(null)} />}

        {/* 编辑收藏分类与视觉属性模态框 */}
        {editingBookmark && (
          <EditBookmarkDialog
            editingBookmark={editingBookmark}
            onSaveBookmark={onSaveBookmark}
            setEditingBookmark={setEditingBookmark}
            addToast={addToast}
          />
        )}

        {/* 删除确认模态框 */}
        {modelToDelete && (
          <DeleteModelDialog
            modelToDelete={modelToDelete}
            onDeleteModel={onDeleteModel}
            addToast={addToast}
            setModelToDelete={setModelToDelete}
          />
        )}
      </div>
    </div>
  );
}
