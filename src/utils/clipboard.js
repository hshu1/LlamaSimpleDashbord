export async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // 浏览器拒绝 Clipboard API 时，仍可尝试复制选区。
    }
  }

  const focused = document.activeElement;
  const field = document.createElement('textarea');
  field.value = text;
  field.readOnly = true;
  field.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none';
  document.body.appendChild(field);
  try {
    field.select();
    if (!document.execCommand?.('copy')) throw new Error('当前浏览器不允许访问剪贴板');
  } finally {
    field.remove();
    focused?.focus?.({ preventScroll: true });
  }
}
