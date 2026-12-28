import React, { useMemo } from 'react';
import { modelAlias, runningAlias } from '../../utils/modelNames.js';
import { copyText } from '../../utils/clipboard.js';
import {
  Pencil, Trash2, Play, Copy, Eye, EyeOff, AlertTriangle, HardDrive, Search,
  FolderOpen, RefreshCw, Image as ImageIcon
} from 'lucide-react';
import { formatTime } from '../../utils/formatters.js';
import { BOOKMARK_CATEGORIES, CATEGORY_META } from './catalog.js';

export default function LocalModelsPanel({
  onUpdateModelMeta, addToast, models, localFilter, localCategoryFilter,
  localSearch, setLocalSearch, setLocalFilter, visibleModelsCount,
  hiddenModelsCount, brokenModelsCount, onOpenFolder, config, onRefreshModels,
  setLocalCategoryFilter, serverStatus, setEditingModel, setModelToDelete,
  onStartModel
}) {
  // 切换模型隐藏状态
  const handleToggleHide = async (model) => {
    const nextHidden = !model.isHidden;
    try {
      if (onUpdateModelMeta) {
        await onUpdateModelMeta({
          filename: model.filename,
          isHidden: nextHidden
        });
      }
    } catch (e) {
      addToast?.({ type: 'error', title: '操作失败', message: e.message });
    }
  };

  // 切换模型失效状态标记
  const handleToggleBroken = async (model) => {
    const nextBroken = !model.isBroken;
    try {
      if (onUpdateModelMeta) {
        await onUpdateModelMeta({
          filename: model.filename,
          isBroken: nextBroken
        });
      }
    } catch (e) {
      addToast?.({ type: 'error', title: '操作失败', message: e.message });
    }
  };

  // 复制文件路径
  const handleCopyPath = async (pathStr, label = '完整路径') => {
    try {
      await copyText(pathStr);
      addToast?.({ type: 'success', title: '已复制', message: label + '已复制到剪贴板' });
    } catch (e) {
      addToast?.({ type: 'error', title: '复制失败', message: e.message });
    }
  };

  // 推断本地模型分类（与收藏库保持一致：chat / embedding / rerank / mmproj）
  const inferLocalModelCategory = (m) => {
    if (m?.isMmprojModel || m?.ggufMeta?.architecture === 'clip' || /mmproj/i.test(m?.filename || '')) return 'mmproj';
    if (m?.isRerankModel || m?.launchParams?.reranking || /rerank/i.test(m?.filename || '')) return 'rerank';
    if (m?.isEmbeddingModel || m?.launchParams?.embeddings || /embed|bge/i.test(m?.filename || '')) return 'embedding';
    return 'chat';
  };

  const normalizedLocalModels = useMemo(() => models.map(m => ({
    ...m,
    category: inferLocalModelCategory(m)
  })), [models]);

  const localCategoryCounts = useMemo(() => {
    const counts = { ALL: normalizedLocalModels.length, chat: 0, embedding: 0, rerank: 0, mmproj: 0 };
    for (const m of normalizedLocalModels) {
      if (counts[m.category] !== undefined) counts[m.category]++;
    }
    return counts;
  }, [normalizedLocalModels]);

  // 过滤本地模型
  const filteredLocalModels = normalizedLocalModels.filter((m) => {
    if (localFilter === 'VISIBLE' && m.isHidden) return false;
    if (localFilter === 'HIDDEN' && !m.isHidden) return false;
    if (localFilter === 'BROKEN' && !m.isBroken) return false;
    if (localCategoryFilter !== 'ALL' && m.category !== localCategoryFilter) return false;

    if (localSearch) {
      const q = localSearch.toLowerCase();
      const matchFilename = m.filename.toLowerCase().includes(q);
      const matchCustom = (m.customName || '').toLowerCase().includes(q) || (m.defaultName || '').toLowerCase().includes(q);
      const matchQuant = (m.quant || '').toLowerCase().includes(q);
      const matchFamily = (m.family || '').toLowerCase().includes(q);
      const matchCat = (CATEGORY_META[m.category]?.label || '').toLowerCase().includes(q);
      if (!matchFilename && !modelAlias(m).toLowerCase().includes(q) && !matchCustom && !matchQuant && !matchFamily && !matchCat) return false;
    }
    return true;
  });

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      {/* 顶部工具栏 */}
      <div style={{
        padding: '12px 18px',
        borderBottom: '1px solid var(--border-color)',
        display: 'flex',
        flexDirection: 'column',
        gap: '8px'
      }}>
        <div style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '8px'
        }}>
          {/* 搜索框 */}
          <div style={{ position: 'relative', width: '220px' }}>
            <input
              type="text"
              placeholder="搜索名称、API 别名、量化…"
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
              className="input-text"
              style={{ fontSize: '12px', padding: '5px 8px 5px 28px' }}
            />
            <Search size={13} style={{ position: 'absolute', left: '9px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-dim)', pointerEvents: 'none' }} />
          </div>

          {/* 状态筛选胶囊 */}
          <div style={{ display: 'flex', gap: '3px' }}>
            <button
              onClick={() => setLocalFilter('ALL')}
              className={`btn ${localFilter === 'ALL' ? 'btn-primary' : 'btn-ghost'}`}
              style={{ padding: '3px 8px', fontSize: '11px' }}
            >
              全部 ({models.length})
            </button>
            <button
              onClick={() => setLocalFilter('VISIBLE')}
              className={`btn ${localFilter === 'VISIBLE' ? 'btn-primary' : 'btn-ghost'}`}
              style={{ padding: '3px 8px', fontSize: '11px' }}
            >
              显示中 ({visibleModelsCount})
            </button>
            <button
              onClick={() => setLocalFilter('HIDDEN')}
              className={`btn ${localFilter === 'HIDDEN' ? 'btn-primary' : 'btn-ghost'}`}
              style={{ padding: '3px 8px', fontSize: '11px' }}
            >
              已隐藏 ({hiddenModelsCount})
            </button>
            {brokenModelsCount > 0 && (
              <button
                onClick={() => setLocalFilter('BROKEN')}
                className={`btn ${localFilter === 'BROKEN' ? 'btn-danger' : 'btn-ghost'}`}
                style={{ padding: '3px 8px', fontSize: '11px' }}
              >
                已失效 ({brokenModelsCount})
              </button>
            )}
          </div>

          {/* 操作快捷按钮 */}
          <div style={{ display: 'flex', gap: '4px' }}>
            <button
              onClick={() => onOpenFolder?.(config?.modelsPath)}
              className="btn btn-ghost"
              style={{ padding: '3px 8px', fontSize: '11.5px' }}
              title="在资源管理器中打开模型存储目录"
            >
              <FolderOpen size={13} />
              打开目录
            </button>
            <button
              onClick={() => onRefreshModels?.()}
              className="btn btn-ghost"
              style={{ padding: '3px 8px', fontSize: '11.5px' }}
              title="重新扫描并刷新本地模型"
            >
              <RefreshCw size={13} />
              刷新
            </button>
          </div>
        </div>

        {/* 分类筛选栏（与模型收藏夹一致：主力模型 / 向量嵌入 / 精排重排 / 图像投影） */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
          {BOOKMARK_CATEGORIES.map((cat) => {
            const active = localCategoryFilter === cat.id;
            const count = localCategoryCounts[cat.id] ?? 0;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setLocalCategoryFilter(cat.id)}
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
        </div>
      </div>

      {/* 模型卡片网格列表 */}
      <div style={{
        flex: 1,
        overflowY: 'auto',
        padding: '14px 18px',
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))',
        gap: '10px',
        alignContent: 'start'
      }}>
        {filteredLocalModels.length === 0 ? (
          <div style={{ gridColumn: '1 / -1', textAlign: 'center', padding: '40px 20px', color: 'var(--text-muted)' }}>
            <HardDrive size={32} style={{ opacity: 0.2, margin: '0 auto 8px' }} />
            <p style={{ fontSize: '13px' }}>
              {localSearch || localFilter !== 'ALL' || localCategoryFilter !== 'ALL' ? '未找到符合条件的本地模型' : '本地模型库暂无 GGUF 模型'}
            </p>
          </div>
        ) : (
          filteredLocalModels.map((m) => {
            const alias = modelAlias(m);
            const current = runningAlias(serverStatus, m.filename);
            const isHidden = m.isHidden === true;
            const isBroken = m.isBroken === true;

            return (
              <div
                key={m.filename}
                style={{
                  padding: '12px 14px',
                  borderRadius: '8px',
                  background: isBroken ? 'rgba(239, 68, 68, 0.04)' : isHidden ? 'var(--bg-subtle)' : 'var(--bg-input)',
                  border: `1px solid ${isBroken ? 'rgba(239, 68, 68, 0.35)' : isHidden ? 'var(--border-subtle)' : 'var(--border-color)'}`,
                  opacity: isHidden ? 0.75 : 1,
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: '8px'
                }}
              >
                <div>
                  {/* 头部架构、量化与状态徽标 */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '5px' }}>
                    <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                      <span className={`badge ${CATEGORY_META[m.category]?.badgeClass || 'badge-primary'}`} style={{ fontSize: '10px' }}>
                        {CATEGORY_META[m.category]?.label || '主力模型'}
                      </span>
                      {m.category === 'chat' && (m.supportsVision || m.launchParams?.mmproj) && (
                        <span className="badge badge-emerald" style={{ fontSize: '10px', display: 'inline-flex', alignItems: 'center', gap: '2px' }}>
                          <ImageIcon size={10} /> 支持图像
                        </span>
                      )}
                      {m.family && <span className="badge badge-neutral" style={{ fontSize: '10px' }}>{m.family}</span>}
                      {m.params && <span className="badge badge-neutral" style={{ fontSize: '10px' }}>{m.params}</span>}
                      <span className="badge badge-neutral" style={{ fontSize: '10px' }}>{m.quant}</span>
                    </div>

                    <div style={{ display: 'flex', gap: '4px' }}>
                      {isBroken && (
                        <span className="badge badge-rose" style={{ fontSize: '10px' }}>
                          <AlertTriangle size={10} /> 已失效
                        </span>
                      )}
                      {isHidden && (
                        <span className="badge badge-neutral" style={{ fontSize: '10px' }}>
                          <EyeOff size={10} /> 已隐藏
                        </span>
                      )}
                      {!isHidden && !isBroken && (
                        <span className="badge badge-emerald" style={{ fontSize: '10px' }}>
                          就绪
                        </span>
                      )}
                    </div>
                  </div>

                  {/* 模型名称 */}
                  <h4 style={{
                    fontSize: '12.5px',
                    fontWeight: 700,
                    color: isBroken ? 'var(--c-rose)' : 'var(--text-main)',
                    lineHeight: '1.4',
                    wordBreak: 'break-all',
                    marginBottom: '6px'
                  }}>
                    {m.customName || m.defaultName || m.filename}
                  </h4>
                  {(m.customName || m.defaultName) && <div style={{ fontSize: 11, color: 'var(--text-muted)', overflowWrap: 'anywhere' }}>{m.filename}</div>}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, margin: '4px 0 8px', fontSize: 11 }}>
                    <span style={{ color: 'var(--text-muted)', flexShrink: 0 }}>API</span>
                    <button className="btn btn-ghost" title={`复制当前 API 别名 ${current || alias}`}
                      style={{ padding: 0, minWidth: 0, fontSize: 11 }} onClick={() => handleCopyPath(current || alias, 'API 别名')}>
                      <code style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{current || alias}</code>
                      <Copy size={12} style={{ flexShrink: 0 }} />
                    </button>
                    <button className="btn btn-ghost" style={{ flexShrink: 0, marginLeft: 'auto', padding: '3px 6px', fontSize: 12, color: 'var(--c-llama-sky)' }}
                      onClick={() => setEditingModel(m)}><Pencil size={13} />重命名</button>
                  </div>
                  {current && current !== alias && <div style={{ fontSize: 11, marginBottom: 6, overflowWrap: 'anywhere', color: 'var(--text-muted)' }}>重启后生效 · {alias}</div>}

                  {/* 元数据 */}
                  <div style={{
                    fontSize: '11px',
                    color: 'var(--text-dim)',
                    background: 'var(--bg-card)',
                    padding: '5px 8px',
                    borderRadius: '4px',
                    border: '1px solid var(--border-subtle)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    marginBottom: '6px'
                  }}>
                    <span>体积: <strong style={{ color: 'var(--c-llama-sky)' }}>{m.sizeFormatted}</strong></span>
                    <span>修改: {formatTime(m.modifiedTime)}</span>
                  </div>
                </div>

                {/* 底部动作工具栏 */}
                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  paddingTop: '6px',
                  borderTop: '1px solid var(--border-subtle)',
                  gap: '4px'
                }}>
                  {/* 左侧管理开关组 */}
                  <div style={{ display: 'flex', gap: '2px' }}>
                    {/* 隐藏/显示开关 */}
                    <button
                      type="button"
                      onClick={() => handleToggleHide(m)}
                      className="btn btn-ghost"
                      style={{
                        padding: '3px 6px',
                        fontSize: '10.5px',
                        color: isHidden ? 'var(--c-llama-sky)' : 'var(--text-dim)'
                      }}
                      title={isHidden ? '取消隐藏，在主控制台中正常显示' : '将模型标记为隐藏（主列表默认不显示）'}
                    >
                      {isHidden ? <Eye size={12} /> : <EyeOff size={12} />}
                      <span>{isHidden ? '显示' : '隐藏'}</span>
                    </button>

                    {/* 标记失效开关 */}
                    <button
                      type="button"
                      onClick={() => handleToggleBroken(m)}
                      className="btn btn-ghost"
                      style={{
                        padding: '3px 6px',
                        fontSize: '10.5px',
                        color: isBroken ? 'var(--c-emerald)' : 'var(--c-rose)'
                      }}
                      title={isBroken ? '取消失效标记，恢复正常状态' : '将模型标记为失效/损坏'}
                    >
                      <AlertTriangle size={12} />
                      <span>{isBroken ? '恢复' : '失效'}</span>
                    </button>

                    {/* 复制路径 */}
                    <button
                      type="button"
                      onClick={() => handleCopyPath(m.fullPath)}
                      className="btn btn-ghost"
                      style={{ padding: '3px 5px', fontSize: '11px' }}
                      title="复制完整路径"
                    >
                      <Copy size={12} />
                    </button>

                    {/* 定位文件夹 */}
                    <button
                      type="button"
                      onClick={() => onOpenFolder?.(m.fullPath)}
                      className="btn btn-ghost"
                      style={{ padding: '3px 5px', fontSize: '11px' }}
                      title="在资源管理器中高亮定位"
                    >
                      <FolderOpen size={12} />
                    </button>

                    {/* 删除文件 */}
                    <button
                      type="button"
                      onClick={() => setModelToDelete(m)}
                      className="btn btn-ghost"
                      style={{ padding: '3px 5px', fontSize: '11px', color: 'var(--c-rose)' }}
                      title="从磁盘永久删除模型文件"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>

                  {/* 启动服务（视觉投影文件仅作挂载附件，不可单独启动） */}
                  {(m.isMmprojModel || m.ggufMeta?.architecture === 'clip' || /mmproj/i.test(m.filename || '')) ? (
                    <span
                      className="badge badge-emerald"
                      style={{ padding: '2px 8px', fontSize: '10.5px' }}
                      title="视觉投影附件，请在主界面主力模型启动参数中挂载 --mmproj"
                    >
                      <ImageIcon size={10} />
                      视觉附件
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onStartModel?.(m.filename)}
                      disabled={isBroken}
                      className="btn btn-success"
                      style={{ padding: '2px 8px', fontSize: '11px' }}
                      title={isBroken ? '已标记为失效模型' : '立即载入并启动'}
                    >
                      <Play size={11} />
                      启动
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
