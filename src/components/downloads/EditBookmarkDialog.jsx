import React from 'react';
import { X, Save, Image as ImageIcon } from 'lucide-react';

export default function EditBookmarkDialog({
  editingBookmark, onSaveBookmark, setEditingBookmark, addToast
}) {
  const handleSaveEditedBookmark = async (e) => {
    e.preventDefault();
    if (!editingBookmark) return;
    try {
      const cat = editingBookmark.category || 'chat';
      await onSaveBookmark({
        ...editingBookmark,
        name: (editingBookmark.name || '').trim() || editingBookmark.filename,
        description: (editingBookmark.description || '').trim(),
        category: cat,
        supportsVision: cat === 'chat' && Boolean(editingBookmark.supportsVision),
        mmprojFilename: cat === 'chat' ? (editingBookmark.mmprojFilename || '').trim() : ''
      });
      setEditingBookmark(null);
      addToast?.({ type: 'success', title: '已更新收藏', message: '模型分类与信息已保存' });
    } catch (err) {
      addToast?.({ type: 'error', title: '保存失败', message: err.message });
    }
  };

  return (
    <div style={{
      position: 'fixed',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      background: 'rgba(0,0,0,0.65)',
      backdropFilter: 'blur(6px)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      zIndex: 1100
    }}>
      <form
        onSubmit={handleSaveEditedBookmark}
        className="glass-panel"
        style={{
          width: '460px',
          maxWidth: '92vw',
          padding: '20px 22px',
          background: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          display: 'flex',
          flexDirection: 'column',
          gap: '12px'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <h3 style={{ fontSize: '15px', fontWeight: 700, margin: 0, color: 'var(--text-main)' }}>
            编辑收藏模型信息
          </h3>
          <button
            type="button"
            onClick={() => setEditingBookmark(null)}
            className="btn btn-ghost"
            style={{ padding: '4px' }}
          >
            <X size={16} />
          </button>
        </div>

        <div>
          <label className="input-label" style={{ fontSize: '11.5px' }}>展示名称:</label>
          <input
            type="text"
            value={editingBookmark.name || ''}
            onChange={(e) => setEditingBookmark({ ...editingBookmark, name: e.target.value })}
            className="input-text"
            style={{ fontSize: '12px', padding: '6px 8px' }}
          />
        </div>

        <div>
          <label className="input-label" style={{ fontSize: '11.5px' }}>模型分类:</label>
          <select
            value={editingBookmark.category || 'chat'}
            onChange={(e) => {
              const nextCat = e.target.value;
              setEditingBookmark({
                ...editingBookmark,
                category: nextCat,
                supportsVision: nextCat === 'chat' ? editingBookmark.supportsVision : false,
                mmprojFilename: nextCat === 'chat' ? editingBookmark.mmprojFilename : ''
              });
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

        {(editingBookmark.category || 'chat') === 'chat' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', padding: '10px', borderRadius: '6px', background: 'var(--bg-subtle)' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', cursor: 'pointer', color: 'var(--text-main)' }}>
              <input
                type="checkbox"
                checked={Boolean(editingBookmark.supportsVision)}
                onChange={(e) => setEditingBookmark({ ...editingBookmark, supportsVision: e.target.checked })}
                style={{ width: '15px', height: '15px', accentColor: 'var(--primary)' }}
              />
              <ImageIcon size={13} style={{ color: 'var(--c-llama-sky)' }} />
              <span>支持图像输入（多模态 VL）</span>
            </label>
            {editingBookmark.supportsVision && (
              <div>
                <label className="input-label" style={{ fontSize: '11px' }}>推荐配套投影文件名 (选填，如 mmproj-F16.gguf):</label>
                <input
                  type="text"
                  value={editingBookmark.mmprojFilename || ''}
                  onChange={(e) => setEditingBookmark({ ...editingBookmark, mmprojFilename: e.target.value })}
                  placeholder="mmproj-F16.gguf"
                  className="input-text"
                  style={{ fontSize: '11.5px', padding: '5px 8px', fontFamily: 'var(--font-mono)' }}
                />
              </div>
            )}
          </div>
        )}

        <div>
          <label className="input-label" style={{ fontSize: '11.5px' }}>描述备注:</label>
          <textarea
            rows={2}
            value={editingBookmark.description || ''}
            onChange={(e) => setEditingBookmark({ ...editingBookmark, description: e.target.value })}
            className="input-text"
            style={{ fontSize: '12px', padding: '6px 8px', resize: 'vertical' }}
          />
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '4px' }}>
          <button type="button" onClick={() => setEditingBookmark(null)} className="btn btn-secondary" style={{ fontSize: '12px' }}>
            取消
          </button>
          <button type="submit" className="btn btn-primary" style={{ fontSize: '12px' }}>
            <Save size={13} />
            保存修改
          </button>
        </div>
      </form>
    </div>
  );
}
