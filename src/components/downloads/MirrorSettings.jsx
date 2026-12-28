import React from 'react';
import { Plus, Trash2, Check, Save, Globe, ChevronDown } from 'lucide-react';
import { FIXED_MIRRORS } from './mirrors.js';

export default function MirrorSettings({
  config, settings
}) {
  const {
    selectedMirror, setSelectedMirror, customMirrors, clearToken, setClearToken,
    hfToken, setHfToken, isSavingHfConfig, mirrorDropdownRef, isMirrorDropdownOpen,
    setIsMirrorDropdownOpen, handleAddCurrentAsCustom, handleDeleteCustomMirror,
    handleSaveHfConfig
  } = settings;

  return (
    <div style={{
      padding: '12px 14px',
      borderRadius: '8px',
      background: 'var(--bg-subtle)',
      border: '1px solid var(--border-color)',
      display: 'flex',
      flexDirection: 'column',
      gap: '10px'
    }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 700, color: 'var(--text-main)' }}>
          <Globe size={14} style={{ color: 'var(--c-llama-sky)' }} />
          <span>HuggingFace 下载源与授权配置</span>
        </div>

        <button
          type="button"
          onClick={handleSaveHfConfig}
          disabled={isSavingHfConfig}
          className="btn btn-ghost"
          style={{
            padding: '2px 8px',
            fontSize: '11px',
            color: 'var(--c-llama-sky)',
            border: '1px solid rgba(14, 165, 233, 0.3)',
            background: 'rgba(14, 165, 233, 0.06)'
          }}
          title="将当前镜像源与 Token 保存为系统默认配置 (SQLite)"
        >
          <Save size={12} />
          {isSavingHfConfig ? '保存中...' : '保存为默认'}
        </button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 0.8fr', gap: '10px' }}>
        {/* 可输入/下拉切换的镜像加速源 Combobox */}
        <div ref={mirrorDropdownRef} style={{ position: 'relative' }}>
          <label className="input-label" style={{ fontSize: '11.5px', marginBottom: '3px', display: 'flex', justifyContent: 'space-between' }}>
            <span>下载源 / 镜像端点 (可输入或下拉选择):</span>
          </label>

          <div style={{ display: 'flex', alignItems: 'center', position: 'relative' }}>
            <input
              type="text"
              value={selectedMirror}
              onChange={(e) => setSelectedMirror(e.target.value)}
              onFocus={() => setIsMirrorDropdownOpen(true)}
              className="input-text"
              style={{
                fontSize: '12px',
                padding: '6px 28px 6px 8px',
                fontFamily: 'var(--font-mono)',
                width: '100%'
              }}
              placeholder="https://hf-mirror.com"
            />
            <button
              type="button"
              onClick={() => setIsMirrorDropdownOpen(prev => !prev)}
              style={{
                position: 'absolute',
                right: '4px',
                top: '50%',
                transform: 'translateY(-50%)',
                background: 'transparent',
                border: 'none',
                cursor: 'pointer',
                color: 'var(--text-dim)',
                padding: '4px',
                display: 'flex',
                alignItems: 'center'
              }}
              title="展开所有固定与已保存的下载源"
            >
              <ChevronDown size={14} style={{ transform: isMirrorDropdownOpen ? 'rotate(180deg)' : 'none', transition: 'transform 0.15s ease' }} />
            </button>
          </div>

          {/* 下拉面板 */}
          {isMirrorDropdownOpen && (
            <div style={{
              position: 'absolute',
              top: '100%',
              left: 0,
              right: 0,
              marginTop: '4px',
              background: 'var(--bg-card)',
              border: '1px solid var(--border-highlight)',
              borderRadius: '6px',
              boxShadow: '0 8px 24px rgba(0,0,0,0.3)',
              zIndex: 50,
              maxHeight: '220px',
              overflowY: 'auto',
              padding: '4px',
              display: 'flex',
              flexDirection: 'column',
              gap: '2px'
            }}>
              {/* 固定内置源 */}
              <div style={{ fontSize: '10.5px', color: 'var(--text-dim)', padding: '4px 6px', fontWeight: 700 }}>
                主流推荐与官方镜像 (点击切换):
              </div>
              {FIXED_MIRRORS.map(m => {
                const isSelected = selectedMirror === m.url;
                return (
                  <div
                    key={m.url}
                    onClick={() => {
                      setSelectedMirror(m.url);
                      setIsMirrorDropdownOpen(false);
                    }}
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      justifyContent: 'space-between',
                      padding: '7px 10px',
                      borderRadius: '6px',
                      cursor: 'pointer',
                      background: isSelected ? 'var(--primary)' : 'transparent',
                      color: isSelected ? '#FFFFFF' : 'var(--text-main)',
                      fontSize: '12px',
                      transition: 'background-color 0.15s ease'
                    }}
                    title={m.desc}
                  >
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', overflow: 'hidden', flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        <span style={{ fontWeight: 700, fontFamily: 'var(--font-mono)' }}>{m.name}</span>
                        {m.stars && (
                          <span style={{ fontSize: '10px', color: isSelected ? '#FEF08A' : '#EAB308', letterSpacing: '0.5px' }}>
                            {m.stars}
                          </span>
                        )}
                        {m.badge && (
                          <span style={{
                            fontSize: '9.5px',
                            padding: '1px 5px',
                            borderRadius: '3px',
                            background: isSelected ? 'rgba(255,255,255,0.2)' : 'var(--bg-input)',
                            color: isSelected ? '#FFFFFF' : 'var(--text-muted)',
                            border: isSelected ? '1px solid rgba(255,255,255,0.3)' : '1px solid var(--border-color)'
                          }}>
                            {m.badge}
                          </span>
                        )}
                      </div>
                      <span style={{ fontSize: '11px', opacity: isSelected ? 0.92 : 0.65, fontFamily: 'var(--font-mono)' }}>
                        {m.url}
                      </span>
                      <span style={{ fontSize: '10.5px', opacity: isSelected ? 0.85 : 0.6, lineHeight: '1.3' }}>
                        {m.desc}
                      </span>
                    </div>
                    {isSelected && <Check size={14} style={{ flexShrink: 0, marginLeft: '8px', marginTop: '2px' }} />}
                  </div>
                );
              })}

              {/* 自定义已保存源 */}
              {customMirrors.length > 0 && (
                <>
                  <div style={{ fontSize: '10.5px', color: 'var(--text-dim)', padding: '6px 6px 2px', fontWeight: 700, borderTop: '1px solid var(--border-subtle)', marginTop: '2px' }}>
                    自定义保存源 (可删除):
                  </div>
                  {customMirrors.map(m => {
                    const isSelected = selectedMirror === m;
                    return (
                      <div
                        key={m}
                        onClick={() => {
                          setSelectedMirror(m);
                          setIsMirrorDropdownOpen(false);
                        }}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          padding: '5px 8px',
                          borderRadius: '4px',
                          cursor: 'pointer',
                          background: isSelected ? 'var(--primary)' : 'transparent',
                          color: isSelected ? '#FFFFFF' : 'var(--text-main)',
                          fontSize: '11.5px',
                          fontFamily: 'var(--font-mono)'
                        }}
                      >
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '210px' }}>{m}</span>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                          {isSelected && <Check size={13} />}
                          <button
                            type="button"
                            onClick={(e) => handleDeleteCustomMirror(e, m)}
                            style={{
                              background: 'transparent',
                              border: 'none',
                              cursor: 'pointer',
                              color: isSelected ? '#FFFFFF' : 'var(--c-rose)',
                              padding: '2px',
                              display: 'flex',
                              alignItems: 'center',
                              opacity: 0.8
                            }}
                            title="删除此自定义下载源"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </>
              )}

              {/* 如果当前输入的 URL 不是列表中的任何一项，展示快捷添加按钮 */}
              {selectedMirror.trim() &&
               !FIXED_MIRRORS.some(f => f.url === selectedMirror.trim()) &&
               !customMirrors.includes(selectedMirror.trim()) && (
                <button
                  type="button"
                  onClick={handleAddCurrentAsCustom}
                  className="btn btn-ghost"
                  style={{
                    marginTop: '4px',
                    padding: '4px 8px',
                    fontSize: '11px',
                    color: 'var(--c-llama-sky)',
                    borderTop: '1px solid var(--border-subtle)',
                    justifyContent: 'center'
                  }}
                >
                  <Plus size={12} />
                  保存当前网址为常用源
                </button>
              )}
            </div>
          )}
        </div>

        <div>
          <label className="input-label" style={{ fontSize: '11.5px', marginBottom: '3px' }}>
            HF Access Token (访问受限/私有模型选填):
          </label>
          <input
            type="password"
            value={hfToken}
            disabled={clearToken}
            onChange={(e) => setHfToken(e.target.value)}
            className="input-text"
            style={{ fontSize: '12px', padding: '6px 8px' }}
            placeholder={config?.hasHfToken ? '留空保留已保存的凭据' : '输入当前镜像的 HF Token'}
          />
          {config?.hasHfToken && <label>
            <input type="checkbox" checked={clearToken} onChange={e => setClearToken(e.target.checked)} />
            保存时清除 {config.hfTokenOrigin} 的凭据
          </label>}
        </div>
      </div>
    </div>
  );
}
