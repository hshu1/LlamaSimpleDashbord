import React from 'react';
import { CheckCircle2, AlertCircle, Info, AlertTriangle, X } from 'lucide-react';

export default function ToastContainer({ toasts, removeToast }) {
  if (!toasts || toasts.length === 0) return null;

  // 最多显示最新的3条
  const displayToasts = toasts.slice(-3);

  return (
    <div style={{
      position: 'fixed',
      top: '20px',
      left: '50%',
      transform: 'translateX(-50%)',
      zIndex: 9999,
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      gap: '8px',
      width: '90%',
      maxWidth: '440px',
      pointerEvents: 'none'
    }}>
      {displayToasts.map((toast) => {
        let icon = <Info size={17} style={{ color: 'var(--primary)' }} />;
        let border = 'rgba(59, 130, 246, 0.4)';

        if (toast.type === 'success') {
          icon = <CheckCircle2 size={17} style={{ color: 'var(--c-emerald)' }} />;
          border = 'rgba(16, 185, 129, 0.4)';
        } else if (toast.type === 'error') {
          icon = <AlertCircle size={17} style={{ color: 'var(--c-rose)' }} />;
          border = 'rgba(239, 68, 68, 0.4)';
        } else if (toast.type === 'warning') {
          icon = <AlertTriangle size={17} style={{ color: 'var(--c-amber)' }} />;
          border = 'rgba(245, 158, 11, 0.4)';
        }

        return (
          <div
            key={toast.id}
            style={{
              pointerEvents: 'auto',
              width: '100%',
              boxSizing: 'border-box',
              background: 'var(--bg-card)',
              border: `1px solid ${border}`,
              backdropFilter: 'blur(20px)',
              padding: '10px 14px',
              borderRadius: '10px',
              boxShadow: '0 8px 30px rgba(0, 0, 0, 0.25), 0 2px 8px rgba(0, 0, 0, 0.1)',
              display: 'flex',
              alignItems: 'flex-start',
              gap: '10px',
              color: 'var(--text-main)',
              fontSize: '13.5px',
              lineHeight: '1.4',
              animation: 'toastSlideDown 0.22s cubic-bezier(0.16, 1, 0.3, 1)'
            }}
          >
            <div style={{ flexShrink: 0, marginTop: '2px' }}>{icon}</div>
            <div style={{ flex: 1, wordBreak: 'break-word' }}>
              {toast.title && <div style={{ fontWeight: 600, fontSize: '13px', marginBottom: '2px', color: 'var(--text-main)' }}>{toast.title}</div>}
              <div style={{ color: 'var(--text-muted)', fontSize: '12.5px' }}>{toast.message}</div>
            </div>
            <button
              onClick={() => removeToast(toast.id)}
              style={{
                background: 'transparent',
                border: 'none',
                color: 'var(--text-muted)',
                cursor: 'pointer',
                padding: '2px',
                display: 'flex',
                alignItems: 'center',
                opacity: 0.7,
                transition: 'opacity 0.15s ease'
              }}
              onMouseEnter={(e) => (e.currentTarget.style.opacity = '1')}
              onMouseLeave={(e) => (e.currentTarget.style.opacity = '0.7')}
              title="关闭提示"
            >
              <X size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
