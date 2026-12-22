import React, { useEffect, useRef, useState } from 'react';
import { defaultAlias, validateAlias } from '../utils/modelNames.js';

export default function RenameModelDialog({ model, models, current, onSave, onClose }) {
  const dialog = useRef(null);
  const [name, setName] = useState(model.customName || '');
  const [alias, setAlias] = useState(model.apiAlias || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const { filename } = model;
  const fallback = defaultAlias(filename);
  const invalid = validateAlias(filename, alias.trim(), models);
  const pending = current && current !== (alias.trim() || fallback);

  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);

  async function submit(event) {
    event.preventDefault();
    if (invalid || saving) return;
    setSaving(true);
    try {
      await onSave({ filename, customName: name.trim(), apiAlias: alias.trim() });
      onClose();
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby="rename-title" onCancel={e => { e.preventDefault(); if (!saving) onClose(); }}
      className="glass-panel" style={{ margin: 'auto', width: 'min(430px, 92vw)', padding: 24, color: 'var(--text-main)', background: 'var(--bg-card)' }}>
      <form onSubmit={submit} onChange={() => setError('')} style={{ display: 'grid', gap: 16, fontSize: 13 }}>
        <h3 id="rename-title">重命名模型</h3>
        <div style={{ color: 'var(--text-muted)', overflowWrap: 'anywhere' }}>原文件保持不变<br />{filename}</div>
        <label>显示名称
          <input autoFocus className="input-text" style={{ width: '100%', marginTop: 6 }} maxLength={128}
            placeholder={filename} value={name} onChange={e => setName(e.target.value)} />
        </label>
        <label>API 别名
          <input className="input-text" style={{ width: '100%', marginTop: 6 }} maxLength={128}
            placeholder={fallback} value={alias} onChange={e => setAlias(e.target.value)} />
        </label>
        <div style={{ fontSize: 12, lineHeight: 1.6, color: 'var(--text-muted)', overflowWrap: 'anywhere' }}>
          留空使用默认名称。修改 API 别名后，请同步更新外部客户端的 model 参数。
          {pending && <p>当前使用 <code>{current}</code>。新别名在模型服务重启后生效。</p>}
        </div>
        {(invalid || error) && <div role="alert" style={{ color: 'var(--c-rose)', overflowWrap: 'anywhere' }}>{invalid || error}</div>}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-ghost" disabled={saving} style={{ marginRight: 'auto' }}
            onClick={() => { setName(''); setAlias(''); setError(''); }}>恢复默认</button>
          <button type="button" className="btn btn-ghost" disabled={saving} onClick={onClose}>取消</button>
          <button className="btn btn-primary" disabled={saving || !!invalid}>{saving ? '保存中…' : '保存修改'}</button>
        </div>
      </form>
    </dialog>
  );
}
