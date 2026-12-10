import React, { useState, useEffect, useMemo, useRef } from 'react';
import { 
  X, 
  Bookmark, 
  Globe, 
  HardDrive, 
  Check, 
  Sliders, 
  Tag, 
  FileText 
} from 'lucide-react';
import { estimateFullContextVram } from '../utils/vramCalculator.js';

const QUICK_PRIORITIES = [
  { label: '常用首选', val: 80.0 },
  { label: '标准方案', val: 50.0 },
  { label: '备用方案', val: 20.0 }
];

const SUGGESTED_TAGS = ['日常对话', '代码重构', '长文本', '纯GPU', '混合卸载', '高精度', 'FlashAttn'];

export default function PresetModal({
  isOpen,
  onClose,
  onSavePreset,
  initialPreset = null,
  currentParams = {},
  activeModel = '',
  availableModels = [],
  addToast
}) {
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [scopeType, setScopeType] = useState('specific'); // 'all' | 'specific'
  const [selectedModel, setSelectedModel] = useState('');
  const [priority, setPriority] = useState(80.0);
  const [tags, setTags] = useState([]);
  const [tagInput, setTagInput] = useState('');
  const [presetParams, setPresetParams] = useState({});
  const initialized = useRef(false);

  // 严格过滤仅保留未被隐藏的已有模型
  const visibleModels = useMemo(() => {
    return (availableModels || []).filter(m => !m.isHidden);
  }, [availableModels]);

  const hasVisibleModels = visibleModels.length > 0;

  useEffect(() => {
    if (!isOpen) {
      initialized.current = false;
    } else if (!initialized.current) {
      initialized.current = true;
      setTagInput('');
      if (initialPreset) {
        setName(initialPreset.name || '');
        setDesc(initialPreset.desc || '');
        
        // 如果编辑的是模型专属预设，且当前存在可见模型
        if (initialPreset.modelFilename && hasVisibleModels) {
          setScopeType('specific');
          const matched = visibleModels.find(m => m.filename.toLowerCase() === initialPreset.modelFilename.toLowerCase());
          setSelectedModel(matched ? matched.filename : visibleModels[0].filename);
        } else {
          // 否则默认为通用全局方案
          setScopeType('all');
          setSelectedModel(hasVisibleModels ? (visibleModels.find(m => m.filename === activeModel)?.filename || visibleModels[0].filename) : '');
        }

        setPriority(typeof initialPreset.priority === 'number' ? initialPreset.priority : 50.0);
        setTags(Array.isArray(initialPreset.tags) ? initialPreset.tags : []);
        setPresetParams(initialPreset.params || currentParams || {});
      } else {
        // 新建 / 另存为方案逻辑：
        // 1. 如果存在非隐藏模型，读取当前非隐藏模型并给出参数
        if (hasVisibleModels) {
          const currentActive = visibleModels.find(m => m.filename === activeModel) || visibleModels[0];
          const chosenModelFilename = currentActive.filename;
          setSelectedModel(chosenModelFilename);
          setScopeType('specific');

          const ctxK = currentParams?.ctxSize ? Math.round(currentParams.ctxSize / 1024) : 8;
          const baseName = chosenModelFilename.replace(/\.gguf$/i, '').split(/[-_]/).slice(0, 2).join('-');
          const defaultSchemeName = baseName ? `${baseName} ${ctxK}K 自定义方案` : `${ctxK}K 自定义方案`;
          setName(defaultSchemeName);
        } else {
          // 2. 如果不存在任何非隐藏模型，默认为通用全局方案，并且不允许切回模型专属方案
          setScopeType('all');
          setSelectedModel('');
          const ctxK = currentParams?.ctxSize ? Math.round(currentParams.ctxSize / 1024) : 8;
          setName(`${ctxK}K 通用方案`);
        }

        setDesc('');
        setPriority(80.0);

        const autoTags = [];
        const ctxK = currentParams?.ctxSize ? Math.round(currentParams.ctxSize / 1024) : 8;
        if (currentParams?.ctxSize) autoTags.push(`${ctxK}K`);
        if (currentParams?.flashAttn) autoTags.push('FlashAttn');
        if (currentParams?.nGpuLayers >= 99) autoTags.push('纯GPU');
        else if (currentParams?.nGpuLayers > 0) autoTags.push('混合卸载');
        setTags(autoTags);

        setPresetParams(currentParams || {});
      }
    }
  }, [isOpen, initialPreset, currentParams, activeModel, visibleModels, hasVisibleModels]);

  // 计算当前快照参数下的显存预估
  const targetModelObj = useMemo(() => {
    if (scopeType === 'specific' && hasVisibleModels) {
      const targetName = selectedModel || activeModel;
      return visibleModels.find(m => m.filename === targetName) || visibleModels[0] || null;
    }
    return visibleModels.find(m => m.filename === activeModel) || null;
  }, [visibleModels, scopeType, selectedModel, activeModel, hasVisibleModels]);

  const vramEst = useMemo(() => {
    return estimateFullContextVram({
      modelSizeBytes: targetModelObj?.sizeBytes || targetModelObj?.size || 0,
      ...presetParams
    });
  }, [targetModelObj, presetParams]);

  if (!isOpen) return null;

  const handleAddTag = (tagText) => {
    const trimmed = tagText.trim().replace(/^#/, '');
    if (trimmed && !tags.includes(trimmed)) {
      setTags([...tags, trimmed]);
    }
    setTagInput('');
  };

  const handleRemoveTag = (tagToRemove) => {
    setTags(tags.filter(t => t !== tagToRemove));
  };

  const handleSubmit = (e) => {
    e?.preventDefault();
    if (!name.trim()) {
      addToast?.({ type: 'warning', title: '请输入方案名称', message: '预设方案名称不能为空' });
      return;
    }

    const numPriority = parseFloat(priority);
    const validPriority = isNaN(numPriority) ? 50.0 : Math.max(0, Math.min(100, parseFloat(numPriority.toFixed(1))));

    // 若无非隐藏模型，强制为全局通用方案 (modelFilename: null)
    const isSpecific = scopeType === 'specific' && hasVisibleModels;
    const finalModelFilename = isSpecific ? (selectedModel || visibleModels[0]?.filename || null) : null;

    const payload = {
      id: initialPreset?.id,
      name: name.trim(),
      desc: desc.trim(),
      modelFilename: finalModelFilename,
      priority: validPriority,
      tags: tags,
      params: presetParams,
      isCustom: true
    };

    onSavePreset(payload);
    onClose();
  };

  return (
    <div style={{
      position: 'fixed',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      background: 'rgba(0, 0, 0, 0.68)',
      backdropFilter: 'blur(8px)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      zIndex: 1100,
      padding: '16px'
    }}>
      <div 
        className="glass-panel"
        style={{
          width: '100%',
          maxWidth: '460px',
          maxHeight: '90vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          background: 'var(--bg-card)',
          borderRadius: '10px',
          border: '1px solid var(--border-color)',
          boxShadow: '0 24px 48px -12px rgba(0, 0, 0, 0.5)'
        }}
      >
        {/* 头部 */}
        <div style={{
          padding: '14px 18px',
          borderBottom: '1px solid var(--border-color)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          background: 'var(--bg-card)'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <div style={{
              width: '28px',
              height: '28px',
              borderRadius: '6px',
              background: 'rgba(9, 105, 218, 0.12)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--primary)'
            }}>
              <Bookmark size={15} />
            </div>
            <div>
              <h3 style={{ fontSize: '14px', fontWeight: 700, margin: 0, color: 'var(--text-main)', lineHeight: '1.2' }}>
                {initialPreset ? '编辑预设方案' : '另存为预设方案'}
              </h3>
              <p style={{ fontSize: '11px', color: 'var(--text-dim)', margin: '2px 0 0 0' }}>
                将当前启动参数保存至快捷方案库
              </p>
            </div>
          </div>

          <button onClick={onClose} className="btn btn-ghost" style={{ padding: '4px', height: '26px', width: '26px' }}>
            <X size={15} />
          </button>
        </div>

        {/* 表单内容区域 */}
        <form onSubmit={handleSubmit} style={{
          flex: 1,
          overflowY: 'auto',
          padding: '16px 18px',
          display: 'flex',
          flexDirection: 'column',
          gap: '12px'
        }}>
          
          {/* 1. 方案名称 */}
          <div>
            <label className="input-label" style={{ marginBottom: '5px', fontSize: '11.5px', fontWeight: 600 }}>
              方案名称 <span style={{ color: 'var(--c-rose)' }}>*</span>
            </label>
            <input
              type="text"
              required
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如: 极速 32K 纯GPU 方案"
              className="input-text"
              style={{ fontSize: '13px', fontWeight: 600, padding: '7px 10px' }}
            />
          </div>

          {/* 2. 方案适用范围 (分段胶囊切换，若无非隐藏模型则锁定为全局且禁用专属方案) */}
          <div>
            <label className="input-label" style={{ marginBottom: '5px', fontSize: '11.5px', fontWeight: 600 }}>
              适用范围:
            </label>
            <div style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: '6px',
              padding: '3px',
              background: 'var(--bg-subtle)',
              borderRadius: '6px',
              border: '1px solid var(--border-color)'
            }}>
              <button
                type="button"
                disabled={!hasVisibleModels}
                onClick={() => hasVisibleModels && setScopeType('specific')}
                style={{
                  padding: '6px 8px',
                  borderRadius: '5px',
                  border: 'none',
                  fontSize: '11.5px',
                  fontWeight: scopeType === 'specific' ? 700 : 500,
                  background: scopeType === 'specific' && hasVisibleModels ? 'var(--primary)' : 'transparent',
                  color: !hasVisibleModels ? 'var(--text-dim)' : scopeType === 'specific' ? '#FFFFFF' : 'var(--text-muted)',
                  cursor: !hasVisibleModels ? 'not-allowed' : 'pointer',
                  opacity: !hasVisibleModels ? 0.45 : 1,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px',
                  transition: 'all 0.15s ease'
                }}
                title={!hasVisibleModels ? '当前无可见模型（未下载或均已隐藏），无法创建模型专属方案' : '限定仅针对指定模型生效'}
              >
                <HardDrive size={13} />
                {hasVisibleModels ? '模型专属方案' : '专属方案 (无可用模型)'}
              </button>

              <button
                type="button"
                onClick={() => setScopeType('all')}
                style={{
                  padding: '6px 8px',
                  borderRadius: '5px',
                  border: 'none',
                  fontSize: '11.5px',
                  fontWeight: scopeType === 'all' ? 700 : 500,
                  background: scopeType === 'all' ? 'var(--primary)' : 'transparent',
                  color: scopeType === 'all' ? '#FFFFFF' : 'var(--text-muted)',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px',
                  transition: 'all 0.15s ease'
                }}
                title="对所有模型通用的全局方案"
              >
                <Globe size={13} />
                通用全局方案
              </button>
            </div>

            {/* 固定高度插槽 (无论切换为专属还是通用，高度完全一致，框体绝不跳变) */}
            <div style={{ marginTop: '6px', height: '30px', display: 'flex', alignItems: 'center' }}>
              {scopeType === 'specific' && hasVisibleModels ? (
                <select
                  value={selectedModel}
                  onChange={(e) => setSelectedModel(e.target.value)}
                  className="input-select"
                  style={{ fontSize: '11.5px', padding: '4px 8px', width: '100%', height: '100%' }}
                >
                  {visibleModels.map(m => (
                    <option key={m.filename} value={m.filename}>
                      专属模型: {m.filename} ({m.quant || 'GGUF'})
                    </option>
                  ))}
                </select>
              ) : (
                <div style={{
                  fontSize: '11px',
                  color: 'var(--text-dim)',
                  padding: '0 8px',
                  width: '100%',
                  height: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  background: 'var(--bg-subtle)',
                  borderRadius: '5px',
                  border: '1px dashed var(--border-color)'
                }}>
                  <span>🌐 全局通用 · 对所有本地 GGUF 模型均可应用</span>
                </div>
              )}
            </div>
          </div>

          {/* 3. 参数快照与即时显存芯片 (参数概览) */}
          <div style={{
            padding: '9px 11px',
            borderRadius: '6px',
            background: 'var(--bg-subtle)',
            border: '1px solid var(--border-color)',
            display: 'flex',
            flexDirection: 'column',
            gap: '6px'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '4px' }}>
                <Sliders size={12} style={{ color: 'var(--primary)' }} />
                已锁定的参数快照:
              </span>
              <span style={{
                fontSize: '11px',
                fontWeight: 700,
                color: vramEst.totalVramNumber > 11 ? 'var(--c-amber)' : 'var(--primary)'
              }}>
                🔥 满载显存 ~{vramEst.totalVram} GB
              </span>
            </div>

            <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
              <span className="badge badge-primary" style={{ fontSize: '9.5px', padding: '1px 5px' }}>
                {presetParams.ctxSize >= 1000 ? `${presetParams.ctxSize/1000}K` : presetParams.ctxSize} CTX
              </span>
              <span className="badge badge-purple" style={{ fontSize: '9.5px', padding: '1px 5px' }}>
                GPU:{presetParams.nGpuLayers ?? 99}层
              </span>
              <span className="badge badge-neutral" style={{ fontSize: '9.5px', padding: '1px 5px' }}>
                KV:{presetParams.cacheTypeK || 'f16'}
              </span>
              {presetParams.flashAttn && (
                <span className="badge badge-emerald" style={{ fontSize: '9.5px', padding: '1px 5px' }}>
                  FlashAttn
                </span>
              )}
              {presetParams.batchSize && presetParams.batchSize !== 2048 && (
                <span className="badge badge-neutral" style={{ fontSize: '9.5px', padding: '1px 5px' }}>
                  批处理:{presetParams.batchSize}
                </span>
              )}
              <span className="badge badge-neutral" style={{ fontSize: '9.5px', padding: '1px 5px' }}>
                CPU线程:{presetParams.threads || 8}
              </span>
              {presetParams.parallel > 1 && (
                <span className="badge badge-neutral" style={{ fontSize: '9.5px', padding: '1px 5px' }}>
                  并发:{presetParams.parallel}
                </span>
              )}
              {presetParams.mcpProxy && (
                <span className="badge badge-emerald" style={{ fontSize: '9.5px', padding: '1px 5px' }}>
                  MCP代理
                </span>
              )}
              {presetParams.embeddings && (
                <span className="badge badge-emerald" style={{ fontSize: '9.5px', padding: '1px 5px' }}>
                  RAG嵌入
                </span>
              )}
            </div>
          </div>

          {/* 4. 方案用途说明 */}
          <div>
            <label className="input-label" style={{ marginBottom: '4px', fontSize: '11.5px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '4px' }}>
              <FileText size={13} style={{ color: 'var(--primary)' }} />
              方案说明 / 描述 (可选):
            </label>
            <input
              type="text"
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
              placeholder="例如: 适合超长文档总结与复杂代码重构"
              className="input-text"
              style={{ fontSize: '12px', padding: '6px 8px' }}
            />
          </div>

          {/* 5. 排序优先级 (数值可直接编辑自定义 + 快捷设定) */}
          <div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '5px' }}>
              <label className="input-label" style={{ margin: 0, fontSize: '11.5px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '4px' }}>
                <Sliders size={13} style={{ color: 'var(--primary)' }} />
                排序优先级:
              </label>

              <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                <span style={{ color: 'var(--c-amber)', fontWeight: 700, fontSize: '13px' }}>★</span>
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="1"
                  value={priority}
                  onChange={(e) => {
                    const val = e.target.value;
                    setPriority(val === '' ? '' : parseFloat(val) || 0);
                  }}
                  className="input-text"
                  style={{
                    width: '65px',
                    padding: '3px 6px',
                    fontSize: '12px',
                    fontWeight: 700,
                    textAlign: 'center',
                    color: 'var(--primary)',
                    background: 'var(--bg-input)'
                  }}
                />
                <span style={{ fontSize: '11px', color: 'var(--text-dim)' }}>分</span>
              </div>
            </div>

            <div style={{ display: 'flex', gap: '6px' }}>
              {QUICK_PRIORITIES.map(qp => (
                <button
                  key={qp.val}
                  type="button"
                  onClick={() => setPriority(qp.val)}
                  className={`btn ${priority === qp.val ? 'btn-primary' : 'btn-secondary'}`}
                  style={{ flex: 1, fontSize: '11px', padding: '4px 6px' }}
                >
                  {qp.label} ({qp.val})
                </button>
              ))}
            </div>
          </div>

          {/* 6. 方案标签 */}
          <div>
            <label className="input-label" style={{ marginBottom: '4px', fontSize: '11.5px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '4px' }}>
              <Tag size={13} style={{ color: 'var(--primary)' }} />
              方案标签:
            </label>

            {/* 已选标签列表 */}
            {tags.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginBottom: '6px' }}>
                {tags.map(t => (
                  <span key={t} className="badge badge-purple" style={{ fontSize: '10px', padding: '1px 6px', display: 'flex', alignItems: 'center', gap: '3px' }}>
                    #{t}
                    <X size={10} style={{ cursor: 'pointer' }} onClick={() => handleRemoveTag(t)} />
                  </span>
                ))}
              </div>
            )}

            {/* 标签快捷推荐 */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginBottom: '6px' }}>
              {SUGGESTED_TAGS.filter(st => !tags.includes(st)).map(st => (
                <button
                  key={st}
                  type="button"
                  onClick={() => handleAddTag(st)}
                  className="btn btn-ghost"
                  style={{ fontSize: '9.5px', padding: '1px 5px', border: '1px dashed var(--border-color)', height: '19px' }}
                >
                  +{st}
                </button>
              ))}
            </div>

            {/* 自定义输入标签 */}
            <div style={{ display: 'flex', gap: '5px' }}>
              <input
                type="text"
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddTag(tagInput);
                  }
                }}
                placeholder="输入自定义标签回车添加..."
                className="input-text"
                style={{ fontSize: '11px', padding: '4px 7px', flex: 1 }}
              />
              <button
                type="button"
                onClick={() => handleAddTag(tagInput)}
                className="btn btn-secondary"
                style={{ fontSize: '11px', padding: '4px 8px' }}
              >
                添加
              </button>
            </div>
          </div>

        </form>

        {/* 底部操作条 */}
        <div style={{
          padding: '11px 18px',
          borderTop: '1px solid var(--border-color)',
          background: 'var(--bg-subtle)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'flex-end',
          gap: '8px'
        }}>
          <button type="button" onClick={onClose} className="btn btn-secondary" style={{ fontSize: '12px', padding: '5px 12px' }}>
            取消
          </button>
          <button type="button" onClick={handleSubmit} className="btn btn-primary" style={{ fontSize: '12px', padding: '5px 16px', fontWeight: 700 }}>
            <Check size={14} />
            {initialPreset ? '保存修改' : '确认保存方案'}
          </button>
        </div>
      </div>
    </div>
  );
}
