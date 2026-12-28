import React, { useMemo } from 'react';
import { copyText } from '../../utils/clipboard.js';
import {
  Pencil, DownloadCloud, Bookmark, Trash2, Play, X, Copy, RotateCcw, Search,
  Image as ImageIcon
} from 'lucide-react';
import {
  BOOKMARK_CATEGORIES, CATEGORY_META, inferBookmarkCategoryClient,
  fuzzyMatchBookmark
} from './catalog.js';

export default function BookmarkPanel({
  models, startDownload, addToast, onResetBookmarks, bookmarks, bookmarkFilter,
  bookmarkCategoryFilter, bookmarkVisionOnly, bookmarkSearch, setBookmarkSearch,
  setBookmarkFilter, setBookmarkCategoryFilter, setBookmarkVisionOnly,
  setEditingBookmark, onDeleteBookmark, onStartModel
}) {
  // 本地已下载文件名集合，用于判断收藏的模型是否已就绪
  const localFilenames = new Set(models.map(m => m.filename.toLowerCase()));
  const localBasenames = new Set(models.map(m => m.filename.replace(/\\/g, '/').split('/').pop().toLowerCase()));

  const handleCopyCommand = async (bm) => {
    const cmd = `hf download hf://${bm.repoId}/${bm.filename}`;
    try {
      await copyText(cmd);
      addToast?.({ type: 'success', title: '已复制命令', message: cmd });
    } catch (e) {
      addToast?.({ type: 'error', title: '复制失败', message: e.message });
    }
  };

  const handleResetDefaultBookmarks = async () => {
    if (!window.confirm('确定要将收藏夹重置为出厂默认的推荐模型列表 (JSON 模板) 吗？')) {
      return;
    }
    try {
      if (onResetBookmarks) {
        await onResetBookmarks();
      }
    } catch (e) {
      addToast?.({ type: 'error', title: '重置失败', message: e.message });
    }
  };

  // 过滤收藏夹（分类 + 支持图像 + 下载状态 + 模糊搜索）
  const normalizedBookmarks = useMemo(() => bookmarks.map(bm => ({
    ...bm,
    category: inferBookmarkCategoryClient(bm),
    supportsVision: inferBookmarkCategoryClient(bm) === 'chat' && Boolean(bm.supportsVision)
  })), [bookmarks]);

  const bookmarkCategoryCounts = useMemo(() => {
    const counts = { ALL: normalizedBookmarks.length, chat: 0, embedding: 0, rerank: 0, mmproj: 0, vision: 0 };
    for (const bm of normalizedBookmarks) {
      if (counts[bm.category] !== undefined) counts[bm.category]++;
      if (bm.supportsVision) counts.vision++;
    }
    return counts;
  }, [normalizedBookmarks]);

  const filteredBookmarks = normalizedBookmarks.filter((bm) => {
    const isDownloaded = localFilenames.has(bm.filename.toLowerCase()) || localBasenames.has(bm.filename.toLowerCase());
    if (bookmarkFilter === 'DOWNLOADED' && !isDownloaded) return false;
    if (bookmarkFilter === 'PENDING' && isDownloaded) return false;
    if (bookmarkCategoryFilter !== 'ALL' && bm.category !== bookmarkCategoryFilter) return false;
    if (bookmarkVisionOnly && !bm.supportsVision) return false;
    if (bookmarkSearch.trim() && !fuzzyMatchBookmark(bm, bookmarkSearch)) return false;
    return true;
  });

  const downloadedBookmarksCount = normalizedBookmarks.filter(bm =>
    localFilenames.has(bm.filename.toLowerCase()) || localBasenames.has(bm.filename.toLowerCase())
  ).length;
  const pendingBookmarksCount = normalizedBookmarks.length - downloadedBookmarksCount;

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      {/* 顶部控制栏：标题 + 搜索框 + 本地状态 */}
      <div style={{
        padding: '12px 20px 10px',
        borderBottom: '1px solid var(--border-color)',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px'
      }}>
        <div style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '10px'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <h3 style={{ fontSize: '14px', fontWeight: 700, margin: 0, color: 'var(--text-main)' }}>
              推荐与收藏模型 ({filteredBookmarks.length}/{bookmarks.length})
            </h3>
            <button
              type="button"
              onClick={handleResetDefaultBookmarks}
              className="btn btn-ghost"
              style={{
                padding: '2px 8px',
                fontSize: '11.5px',
                color: 'var(--text-muted)'
              }}
              title="重置为出厂默认的推荐模型清单 (bookmarks.default.json)"
            >
              <RotateCcw size={12} />
              恢复默认推荐
            </button>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            {/* 模糊搜索框 */}
            <div style={{ position: 'relative', width: '230px' }}>
              <Search
                size={13}
                style={{
                  position: 'absolute',
                  left: '9px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: 'var(--text-dim)',
                  pointerEvents: 'none'
                }}
              />
              <input
                type="text"
                value={bookmarkSearch}
                onChange={(e) => setBookmarkSearch(e.target.value)}
                placeholder="模糊搜索名称/仓库/标签/视觉..."
                className="input-text"
                style={{
                  fontSize: '11.5px',
                  padding: '4px 24px 4px 27px',
                  width: '100%'
                }}
              />
              {bookmarkSearch && (
                <button
                  type="button"
                  onClick={() => setBookmarkSearch('')}
                  style={{
                    position: 'absolute',
                    right: '6px',
                    top: '50%',
                    transform: 'translateY(-50%)',
                    background: 'none',
                    border: 'none',
                    cursor: 'pointer',
                    color: 'var(--text-dim)',
                    padding: '2px',
                    display: 'flex'
                  }}
                  title="清空搜索"
                >
                  <X size={12} />
                </button>
              )}
            </div>

            {/* 本地状态筛选 */}
            <div style={{ display: 'flex', gap: '4px' }}>
              <button
                onClick={() => setBookmarkFilter('ALL')}
                className={`btn ${bookmarkFilter === 'ALL' ? 'btn-primary' : 'btn-ghost'}`}
                style={{ padding: '3px 9px', fontSize: '11.5px' }}
              >
                全部 ({bookmarks.length})
              </button>
              <button
                onClick={() => setBookmarkFilter('DOWNLOADED')}
                className={`btn ${bookmarkFilter === 'DOWNLOADED' ? 'btn-primary' : 'btn-ghost'}`}
                style={{ padding: '3px 9px', fontSize: '11.5px' }}
              >
                已在本地 ✅ ({downloadedBookmarksCount})
              </button>
              <button
                onClick={() => setBookmarkFilter('PENDING')}
                className={`btn ${bookmarkFilter === 'PENDING' ? 'btn-primary' : 'btn-ghost'}`}
                style={{ padding: '3px 9px', fontSize: '11.5px' }}
              >
                未下载 ⬇️ ({pendingBookmarksCount})
              </button>
            </div>
          </div>
        </div>

        {/* 平铺分类筛选栏（无二级折叠） */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
          {BOOKMARK_CATEGORIES.map((cat) => {
            const active = bookmarkCategoryFilter === cat.id;
            const count = bookmarkCategoryCounts[cat.id] ?? 0;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => {
                  setBookmarkCategoryFilter(cat.id);
                  if (cat.id !== 'ALL' && cat.id !== 'chat') {
                    setBookmarkVisionOnly(false);
                  }
                }}
                className={`btn ${active ? 'btn-primary' : 'btn-secondary'}`}
                style={{
                  padding: '3px 10px',
                  fontSize: '11.5px',
                  borderRadius: '999px'
                }}
              >
                {cat.label} ({count})
              </button>
            );
          })}

          <span style={{ width: '1px', height: '16px', background: 'var(--border-color)', margin: '0 2px' }} />

          {/* 平铺视觉能力筛选开关 */}
          <button
            type="button"
            onClick={() => {
              const next = !bookmarkVisionOnly;
              setBookmarkVisionOnly(next);
              if (next && bookmarkCategoryFilter !== 'ALL' && bookmarkCategoryFilter !== 'chat') {
                setBookmarkCategoryFilter('chat');
              }
            }}
            className={`btn ${bookmarkVisionOnly ? 'btn-primary' : 'btn-ghost'}`}
            style={{
              padding: '3px 10px',
              fontSize: '11.5px',
              borderRadius: '999px',
              border: bookmarkVisionOnly ? '1px solid var(--primary)' : '1px dashed var(--border-color)'
            }}
            title="仅显示支持图像输入的多模态主力模型"
          >
            <ImageIcon size={12} />
            仅看支持图像 ({bookmarkCategoryCounts.vision})
          </button>
        </div>
      </div>

      {/* 卡片网格列表 */}
      <div style={{
        flex: 1,
        overflowY: 'auto',
        padding: '16px 20px',
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
        gap: '12px',
        alignContent: 'start'
      }}>
        {filteredBookmarks.length === 0 ? (
          <div style={{ gridColumn: '1 / -1', textAlign: 'center', padding: '40px 20px', color: 'var(--text-muted)' }}>
            <Bookmark size={32} style={{ opacity: 0.2, margin: '0 auto 8px' }} />
            <p style={{ fontSize: '13px' }}>当前筛选或搜索条件下暂无模型</p>
          </div>
        ) : (
          filteredBookmarks.map((bm) => {
            const isDownloaded = localFilenames.has(bm.filename.toLowerCase()) || localBasenames.has(bm.filename.toLowerCase());
            const catMeta = CATEGORY_META[bm.category] || CATEGORY_META.chat;
            const isMmproj = bm.category === 'mmproj';
            const companionReady = Boolean(
              bm.mmprojFilename &&
              (localFilenames.has(bm.mmprojFilename.toLowerCase()) || localBasenames.has(bm.mmprojFilename.toLowerCase()))
            );

            return (
              <div
                key={bm.id}
                style={{
                  padding: '13px',
                  borderRadius: '8px',
                  background: 'var(--bg-input)',
                  border: '1px solid var(--border-color)',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: '10px'
                }}
              >
                <div>
                  {/* 分类、视觉能力、标签与状态 */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '4px', marginBottom: '6px' }}>
                    <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                      <span className={`badge ${catMeta.badgeClass}`} style={{ fontSize: '10px' }}>
                        {catMeta.label}
                      </span>
                      {bm.supportsVision && (
                        <span
                          className="badge badge-emerald"
                          style={{ fontSize: '10px', display: 'inline-flex', alignItems: 'center', gap: '3px' }}
                          title="该主力模型支持图像输入，可配合视觉投影文件 (mmproj) 识图"
                        >
                          <ImageIcon size={10} />
                          支持图像
                        </span>
                      )}
                      {bm.size && bm.size !== '未知' && (
                        <span className="badge badge-neutral" style={{ fontSize: '10px' }}>{bm.size}</span>
                      )}
                    </div>

                    {isDownloaded ? (
                      <span className="badge badge-emerald" style={{ fontSize: '10px', flexShrink: 0 }}>已就绪</span>
                    ) : (
                      <span className="badge badge-amber" style={{ fontSize: '10px', flexShrink: 0 }}>未下载</span>
                    )}
                  </div>

                  {/* 模型名称与描述 */}
                  <h4 style={{ fontSize: '13px', fontWeight: 700, color: 'var(--text-main)', marginBottom: '3px', wordBreak: 'break-word' }}>
                    {bm.name}
                  </h4>
                  <p style={{
                    fontSize: '11.5px',
                    color: 'var(--text-dim)',
                    marginBottom: '8px',
                    lineHeight: '1.4',
                    display: '-webkit-box',
                    WebkitLineClamp: 2,
                    WebkitBoxOrient: 'vertical',
                    overflow: 'hidden'
                  }}>
                    {bm.description || '无详细描述'}
                  </p>

                  {/* 仓库与文件名 */}
                  <div style={{
                    fontSize: '10.5px',
                    fontFamily: 'var(--font-mono)',
                    background: 'var(--bg-subtle)',
                    padding: '6px 8px',
                    borderRadius: '4px',
                    color: 'var(--text-muted)',
                    wordBreak: 'break-all'
                  }}>
                    <div>Repo: <span style={{ color: 'var(--c-llama-sky)' }}>{bm.repoId}</span></div>
                    <div style={{ marginTop: '2px' }}>File: <span style={{ color: '#a855f7' }}>{bm.filename}</span></div>
                    {bm.supportsVision && bm.mmprojFilename && (
                      <div style={{ marginTop: '3px', fontFamily: 'inherit', color: companionReady ? 'var(--c-emerald)' : 'var(--text-dim)' }}>
                        {companionReady
                          ? `✅ 配套投影 ${bm.mmprojFilename} 已在本地`
                          : `🖼️ 推荐配套投影: ${bm.mmprojFilename}`}
                      </div>
                    )}
                  </div>
                </div>

                {/* 底部动作条 */}
                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  paddingTop: '8px',
                  borderTop: '1px solid var(--border-subtle)'
                }}>
                  <div style={{ display: 'flex', gap: '3px' }}>
                    <button
                      onClick={() => handleCopyCommand(bm)}
                      className="btn btn-ghost"
                      style={{ padding: '4px 6px', fontSize: '11px' }}
                      title="复制下载指令"
                    >
                      <Copy size={12} />
                    </button>
                    <button
                      onClick={() => setEditingBookmark({ ...bm })}
                      className="btn btn-ghost"
                      style={{ padding: '4px 6px', fontSize: '11px', color: 'var(--c-llama-sky)' }}
                      title="编辑分类、图像支持与备注"
                    >
                      <Pencil size={12} />
                    </button>
                    <button
                      onClick={() => onDeleteBookmark(bm.id)}
                      className="btn btn-ghost"
                      style={{ padding: '4px 6px', fontSize: '11px', color: 'var(--c-rose)' }}
                      title="移除收藏"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>

                  {isDownloaded ? (
                    isMmproj ? (
                      <span
                        className="badge badge-emerald"
                        style={{ padding: '3px 8px', fontSize: '11px' }}
                        title="视觉投影文件无法单独启动，请在主界面主力模型的启动参数中选择挂载 --mmproj"
                      >
                        <ImageIcon size={11} />
                        视觉附件已就绪
                      </span>
                    ) : (
                      <button
                        onClick={() => onStartModel(bm.filename)}
                        className="btn btn-success"
                        style={{ padding: '3px 10px', fontSize: '11.5px' }}
                      >
                        <Play size={12} />
                        启动服务
                      </button>
                    )
                  ) : (
                    <button
                      onClick={() => startDownload(bm)}
                      className="btn btn-primary"
                      style={{ padding: '3px 10px', fontSize: '11.5px' }}
                    >
                      <DownloadCloud size={12} />
                      一键下载
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
