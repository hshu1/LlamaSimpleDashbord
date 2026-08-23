import React, { useState, useEffect, useMemo } from 'react';
import { 
  X, 
  RotateCcw, 
  Trash2, 
  Check, 
  Layers, 
  Sparkles, 
  AlertTriangle, 
  CheckSquare, 
  Square,
  Bookmark,
  Sliders
} from 'lucide-react';

export default function ResetPresetsModal({
  isOpen,
  onClose,
  presets = [],
  onConfirmReset,
  addToast
}) {
  if (!isOpen) return null;

  // 1. 是否重置官方设置（默认勾选）
  const [resetOfficial, setResetOfficial] = useState(true);

  // 2. 筛选出所有用户自定义配置 (isCustom === true)
  const customPresets = useMemo(() => {
    return (presets || []).filter(p => p.isCustom);
  }, [presets]);

  // 3. 选中的自定义配置 ID 集合（支持多选删除）
  const [selectedCustomIds, setSelectedCustomIds] = useState([]);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // 打开弹窗时默认清空选中
  useEffect(() => {
    if (isOpen) {
      setResetOfficial(true);
      setSelectedCustomIds([]);
      setIsSubmitting(false);
    }
  }, [isOpen]);

  // 单项勾选/取消勾选
  const handleToggleSelect = (id) => {
    setSelectedCustomIds(prev => 
      prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]
    );
  };

  // 全选 / 全不选
  const handleToggleSelectAll = () => {
    if (selectedCustomIds.length === customPresets.length) {
      setSelectedCustomIds([]);
    } else {
      setSelectedCustomIds(customPresets.map(p => p.id));
    }
  };

  // 确认执行
  const handleSubmit = async () => {
    if (!resetOfficial && selectedCustomIds.length === 0) {
      addToast?.({
        type: 'warning',
        title: '未选择操作',
        message: '请至少选择“恢复官方出厂预设”或勾选需要删除的自定义方案。'
      });
      return;
    }

    setIsSubmitting(true);
    try {
      await onConfirmReset({
        resetOfficial,
        deleteCustomIds: selectedCustomIds,
        resetAllCustom: selectedCustomIds.length > 0 && selectedCustomIds.length === customPresets.length
      });
      onClose();
    } catch (err) {
      addToast?.({
        type: 'error',
        title: '操作失败',
        message: err.message || '重置预设失败'
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const isAllSelected = customPresets.length > 0 && selectedCustomIds.length === customPresets.length;

  return (
    <div style={{
      position: 'fixed',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      background: 'rgba(0, 0, 0, 0.7)',
      backdropFilter: 'blur(10px)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      zIndex: 1100,
      padding: '16px'
    }}>
      <div className="glass-panel" style={{
        width: '580px',
        maxWidth: '96vw',
        maxHeight: '90vh',
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--bg-card)',
        border: '1px solid var(--border-color)',
        borderRadius: '12px',
        boxShadow: 'var(--shadow-panel)',
        overflow: 'hidden',
        animation: 'scaleUp 0.18s ease-out'
      }}>
        {/* 弹窗顶部 Header */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '16px 20px',
          borderBottom: '1px solid var(--border-color)',
          background: 'var(--bg-subtle)'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <RotateCcw size={18} style={{ color: 'var(--primary)' }} />
            <h3 style={{ fontSize: '16px', fontWeight: 800, margin: 0, color: 'var(--text-main)' }}>
              预设方案重置与管理
            </h3>
          </div>
          <button 
            onClick={onClose} 
            className="btn btn-ghost" 
            style={{ padding: '4px', borderRadius: '6px' }}
            title="关闭弹窗"
          >
            <X size={18} />
          </button>
        </div>

        {/* 弹窗主体内容（可滚动） */}
        <div style={{
          padding: '20px',
          overflowY: 'auto',
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          gap: '18px'
        }}>
          {/* 1. 首先：重置官方设置 */}
          <div style={{
            padding: '14px 16px',
            borderRadius: '8px',
            background: resetOfficial ? 'rgba(14, 165, 233, 0.06)' : 'var(--bg-subtle)',
            border: resetOfficial ? '1px solid var(--primary)' : '1px solid var(--border-color)',
            transition: 'all 0.15s ease'
          }}>
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', cursor: 'pointer', userSelect: 'none' }}>
              <input
                type="checkbox"
                checked={resetOfficial}
                onChange={(e) => setResetOfficial(e.target.checked)}
                style={{ width: '16px', height: '16px', marginTop: '2px', cursor: 'pointer', accentColor: 'var(--primary)' }}
              />
              <div style={{ flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span style={{ fontSize: '13.5px', fontWeight: 700, color: 'var(--text-main)' }}>
                    重置官方设置 (出厂基准预设)
                  </span>
                  <span className="badge badge-primary" style={{ fontSize: '10px', padding: '1px 5px' }}>
                    官方默认
                  </span>
                </div>
                <p style={{ fontSize: '12px', color: 'var(--text-muted)', margin: '4px 0 0 0', lineHeight: '1.45' }}>
                  将日常8K、编程16K、长文本32K、高精度方案等官方预设参数与顺序重置为出厂初始化基准状态。
                </p>
              </div>
            </label>
          </div>

          {/* 2. 其次：勾选是否删除自定义设置，排列所有自定义配置 */}
          <div>
            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: '10px'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Sliders size={14} style={{ color: 'var(--text-dim)' }} />
                <span style={{ fontSize: '13px', fontWeight: 700, color: 'var(--text-main)' }}>
                  自定义预设配置 ({customPresets.length})
                </span>
              </div>

              {customPresets.length > 0 && (
                <button
                  type="button"
                  onClick={handleToggleSelectAll}
                  className="btn btn-ghost"
                  style={{
                    fontSize: '11.5px',
                    padding: '2px 8px',
                    color: isAllSelected ? 'var(--c-rose)' : 'var(--primary)'
                  }}
                >
                  {isAllSelected ? '取消全选' : '全选所有自定义'}
                </button>
              )}
            </div>

            {/* 自定义方案列表排列 */}
            {customPresets.length === 0 ? (
              <div style={{
                padding: '24px',
                textAlign: 'center',
                background: 'var(--bg-subtle)',
                borderRadius: '8px',
                border: '1px dashed var(--border-color)',
                color: 'var(--text-dim)',
                fontSize: '12.5px'
              }}>
                <Bookmark size={24} style={{ margin: '0 auto 6px auto', opacity: 0.5 }} />
                <div>当前暂无任何自定义预设方案</div>
                <div style={{ fontSize: '11.5px', marginTop: '2px', opacity: 0.8 }}>（目前仅有系统官方预设，无需清理自定义项）</div>
              </div>
            ) : (
              <div style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
                maxHeight: '260px',
                overflowY: 'auto',
                paddingRight: '2px'
              }}>
                {customPresets.map((preset) => {
                  const isChecked = selectedCustomIds.includes(preset.id);
                  return (
                    <div
                      key={preset.id}
                      onClick={() => handleToggleSelect(preset.id)}
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: '10px',
                        padding: '10px 12px',
                        borderRadius: '8px',
                        background: isChecked ? 'rgba(239, 68, 68, 0.08)' : 'var(--bg-subtle)',
                        border: isChecked ? '1px solid rgba(239, 68, 68, 0.4)' : '1px solid var(--border-color)',
                        cursor: 'pointer',
                        transition: 'all 0.15s ease'
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => {}} // 统一由外层 onClick 驱动
                        style={{
                          width: '16px',
                          height: '16px',
                          marginTop: '2px',
                          cursor: 'pointer',
                          accentColor: 'var(--c-rose)'
                        }}
                      />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', overflow: 'hidden' }}>
                            <span style={{
                              fontWeight: 700,
                              fontSize: '13px',
                              color: isChecked ? 'var(--c-rose)' : 'var(--text-main)',
                              textOverflow: 'ellipsis',
                              overflow: 'hidden',
                              whiteSpace: 'nowrap'
                            }}>
                              {preset.name}
                            </span>
                            {preset.modelFilename ? (
                              <span style={{
                                fontSize: '10px',
                                padding: '1px 5px',
                                borderRadius: '3px',
                                background: 'var(--bg-card)',
                                border: '1px solid var(--border-color)',
                                color: 'var(--primary)'
                              }}>
                                专属模型
                              </span>
                            ) : (
                              <span style={{
                                fontSize: '10px',
                                padding: '1px 5px',
                                borderRadius: '3px',
                                background: 'var(--bg-card)',
                                border: '1px solid var(--border-color)',
                                color: 'var(--text-dim)'
                              }}>
                                全局方案
                              </span>
                            )}
                          </div>
                          <span style={{ fontSize: '11px', color: 'var(--text-dim)', flexShrink: 0 }}>
                            优先级 {preset.priority || 50}
                          </span>
                        </div>

                        {preset.desc && (
                          <p style={{
                            fontSize: '11.5px',
                            color: 'var(--text-muted)',
                            margin: '3px 0 0 0',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap'
                          }}>
                            {preset.desc}
                          </p>
                        )}

                        {preset.params && (
                          <div style={{
                            display: 'flex',
                            gap: '10px',
                            marginTop: '4px',
                            fontSize: '11px',
                            color: 'var(--text-dim)',
                            fontFamily: 'var(--font-mono)'
                          }}>
                            <span>CTX: {preset.params.ctxSize || '--'}</span>
                            <span>GPU: {preset.params.nGpuLayers !== undefined ? `${preset.params.nGpuLayers}层` : '--'}</span>
                            <span>并发: {preset.params.parallel || 1}</span>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* 危险操作提示 */}
          {selectedCustomIds.length > 0 && (
            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '8px 12px',
              borderRadius: '6px',
              background: 'rgba(239, 68, 68, 0.1)',
              border: '1px solid rgba(239, 68, 68, 0.25)',
              color: 'var(--c-rose)',
              fontSize: '12px'
            }}>
              <AlertTriangle size={15} style={{ flexShrink: 0 }} />
              <span>已选择删除 <strong>{selectedCustomIds.length}</strong> 项自定义预设配置，确认后将从 SQLite 永久移除。</span>
            </div>
          )}
        </div>

        {/* 弹窗底部操作条 */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'flex-end',
          gap: '10px',
          padding: '14px 20px',
          borderTop: '1px solid var(--border-color)',
          background: 'var(--bg-subtle)'
        }}>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="btn btn-secondary"
            style={{ fontSize: '13px' }}
          >
            取消
          </button>

          <button
            type="button"
            onClick={handleSubmit}
            disabled={isSubmitting || (!resetOfficial && selectedCustomIds.length === 0)}
            className={selectedCustomIds.length > 0 ? 'btn btn-danger' : 'btn btn-primary'}
            style={{ fontSize: '13px', display: 'flex', alignItems: 'center', gap: '6px' }}
          >
            {selectedCustomIds.length > 0 ? (
              <>
                <Trash2 size={14} />
                <span>执行重置并删除 ({selectedCustomIds.length}) 项</span>
              </>
            ) : (
              <>
                <RotateCcw size={14} />
                <span>确认重置官方预设</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
