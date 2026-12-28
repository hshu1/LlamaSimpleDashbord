import React from 'react';

export default function DeleteModelDialog({
  modelToDelete, onDeleteModel, addToast, setModelToDelete
}) {
  // 确认删除本地文件
  const handleConfirmDeleteModel = async () => {
    if (!modelToDelete) return;
    try {
      if (onDeleteModel) {
        await onDeleteModel(modelToDelete.filename);
        addToast?.({ type: 'success', title: '已删除模型', message: `模型文件 ${modelToDelete.filename} 已从磁盘删除` });
      }
      setModelToDelete(null);
    } catch (e) {
      addToast?.({ type: 'error', title: '删除失败', message: e.message });
    }
  };

  return (
    <div style={{
      position: 'fixed',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      background: 'rgba(0,0,0,0.7)',
      backdropFilter: 'blur(8px)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      zIndex: 1100
    }}>
      <div className="glass-panel" style={{ width: '420px', padding: '24px', animation: 'scaleUp 0.2s ease-out', background: 'var(--bg-card)' }}>
        <h3 style={{ fontSize: '17px', fontWeight: 800, color: 'var(--c-rose)', marginBottom: '12px' }}>
          确认从磁盘永久删除模型？
        </h3>
        <p style={{ fontSize: '13px', color: 'var(--text-muted)', lineHeight: '1.5', marginBottom: '16px' }}>
          即将从磁盘删除 GGUF 文件：<br />
          <strong style={{ color: 'var(--text-main)', wordBreak: 'break-all', fontFamily: 'var(--font-mono)', fontSize: '12.5px' }}>
            {modelToDelete.filename}
          </strong>
          <br />
          <span style={{ fontSize: '12px', color: 'var(--text-dim)' }}>占用空间: {modelToDelete.sizeFormatted}</span>
        </p>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
          <button onClick={() => setModelToDelete(null)} className="btn btn-secondary">
            取消
          </button>
          <button onClick={handleConfirmDeleteModel} className="btn btn-danger">
            确认删除
          </button>
        </div>
      </div>
    </div>
  );
}
