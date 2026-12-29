export const FIXED_MIRRORS = [
  {
    url: 'https://hf-mirror.com',
    name: 'hf-mirror.com',
    stars: '★★★★★',
    badge: '推荐首选',
    label: '社区驱动首选 · 全API/断点续传',
    desc: '社区驱动的首选镜像，支持全API，高速，断点续传，兼容性最好。'
  },
  {
    url: 'https://huggingface.co',
    name: 'Hugging Face 官方原站',
    stars: '',
    badge: '海外官方',
    label: '官方原站 · 海外直连',
    desc: 'Hugging Face 官方原版端点，直连访问。'
  }
];

export const FIXED_URLS = new Set(FIXED_MIRRORS.map(m => m.url));

/** @param {string | undefined} url */
const normalizeMirror = url => (url || '').trim().replace(/\/+$/, '');

// 恢复旧任务时，未主动切换镜像就沿用原站点，不传入其他站点的临时令牌。
/**
 * @param {{restored?: boolean, endpoint?: string} | undefined} job
 * @param {string} selectedMirror
 * @param {string} savedMirror
 * @param {string} hfToken
 * @param {boolean} clearToken
 */
export function resumeOptions(job, selectedMirror, savedMirror, hfToken, clearToken) {
  const current = normalizeMirror(selectedMirror) || 'https://hf-mirror.com';
  const saved = normalizeMirror(savedMirror) || 'https://hf-mirror.com';
  const original = normalizeMirror(job?.endpoint);
  if (job?.restored && original && original !== current && current === saved) {
    return { endpoint: job.endpoint, ...(clearToken ? { token: '' } : {}) };
  }
  return { endpoint: current, token: clearToken ? '' : hfToken.trim() || undefined };
}
