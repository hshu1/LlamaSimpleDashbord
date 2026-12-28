import React from 'react';
import {
  DownloadCloud, Bookmark, Zap, ExternalLink, Sparkles, Image as ImageIcon
} from 'lucide-react';
import MirrorSettings from './MirrorSettings.jsx';

export default function ImportPanel({
  parsed, addToast, onSaveBookmark, startDownload, settings, config, inputStr,
  setInputStr, customName, setCustomName, customDesc, setCustomDesc, customCategory,
  setCustomCategory, customSupportsVision, setCustomSupportsVision
}) {
  const handleQuickAdd = async (autoDownload = false) => {
    if (!parsed) {
      addToast?.({ type: 'warning', title: '解析失败', message: '请检查输入的 HuggingFace 链接或命令格式' });
      return;
    }

    try {
      const extraTags = [];
      if (customCategory === 'mmproj') extraTags.push('mmproj', '视觉投影');
      else if (customCategory === 'embedding') extraTags.push('Embedding');
      else if (customCategory === 'rerank') extraTags.push('Rerank');
      else if (customSupportsVision) extraTags.push('多模态');

      const bookmarkData = {
        name: customName.trim() || parsed.suggestedName,
        repoId: parsed.repoId,
        filename: parsed.filename,
        sourceUrl: inputStr.trim(),
        description: customDesc.trim() || '从 HuggingFace 导入的模型',
        tags: Array.from(new Set(['GGUF', parsed.repoId.split('/')[0], ...extraTags].filter(Boolean))),
        category: customCategory,
        supportsVision: customCategory === 'chat' && customSupportsVision,
        size: '未知'
      };

      await onSaveBookmark(bookmarkData);
      addToast?.({ type: 'success', title: '收藏成功', message: `模型 ${bookmarkData.name} 已添加至收藏夹` });

      if (autoDownload) startDownload(parsed);

      setInputStr('');
      setCustomName('');
      setCustomDesc('');
      setCustomCategory('chat');
      setCustomSupportsVision(false);
    } catch (e) {
      addToast?.({ type: 'error', title: '操作失败', message: e.message });
    }
  };

  return (
    <div style={{ flex: 1, overflowY: 'auto', padding: '18px 22px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '12px' }}>
        <div>
          <h3 style={{ fontSize: '15px', fontWeight: 700, margin: 0, color: 'var(--text-main)' }}>
            HuggingFace 模型快速解析与下载
          </h3>
          <p style={{ fontSize: '12px', color: 'var(--text-dim)', marginTop: '2px', lineHeight: '1.4' }}>
            直接粘贴 HuggingFace 下载命令（如 <code style={{ color: 'var(--c-llama-sky)', background: 'var(--bg-input)', padding: '2px 4px', borderRadius: '4px', fontFamily: 'var(--font-mono)' }}>hf download hf://...</code>）或网页链接。
          </p>
        </div>
        <a
          href="https://huggingface.co/models"
          target="_blank"
          rel="noreferrer"
          className="btn btn-ghost"
          style={{
            fontSize: '12px',
            padding: '5px 10px',
            borderRadius: '6px',
            textDecoration: 'none',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '5px',
            flexShrink: 0,
            border: '1px solid var(--border-color)'
          }}
          title="前往 HuggingFace 官网浏览可下载的模型"
        >
          <ExternalLink size={13} />
          HF 官网模型库
        </a>
      </div>

      {/* 智能大输入框 */}
      <div>
        <textarea
          rows={2}
          value={inputStr}
          onChange={(e) => setInputStr(e.target.value)}
          placeholder="例如: hf download hf://empero-ai/Qwen3.8-9B-GGUF/Qwen3.8-9B-Q4_K_M.gguf"
          className="input-text"
          style={{
            fontFamily: 'var(--font-mono)',
            fontSize: '12.5px',
            padding: '10px 12px',
            lineHeight: '1.45',
            resize: 'none'
          }}
        />
      </div>

      {/* HuggingFace 全局下载环境配置（可输入下拉镜像源 + Access Token） */}
      <MirrorSettings
        settings={settings}
        config={config}
      />

      {/* 解析成功预览卡片 */}
      {parsed ? (
        <div style={{
          padding: '12px 14px',
          borderRadius: '8px',
          background: 'var(--bg-input)',
          border: '1px solid var(--border-highlight)',
          display: 'flex',
          flexDirection: 'column',
          gap: '10px'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--c-llama-sky)', fontWeight: 700, fontSize: '12.5px' }}>
            <Sparkles size={14} />
            <span>已成功识别 HuggingFace 模型资源</span>
          </div>

          <div style={{
            fontSize: '11.5px',
            fontFamily: 'var(--font-mono)',
            display: 'grid',
            gridTemplateColumns: '1fr',
            gap: '3px',
            color: 'var(--text-muted)'
          }}>
            <div>仓库: <strong style={{ color: 'var(--c-llama-sky)' }}>{parsed.repoId}</strong></div>
            <div>文件: <strong style={{ color: '#a855f7' }}>{parsed.filename}</strong></div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div>
              <label className="input-label" style={{ fontSize: '11.5px' }}>自定义模型名称 (选填):</label>
              <input
                type="text"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                placeholder={parsed.suggestedName}
                className="input-text"
                style={{ fontSize: '12px', padding: '6px 8px' }}
              />
            </div>

            <div>
              <label className="input-label" style={{ fontSize: '11.5px' }}>自定义备注 (选填):</label>
              <input
                type="text"
                value={customDesc}
                onChange={(e) => setCustomDesc(e.target.value)}
                placeholder="例如: 日常对话 / 代码辅助"
                className="input-text"
                style={{ fontSize: '12px', padding: '6px 8px' }}
              />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', alignItems: 'end' }}>
            <div>
              <label className="input-label" style={{ fontSize: '11.5px' }}>模型分类:</label>
              <select
                value={customCategory}
                onChange={(e) => {
                  const next = e.target.value;
                  setCustomCategory(next);
                  if (next !== 'chat') setCustomSupportsVision(false);
                }}
                className="input-select"
                style={{ fontSize: '12px', padding: '6px 8px' }}
              >
                <option value="chat">主力模型（对话 / 推理）</option>
                <option value="embedding">向量嵌入（Embedding）</option>
                <option value="rerank">精排重排（Rerank）</option>
                <option value="mmproj">图像投影模型（mmproj）</option>
              </select>
            </div>

            <div style={{ paddingBottom: '6px' }}>
              {customCategory === 'chat' ? (
                <label style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  fontSize: '12px',
                  color: 'var(--text-main)',
                  cursor: 'pointer',
                  userSelect: 'none'
                }}>
                  <input
                    type="checkbox"
                    checked={customSupportsVision}
                    onChange={(e) => setCustomSupportsVision(e.target.checked)}
                    style={{ width: '15px', height: '15px', accentColor: 'var(--primary)' }}
                  />
                  <ImageIcon size={13} style={{ color: 'var(--c-llama-sky)' }} />
                  <span>支持图像输入（多模态 VL）</span>
                </label>
              ) : (
                <span style={{ fontSize: '11px', color: 'var(--text-dim)' }}>
                  {customCategory === 'mmproj' ? '视觉投影附件，供主力多模态模型挂载使用' : '专用 RAG 检索能力模型'}
                </span>
              )}
            </div>
          </div>

          {/* 操作按钮组 */}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '4px' }}>
            <button
              type="button"
              onClick={() => handleQuickAdd(false)}
              className="btn btn-secondary"
              style={{ fontSize: '12px', padding: '5px 12px' }}
            >
              <Bookmark size={13} />
              仅加入收藏
            </button>

            <button
              type="button"
              onClick={() => handleQuickAdd(true)}
              className="btn btn-primary"
              style={{ fontSize: '12px', padding: '5px 16px' }}
            >
              <DownloadCloud size={14} />
              收藏并立即下载
            </button>
          </div>
        </div>
      ) : (
        <div style={{
          padding: '20px',
          borderRadius: '8px',
          background: 'var(--bg-subtle)',
          border: '1px dashed var(--border-color)',
          textAlign: 'center',
          color: 'var(--text-dim)',
          fontSize: '12px'
        }}>
          <Zap size={24} style={{ opacity: 0.3, margin: '0 auto 6px' }} />
          <div>请在上方输入框中粘贴 HuggingFace 下载指令或文件 URL</div>
          <div style={{ fontSize: '11px', marginTop: '2px' }}>系统将自动提取参数并生成下载任务</div>
        </div>
      )}
    </div>
  );
}
