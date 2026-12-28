export const BOOKMARK_CATEGORIES = [
  { id: 'ALL', label: '全部' },
  { id: 'chat', label: '主力模型' },
  { id: 'embedding', label: '向量嵌入' },
  { id: 'rerank', label: '精排重排' },
  { id: 'mmproj', label: '图像投影' }
];

export const CATEGORY_META = {
  chat: { label: '主力模型', badgeClass: 'badge-primary' },
  embedding: { label: '向量嵌入', badgeClass: 'badge-purple' },
  rerank: { label: '精排重排', badgeClass: 'badge-amber' },
  mmproj: { label: '图像投影', badgeClass: 'badge-emerald' }
};

export function inferBookmarkCategoryClient(item = {}) {
  if (item.category && CATEGORY_META[item.category]) return item.category;
  const filename = String(item.filename || '');
  const repoId = String(item.repoId || '');
  const tagsText = Array.isArray(item.tags) ? item.tags.join(' ') : '';
  const combined = `${filename} ${repoId} ${tagsText}`;
  if (/mmproj/i.test(filename) || /\bmmproj\b/i.test(tagsText)) return 'mmproj';
  if (/rerank/i.test(combined)) return 'rerank';
  if (/embed|bge/i.test(combined)) return 'embedding';
  return 'chat';
}

function isSubsequenceMatch(query, target) {
  let qi = 0;
  for (let ti = 0; ti < target.length && qi < query.length; ti++) {
    if (target[ti] === query[qi]) qi++;
  }
  return qi === query.length;
}

export function fuzzyMatchBookmark(bm, rawQuery) {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  const cat = inferBookmarkCategoryClient(bm);
  const catLabel = CATEGORY_META[cat]?.label || '';
  const visionText = bm.supportsVision ? '支持图像 视觉 多模态 vl vision image' : '';
  const mmprojText = cat === 'mmproj' ? '图像投影 视觉投影 多模态 mmproj vision' : '';
  const haystack = [
    bm.name || '',
    bm.repoId || '',
    bm.filename || '',
    bm.description || '',
    ...(Array.isArray(bm.tags) ? bm.tags : []),
    cat,
    catLabel,
    bm.mmprojFilename || '',
    visionText,
    mmprojText
  ].join(' ').toLowerCase();

  const tokens = q.split(/\s+/).filter(Boolean);
  return tokens.every(token => haystack.includes(token) || isSubsequenceMatch(token, haystack));
}
