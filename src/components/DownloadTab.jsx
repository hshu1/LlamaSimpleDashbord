import React, { useState, useEffect, useRef, useMemo } from 'react';
import RenameModelDialog from './RenameModelDialog.jsx';
import { modelAlias, runningAlias } from '../utils/modelNames.js';
import { copyText } from '../utils/clipboard.js';
import { 
  Pencil,
  DownloadCloud, 
  Bookmark, 
  Plus, 
  Trash2, 
  Play, 
  Pause,
  CheckCircle2, 
  AlertCircle, 
  Clock, 
  X, 
  Zap, 
  Copy, 
  ExternalLink,
  Sparkles,
  ArrowRight,
  Filter,
  RotateCcw,
  Check,
  Save,
  Key,
  Globe,
  Eye,
  EyeOff,
  AlertTriangle,
  HardDrive,
  Search,
  FolderOpen,
  RefreshCw,
  Layers,
  ChevronDown,
  Activity,
  Gauge,
  Image as ImageIcon
} from 'lucide-react';
import { parseHfCommand } from '../utils/hfParser.js';
import { formatDuration, formatTime } from '../utils/formatters.js';

const BOOKMARK_CATEGORIES = [
  { id: 'ALL', label: '全部' },
  { id: 'chat', label: '主力模型' },
  { id: 'embedding', label: '向量嵌入' },
  { id: 'rerank', label: '精排重排' },
  { id: 'mmproj', label: '图像投影' }
];

const CATEGORY_META = {
  chat: { label: '主力模型', badgeClass: 'badge-primary' },
  embedding: { label: '向量嵌入', badgeClass: 'badge-purple' },
  rerank: { label: '精排重排', badgeClass: 'badge-amber' },
  mmproj: { label: '图像投影', badgeClass: 'badge-emerald' }
};

function inferBookmarkCategoryClient(item = {}) {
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

function fuzzyMatchBookmark(bm, rawQuery) {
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

const FIXED_MIRRORS = [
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

const FIXED_URLS = new Set(FIXED_MIRRORS.map(m => m.url));

export default function DownloadModal({
  isOpen,
  onClose,
  config,
  models = [],
  bookmarks = [],
  downloadJobs = [],
  onStartDownload,
  onPauseDownload,
  onResumeDownload,
  onCancelDownload,
  onDeleteJob,
  onPauseAll,
  onResumeAll,
  onClearCompleted,
  onSaveBookmark,
  onDeleteBookmark,
  onResetBookmarks,
  onStartModel,
  onDeleteModel,
  onRefreshModels,
  onUpdateModelMeta,
  serverStatus,
  onOpenFolder,
  onSaveConfig,
  addToast
}) {
  const [activeTab, setActiveTab] = useState('import'); // 'import' | 'bookmarks' | 'local' | 'jobs'
  
  // 下载任务队列筛选状态 ('ALL' | 'DOWNLOADING' | 'PAUSED' | 'COMPLETED' | 'FAILED')
  const [jobsFilter, setJobsFilter] = useState('ALL');

  // 本地模型管理状态
  const [localSearch, setLocalSearch] = useState('');
  const [localFilter, setLocalFilter] = useState('ALL'); // 'ALL' | 'VISIBLE' | 'HIDDEN' | 'BROKEN'
  const [localCategoryFilter, setLocalCategoryFilter] = useState('ALL'); // ALL, chat, embedding, rerank, mmproj
  const [editingModel, setEditingModel] = useState(null);
  const [modelToDelete, setModelToDelete] = useState(null);

  // 快捷解析与下载状态
  const [inputStr, setInputStr] = useState('');
  const [customName, setCustomName] = useState('');
  const [customDesc, setCustomDesc] = useState('');
  const [customCategory, setCustomCategory] = useState('chat');
  const [customSupportsVision, setCustomSupportsVision] = useState(false);

  // 收藏夹筛选与编辑状态
  const [bookmarkFilter, setBookmarkFilter] = useState('ALL'); // ALL, DOWNLOADED, PENDING
  const [bookmarkCategoryFilter, setBookmarkCategoryFilter] = useState('ALL'); // ALL, chat, embedding, rerank, mmproj
  const [bookmarkVisionOnly, setBookmarkVisionOnly] = useState(false);
  const [bookmarkSearch, setBookmarkSearch] = useState('');
  const [editingBookmark, setEditingBookmark] = useState(null);

  // HuggingFace 下载镜像源与 Token
  const [selectedMirror, setSelectedMirror] = useState(config?.hfMirror || 'https://hf-mirror.com');
  const [customMirrors, setCustomMirrors] = useState(
    (config?.customMirrors || []).filter(m => !FIXED_URLS.has(m))
  );
  const [isMirrorDropdownOpen, setIsMirrorDropdownOpen] = useState(false);
  const mirrorDropdownRef = useRef(null);

  const [hfToken, setHfToken] = useState('');
  const [isSavingHfConfig, setIsSavingHfConfig] = useState(false);
  const savedMirror = config?.hfMirror || 'https://hf-mirror.com';
  const [clearToken, setClearToken] = useState(false);
  const savedCustomMirrors = JSON.stringify(config?.customMirrors || []);

  useEffect(() => {
    setSelectedMirror(savedMirror);
  }, [savedMirror]);

  useEffect(() => {
    setHfToken('');
    setClearToken(false);
  }, [selectedMirror]);

  useEffect(() => {
    setCustomMirrors(JSON.parse(savedCustomMirrors).filter(m => !FIXED_URLS.has(m)));
  }, [savedCustomMirrors]);

  // 点击外部收起下拉框
  useEffect(() => {
    function handleClickOutside(event) {
      if (mirrorDropdownRef.current && !mirrorDropdownRef.current.contains(event.target)) {
        setIsMirrorDropdownOpen(false);
      }
    }
    if (isMirrorDropdownOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }
  }, [isMirrorDropdownOpen]);

  // 即时解析结果
  const parsed = parseHfCommand(inputStr);

  useEffect(() => {
    if (!parsed) return;
    const guessedCat = inferBookmarkCategoryClient({ repoId: parsed.repoId, filename: parsed.filename });
    setCustomCategory(guessedCat);
    setCustomSupportsVision(
      guessedCat === 'chat' && /(?:^|[-_./])(vl|vision|qwen3\.5)(?:$|[-_./])/i.test(`${parsed.repoId}/${parsed.filename}`)
    );
  }, [parsed?.repoId, parsed?.filename]);

  // 本地已下载文件名集合，用于判断收藏的模型是否已就绪
  const localFilenames = new Set(models.map(m => m.filename.toLowerCase()));
  const localBasenames = new Set(models.map(m => m.filename.replace(/\\/g, '/').split('/').pop().toLowerCase()));

  // 活跃下载中任务数量
  const activeDownloadingCount = downloadJobs.filter(j => j.status === 'downloading').length;

  // 本地模型分类统计
  const visibleModelsCount = models.filter(m => !m.isHidden).length;
  const hiddenModelsCount = models.filter(m => m.isHidden).length;
  const brokenModelsCount = models.filter(m => m.isBroken).length;

  useEffect(() => {
    if (brokenModelsCount === 0) setLocalFilter(filter => filter === 'BROKEN' ? 'ALL' : filter);
  }, [brokenModelsCount]);

  const hasRestored = downloadJobs.some(job => job.restored && job.status === 'paused');
  useEffect(() => {
    if (isOpen && hasRestored) {
      setActiveTab('jobs');
      setJobsFilter('ALL');
    }
  }, [isOpen, hasRestored]);

  const normalizeMirror = url => (url || '').trim().replace(/\/+$/, '');

  const resumeWithCurrentSettings = jobId => {
    const job = downloadJobs.find(item => item.id === jobId);
    const currentMirror = normalizeMirror(selectedMirror) || 'https://hf-mirror.com';
    const defaultMirror = normalizeMirror(savedMirror) || 'https://hf-mirror.com';
    const jobEndpoint = normalizeMirror(job?.endpoint);
    const mirrorChanged = currentMirror !== defaultMirror;
    if (job?.restored && jobEndpoint && jobEndpoint !== currentMirror && !mirrorChanged) {
      return onResumeDownload?.(jobId, {
        endpoint: job.endpoint,
        ...(clearToken ? { token: '' } : {})
      });
    }
    return onResumeDownload?.(jobId, {
      endpoint: currentMirror,
      token: clearToken ? '' : hfToken.trim() || undefined
    });
  };

  // 保存 HF 默认下载配置到 SQLite
  const handleSaveHfConfig = async () => {
    setIsSavingHfConfig(true);
    try {
      const cleanMirror = selectedMirror.trim() || 'https://hf-mirror.com';
      const isFixed = FIXED_URLS.has(cleanMirror);
      let nextCustomMirrors = [...customMirrors];
      if (!isFixed && !nextCustomMirrors.includes(cleanMirror)) {
        nextCustomMirrors.push(cleanMirror);
        setCustomMirrors(nextCustomMirrors);
      }

      if (onSaveConfig) {
        const fullMirrors = Array.from(new Set([...FIXED_MIRRORS.map(f => f.url), ...nextCustomMirrors]));
        await onSaveConfig({
          hfMirror: cleanMirror,
          customMirrors: fullMirrors,
          hfToken: clearToken ? '' : hfToken.trim() || undefined
        });
        setHfToken('');
        setClearToken(false);
        addToast?.({ type: 'success', title: '配置已保存', message: 'HuggingFace 镜像源与 Token 已持久化保存到系统配置' });
      }
    } catch (e) {
      addToast?.({ type: 'error', title: '保存失败', message: e.message });
    } finally {
      setIsSavingHfConfig(false);
    }
  };

  // 删除自定义保存的镜像源
  const handleDeleteCustomMirror = async (e, mirrorUrl) => {
    e.stopPropagation();
    const nextList = customMirrors.filter(m => m !== mirrorUrl);
    setCustomMirrors(nextList);
    
    let nextSelected = selectedMirror;
    if (selectedMirror === mirrorUrl) {
      nextSelected = 'https://hf-mirror.com';
      setSelectedMirror(nextSelected);
    }

    try {
      if (onSaveConfig) {
        const fullMirrors = Array.from(new Set([...FIXED_MIRRORS.map(f => f.url), ...nextList]));
        await onSaveConfig({
          customMirrors: fullMirrors,
          hfMirror: nextSelected
        });
      }
      addToast?.({ type: 'info', title: '已移除下载源', message: `已从保存列表中移除 ${mirrorUrl}` });
    } catch (err) {
      addToast?.({ type: 'error', title: '删除失败', message: err.message });
    }
  };

  // 添加当前输入的网址为自定义镜像源
  const handleAddCurrentAsCustom = async () => {
    const clean = selectedMirror.trim();
    if (!clean) return;
    const isFixed = FIXED_URLS.has(clean);
    if (isFixed || customMirrors.includes(clean)) {
      addToast?.({ type: 'info', title: '提示', message: '该下载源已存在于列表中' });
      return;
    }
    const nextList = [...customMirrors, clean];
    setCustomMirrors(nextList);
    try {
      if (onSaveConfig) {
        const fullMirrors = Array.from(new Set([...FIXED_MIRRORS.map(f => f.url), ...nextList]));
        await onSaveConfig({
          customMirrors: fullMirrors,
          hfMirror: clean
        });
      }
      addToast?.({ type: 'success', title: '已保存', message: `已将 ${clean} 添加为常用下载源` });
    } catch (e) {
      addToast?.({ type: 'error', title: '保存失败', message: e.message });
    }
  };

  // 切换模型隐藏状态
  const handleToggleHide = async (model) => {
    const nextHidden = !model.isHidden;
    try {
      if (onUpdateModelMeta) {
        await onUpdateModelMeta({
          filename: model.filename,
          isHidden: nextHidden
        });
      }
    } catch (e) {
      addToast?.({ type: 'error', title: '操作失败', message: e.message });
    }
  };

  // 切换模型失效状态标记
  const handleToggleBroken = async (model) => {
    const nextBroken = !model.isBroken;
    try {
      if (onUpdateModelMeta) {
        await onUpdateModelMeta({
          filename: model.filename,
          isBroken: nextBroken
        });
      }
    } catch (e) {
      addToast?.({ type: 'error', title: '操作失败', message: e.message });
    }
  };

  // 复制文件路径
  const handleCopyPath = async (pathStr, label = '完整路径') => {
    try {
      await copyText(pathStr);
      addToast?.({ type: 'success', title: '已复制', message: label + '已复制到剪贴板' });
    } catch (e) {
      addToast?.({ type: 'error', title: '复制失败', message: e.message });
    }
  };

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

      if (autoDownload) {
        onStartDownload({
          repoId: parsed.repoId,
          filename: parsed.filename,
          endpoint: selectedMirror,
          token: clearToken ? '' : hfToken.trim() || undefined
        });
        setActiveTab('jobs'); // 自动切换到实时下载页查看进度
      }

      setInputStr('');
      setCustomName('');
      setCustomDesc('');
      setCustomCategory('chat');
      setCustomSupportsVision(false);
    } catch (e) {
      addToast?.({ type: 'error', title: '操作失败', message: e.message });
    }
  };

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

  const handleDownloadBookmark = (bm) => {
    onStartDownload({
      repoId: bm.repoId,
      filename: bm.filename,
      endpoint: selectedMirror,
      token: clearToken ? '' : hfToken.trim() || undefined
    });
    setActiveTab('jobs'); // 自动跳转至下载进度页
  };

  const handleCopyCommand = async (bm) => {
    const cmd = `hf download hf://${bm.repoId}/${bm.filename}`;
    try {
      await copyText(cmd);
      addToast?.({ type: 'success', title: '已复制命令', message: cmd });
    } catch (e) {
      addToast?.({ type: 'error', title: '复制失败', message: e.message });
    }
  };

  const handleResetDefaultBookmarks = async () => {
    if (!window.confirm('确定要将收藏夹重置为出厂默认的推荐模型列表 (JSON 模板) 吗？')) {
      return;
    }
    try {
      if (onResetBookmarks) {
        await onResetBookmarks();
      }
    } catch (e) {
      addToast?.({ type: 'error', title: '重置失败', message: e.message });
    }
  };

  // 推断本地模型分类（与收藏库保持一致：chat / embedding / rerank / mmproj）
  const inferLocalModelCategory = (m) => {
    if (m?.isMmprojModel || m?.ggufMeta?.architecture === 'clip' || /mmproj/i.test(m?.filename || '')) return 'mmproj';
    if (m?.isRerankModel || m?.launchParams?.reranking || /rerank/i.test(m?.filename || '')) return 'rerank';
    if (m?.isEmbeddingModel || m?.launchParams?.embeddings || /embed|bge/i.test(m?.filename || '')) return 'embedding';
    return 'chat';
  };

  const normalizedLocalModels = useMemo(() => models.map(m => ({
    ...m,
    category: inferLocalModelCategory(m)
  })), [models]);

  const localCategoryCounts = useMemo(() => {
    const counts = { ALL: normalizedLocalModels.length, chat: 0, embedding: 0, rerank: 0, mmproj: 0 };
    for (const m of normalizedLocalModels) {
      if (counts[m.category] !== undefined) counts[m.category]++;
    }
    return counts;
  }, [normalizedLocalModels]);

  // 过滤本地模型
  const filteredLocalModels = normalizedLocalModels.filter((m) => {
    if (localFilter === 'VISIBLE' && m.isHidden) return false;
    if (localFilter === 'HIDDEN' && !m.isHidden) return false;
    if (localFilter === 'BROKEN' && !m.isBroken) return false;
    if (localCategoryFilter !== 'ALL' && m.category !== localCategoryFilter) return false;

    if (localSearch) {
      const q = localSearch.toLowerCase();
      const matchFilename = m.filename.toLowerCase().includes(q);
      const matchCustom = (m.customName || '').toLowerCase().includes(q) || (m.defaultName || '').toLowerCase().includes(q);
      const matchQuant = (m.quant || '').toLowerCase().includes(q);
      const matchFamily = (m.family || '').toLowerCase().includes(q);
      const matchCat = (CATEGORY_META[m.category]?.label || '').toLowerCase().includes(q);
      if (!matchFilename && !modelAlias(m).toLowerCase().includes(q) && !matchCustom && !matchQuant && !matchFamily && !matchCat) return false;
    }
    return true;
  });

  // 过滤收藏夹（分类 + 支持图像 + 下载状态 + 模糊搜索）
  const normalizedBookmarks = useMemo(() => bookmarks.map(bm => ({
    ...bm,
    category: inferBookmarkCategoryClient(bm),
    supportsVision: inferBookmarkCategoryClient(bm) === 'chat' && Boolean(bm.supportsVision)
  })), [bookmarks]);

  const bookmarkCategoryCounts = useMemo(() => {
    const counts = { ALL: normalizedBookmarks.length, chat: 0, embedding: 0, rerank: 0, mmproj: 0, vision: 0 };
    for (const bm of normalizedBookmarks) {
      if (counts[bm.category] !== undefined) counts[bm.category]++;
      if (bm.supportsVision) counts.vision++;
    }
    return counts;
  }, [normalizedBookmarks]);

  const filteredBookmarks = normalizedBookmarks.filter((bm) => {
    const isDownloaded = localFilenames.has(bm.filename.toLowerCase()) || localBasenames.has(bm.filename.toLowerCase());
    if (bookmarkFilter === 'DOWNLOADED' && !isDownloaded) return false;
    if (bookmarkFilter === 'PENDING' && isDownloaded) return false;
    if (bookmarkCategoryFilter !== 'ALL' && bm.category !== bookmarkCategoryFilter) return false;
    if (bookmarkVisionOnly && !bm.supportsVision) return false;
    if (bookmarkSearch.trim() && !fuzzyMatchBookmark(bm, bookmarkSearch)) return false;
    return true;
  });

  const downloadedBookmarksCount = normalizedBookmarks.filter(bm =>
    localFilenames.has(bm.filename.toLowerCase()) || localBasenames.has(bm.filename.toLowerCase())
  ).length;
  const pendingBookmarksCount = normalizedBookmarks.length - downloadedBookmarksCount;

  // 迅雷风格下载队列指标统计
  const downloadingCount = downloadJobs.filter(j => j.status === 'downloading').length;
  const pausedCount = downloadJobs.filter(j => j.status === 'paused').length;
  const completedCount = downloadJobs.filter(j => j.status === 'completed').length;
  const failedCount = downloadJobs.filter(j => j.status === 'failed' || j.status === 'cancelled').length;

  // 实时全局总下行速率聚合计算
  const totalSpeedFormatted = useMemo(() => {
    let totalBytesPerSec = 0;
    for (const job of downloadJobs) {
      if (job.status === 'downloading' && job.speed) {
        const match = job.speed.match(/([\d.]+)\s*(B|KB|MB|GB)\/s/i);
        if (match) {
          const val = parseFloat(match[1]);
          const unit = match[2].toUpperCase();
          if (unit === 'B') totalBytesPerSec += val;
          else if (unit === 'KB') totalBytesPerSec += val * 1024;
          else if (unit === 'MB') totalBytesPerSec += val * 1024 * 1024;
          else if (unit === 'GB') totalBytesPerSec += val * 1024 * 1024 * 1024;
        }
      }
    }
    if (totalBytesPerSec <= 0) return '0.00 B/s';
    if (totalBytesPerSec < 1024) return `${totalBytesPerSec.toFixed(1)} B/s`;
    if (totalBytesPerSec < 1024 * 1024) return `${(totalBytesPerSec / 1024).toFixed(1)} KB/s`;
    return `${(totalBytesPerSec / (1024 * 1024)).toFixed(2)} MB/s`;
  }, [downloadJobs]);

  // 根据当前筛选标签过滤任务
  const filteredDownloadJobs = downloadJobs.filter((job) => {
    if (jobsFilter === 'DOWNLOADING') return job.status === 'downloading';
    if (jobsFilter === 'PAUSED') return job.status === 'paused';
    if (jobsFilter === 'COMPLETED') return job.status === 'completed';
    if (jobsFilter === 'FAILED') return job.status === 'failed' || job.status === 'cancelled';
    return true;
  });

  // 关闭时仅隐藏不卸载，保留已填写的链接、镜像源、Token 等表单状态
  return (
    <div style={{
      position: 'fixed',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: 'rgba(0,0,0,0.65)',
      backdropFilter: 'blur(8px)',
      zIndex: 1000,
      display: isOpen ? 'flex' : 'none',
      justifyContent: 'center',
      alignItems: 'center',
      padding: '20px'
    }}>
      {/* 严格固定尺寸的模态框外框（整体扩大 20%: 1060x710） */}
      <div className="glass-panel" style={{
        width: '1060px',
        maxWidth: '95vw',
        height: '710px',
        maxHeight: '92vh',
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        boxShadow: '0 20px 50px rgba(0,0,0,0.4)',
        border: '1px solid var(--border-color)',
        background: 'var(--bg-card)'
      }}>
        {/* 顶部标题栏 */}
        <div style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          padding: '14px 20px',
          borderBottom: '1px solid var(--border-color)',
          background: 'var(--bg-card)'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <DownloadCloud size={18} style={{ color: 'var(--c-llama-sky)' }} />
            <h2 style={{ fontSize: '16px', fontWeight: 700, margin: 0, color: 'var(--text-main)' }}>
              模型下载与管理中心
            </h2>
          </div>
          <button 
            onClick={onClose} 
            className="btn btn-ghost" 
            style={{ padding: '4px 8px', fontSize: '16px', lineHeight: 1 }}
            title="关闭窗口"
          >
            <X size={18} />
          </button>
        </div>

        {/* 主体分栏：左侧导航 + 右侧内容面板 */}
        <div style={{ display: 'flex', flex: 1, overflow: 'hidden' }}>
          {/* 左侧侧边栏 */}
          <div style={{
            width: '210px',
            minWidth: '210px',
            background: 'var(--bg-subtle)',
            borderRight: '1px solid var(--border-color)',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            padding: '12px'
          }}>
            {/* Tab 导航项 */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <button
                type="button"
                onClick={() => setActiveTab('import')}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  padding: '10px 12px',
                  borderRadius: '6px',
                  border: 'none',
                  cursor: 'pointer',
                  fontSize: '13px',
                  fontWeight: activeTab === 'import' ? 600 : 500,
                  background: activeTab === 'import' ? 'var(--primary)' : 'transparent',
                  color: activeTab === 'import' ? '#FFFFFF' : 'var(--text-muted)',
                  textAlign: 'left',
                  transition: 'all 0.15s ease'
                }}
              >
                <Zap size={16} />
                <span>快捷解析与下载</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('bookmarks')}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  padding: '10px 12px',
                  borderRadius: '6px',
                  border: 'none',
                  cursor: 'pointer',
                  fontSize: '13px',
                  fontWeight: activeTab === 'bookmarks' ? 600 : 500,
                  background: activeTab === 'bookmarks' ? 'var(--primary)' : 'transparent',
                  color: activeTab === 'bookmarks' ? '#FFFFFF' : 'var(--text-muted)',
                  textAlign: 'left',
                  transition: 'all 0.15s ease'
                }}
              >
                <Bookmark size={16} />
                <span style={{ flex: 1 }}>模型收藏库</span>
                <span 
                  className="badge badge-neutral" 
                  style={{ 
                    fontSize: '10px', 
                    color: activeTab === 'bookmarks' ? '#FFFFFF' : 'var(--text-dim)',
                    borderColor: activeTab === 'bookmarks' ? 'rgba(255,255,255,0.4)' : 'var(--border-color)' 
                  }}
                >
                  {bookmarks.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('local')}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  padding: '10px 12px',
                  borderRadius: '6px',
                  border: 'none',
                  cursor: 'pointer',
                  fontSize: '13px',
                  fontWeight: activeTab === 'local' ? 600 : 500,
                  background: activeTab === 'local' ? 'var(--primary)' : 'transparent',
                  color: activeTab === 'local' ? '#FFFFFF' : 'var(--text-muted)',
                  textAlign: 'left',
                  transition: 'all 0.15s ease'
                }}
              >
                <HardDrive size={16} />
                <span style={{ flex: 1 }}>本地已有模型</span>
                <span 
                  className="badge badge-neutral" 
                  style={{ 
                    fontSize: '10px', 
                    color: activeTab === 'local' ? '#FFFFFF' : 'var(--text-dim)',
                    borderColor: activeTab === 'local' ? 'rgba(255,255,255,0.4)' : 'var(--border-color)' 
                  }}
                >
                  {models.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('jobs')}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  padding: '10px 12px',
                  borderRadius: '6px',
                  border: 'none',
                  cursor: 'pointer',
                  fontSize: '13px',
                  fontWeight: activeTab === 'jobs' ? 600 : 500,
                  background: activeTab === 'jobs' ? 'var(--primary)' : 'transparent',
                  color: activeTab === 'jobs' ? '#FFFFFF' : 'var(--text-muted)',
                  textAlign: 'left',
                  transition: 'all 0.15s ease'
                }}
              >
                <DownloadCloud size={16} />
                <span style={{ flex: 1 }}>实时下载任务</span>
                {downloadingCount > 0 ? (
                  <span className="badge badge-amber" style={{ fontSize: '10px', display: 'flex', alignItems: 'center', gap: '3px' }}>
                    <Activity size={10} style={{ animation: 'pulse 1s infinite' }} />
                    {downloadingCount}
                  </span>
                ) : pausedCount > 0 ? (
                  <span className="badge badge-neutral" style={{ fontSize: '10px' }}>
                    暂停:{pausedCount}
                  </span>
                ) : downloadJobs.length > 0 ? (
                  <span 
                    className="badge badge-neutral" 
                    style={{ 
                      fontSize: '10px', 
                      color: activeTab === 'jobs' ? '#FFFFFF' : 'var(--text-dim)',
                      borderColor: activeTab === 'jobs' ? 'rgba(255,255,255,0.4)' : 'var(--border-color)' 
                    }}
                  >
                    {downloadJobs.length}
                  </span>
                ) : null}
              </button>
            </div>

            {/* 侧边栏底部状态指示 */}
            <div style={{
              padding: '10px 12px',
              background: 'var(--bg-card)',
              borderRadius: '6px',
              border: '1px solid var(--border-color)',
              display: 'flex',
              flexDirection: 'column',
              gap: '4px'
            }}>
              <div style={{ fontSize: '11px', color: 'var(--text-dim)', fontWeight: 600 }}>模型管理概览</div>
              <div style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
                正常显示: <strong style={{ color: 'var(--c-emerald)' }}>{visibleModelsCount}</strong> · 隐藏: <strong style={{ color: 'var(--text-dim)' }}>{hiddenModelsCount}</strong>
              </div>
              <div style={{ fontSize: '11px', color: 'var(--text-muted)', wordBreak: 'break-all', lineHeight: '1.35', marginTop: '2px' }}>
                下载源: <strong style={{ color: 'var(--c-llama-sky)', fontFamily: 'var(--font-mono)' }}>
                  {selectedMirror || 'https://hf-mirror.com'}
                </strong>
              </div>
            </div>
          </div>

          {/* 右侧主工作区 */}
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', background: 'var(--bg-card)' }}>
            
            {/* 1. 快捷解析与下载面板 */}
            {activeTab === 'import' && (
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
            )}

            {/* 2. 模型收藏库面板 */}
            {activeTab === 'bookmarks' && (
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
                {/* 顶部控制栏：标题 + 搜索框 + 本地状态 */}
                <div style={{
                  padding: '12px 20px 10px',
                  borderBottom: '1px solid var(--border-color)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px'
                }}>
                  <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '10px'
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <h3 style={{ fontSize: '14px', fontWeight: 700, margin: 0, color: 'var(--text-main)' }}>
                        推荐与收藏模型 ({filteredBookmarks.length}/{bookmarks.length})
                      </h3>
                      <button
                        type="button"
                        onClick={handleResetDefaultBookmarks}
                        className="btn btn-ghost"
                        style={{
                          padding: '2px 8px',
                          fontSize: '11.5px',
                          color: 'var(--text-muted)'
                        }}
                        title="重置为出厂默认的推荐模型清单 (bookmarks.default.json)"
                      >
                        <RotateCcw size={12} />
                        恢复默认推荐
                      </button>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      {/* 模糊搜索框 */}
                      <div style={{ position: 'relative', width: '230px' }}>
                        <Search
                          size={13}
                          style={{
                            position: 'absolute',
                            left: '9px',
                            top: '50%',
                            transform: 'translateY(-50%)',
                            color: 'var(--text-dim)',
                            pointerEvents: 'none'
                          }}
                        />
                        <input
                          type="text"
                          value={bookmarkSearch}
                          onChange={(e) => setBookmarkSearch(e.target.value)}
                          placeholder="模糊搜索名称/仓库/标签/视觉..."
                          className="input-text"
                          style={{
                            fontSize: '11.5px',
                            padding: '4px 24px 4px 27px',
                            width: '100%'
                          }}
                        />
                        {bookmarkSearch && (
                          <button
                            type="button"
                            onClick={() => setBookmarkSearch('')}
                            style={{
                              position: 'absolute',
                              right: '6px',
                              top: '50%',
                              transform: 'translateY(-50%)',
                              background: 'none',
                              border: 'none',
                              cursor: 'pointer',
                              color: 'var(--text-dim)',
                              padding: '2px',
                              display: 'flex'
                            }}
                            title="清空搜索"
                          >
                            <X size={12} />
                          </button>
                        )}
                      </div>

                      {/* 本地状态筛选 */}
                      <div style={{ display: 'flex', gap: '4px' }}>
                        <button
                          onClick={() => setBookmarkFilter('ALL')}
                          className={`btn ${bookmarkFilter === 'ALL' ? 'btn-primary' : 'btn-ghost'}`}
                          style={{ padding: '3px 9px', fontSize: '11.5px' }}
                        >
                          全部 ({bookmarks.length})
                        </button>
                        <button
                          onClick={() => setBookmarkFilter('DOWNLOADED')}
                          className={`btn ${bookmarkFilter === 'DOWNLOADED' ? 'btn-primary' : 'btn-ghost'}`}
                          style={{ padding: '3px 9px', fontSize: '11.5px' }}
                        >
                          已在本地 ✅ ({downloadedBookmarksCount})
                        </button>
                        <button
                          onClick={() => setBookmarkFilter('PENDING')}
                          className={`btn ${bookmarkFilter === 'PENDING' ? 'btn-primary' : 'btn-ghost'}`}
                          style={{ padding: '3px 9px', fontSize: '11.5px' }}
                        >
                          未下载 ⬇️ ({pendingBookmarksCount})
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* 平铺分类筛选栏（无二级折叠） */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                    {BOOKMARK_CATEGORIES.map((cat) => {
                      const active = bookmarkCategoryFilter === cat.id;
                      const count = bookmarkCategoryCounts[cat.id] ?? 0;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => {
                            setBookmarkCategoryFilter(cat.id);
                            if (cat.id !== 'ALL' && cat.id !== 'chat') {
                              setBookmarkVisionOnly(false);
                            }
                          }}
                          className={`btn ${active ? 'btn-primary' : 'btn-secondary'}`}
                          style={{
                            padding: '3px 10px',
                            fontSize: '11.5px',
                            borderRadius: '999px'
                          }}
                        >
                          {cat.label} ({count})
                        </button>
                      );
                    })}

                    <span style={{ width: '1px', height: '16px', background: 'var(--border-color)', margin: '0 2px' }} />

                    {/* 平铺视觉能力筛选开关 */}
                    <button
                      type="button"
                      onClick={() => {
                        const next = !bookmarkVisionOnly;
                        setBookmarkVisionOnly(next);
                        if (next && bookmarkCategoryFilter !== 'ALL' && bookmarkCategoryFilter !== 'chat') {
                          setBookmarkCategoryFilter('chat');
                        }
                      }}
                      className={`btn ${bookmarkVisionOnly ? 'btn-primary' : 'btn-ghost'}`}
                      style={{
                        padding: '3px 10px',
                        fontSize: '11.5px',
                        borderRadius: '999px',
                        border: bookmarkVisionOnly ? '1px solid var(--primary)' : '1px dashed var(--border-color)'
                      }}
                      title="仅显示支持图像输入的多模态主力模型"
                    >
                      <ImageIcon size={12} />
                      仅看支持图像 ({bookmarkCategoryCounts.vision})
                    </button>
                  </div>
                </div>

                {/* 卡片网格列表 */}
                <div style={{
                  flex: 1,
                  overflowY: 'auto',
                  padding: '16px 20px',
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
                  gap: '12px',
                  alignContent: 'start'
                }}>
                  {filteredBookmarks.length === 0 ? (
                    <div style={{ gridColumn: '1 / -1', textAlign: 'center', padding: '40px 20px', color: 'var(--text-muted)' }}>
                      <Bookmark size={32} style={{ opacity: 0.2, margin: '0 auto 8px' }} />
                      <p style={{ fontSize: '13px' }}>当前筛选或搜索条件下暂无模型</p>
                    </div>
                  ) : (
                    filteredBookmarks.map((bm) => {
                      const isDownloaded = localFilenames.has(bm.filename.toLowerCase()) || localBasenames.has(bm.filename.toLowerCase());
                      const catMeta = CATEGORY_META[bm.category] || CATEGORY_META.chat;
                      const isMmproj = bm.category === 'mmproj';
                      const companionReady = Boolean(
                        bm.mmprojFilename &&
                        (localFilenames.has(bm.mmprojFilename.toLowerCase()) || localBasenames.has(bm.mmprojFilename.toLowerCase()))
                      );

                      return (
                        <div
                          key={bm.id}
                          style={{
                            padding: '13px',
                            borderRadius: '8px',
                            background: 'var(--bg-input)',
                            border: '1px solid var(--border-color)',
                            display: 'flex',
                            flexDirection: 'column',
                            justifyContent: 'space-between',
                            gap: '10px'
                          }}
                        >
                          <div>
                            {/* 分类、视觉能力、标签与状态 */}
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '4px', marginBottom: '6px' }}>
                              <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                                <span className={`badge ${catMeta.badgeClass}`} style={{ fontSize: '10px' }}>
                                  {catMeta.label}
                                </span>
                                {bm.supportsVision && (
                                  <span
                                    className="badge badge-emerald"
                                    style={{ fontSize: '10px', display: 'inline-flex', alignItems: 'center', gap: '3px' }}
                                    title="该主力模型支持图像输入，可配合视觉投影文件 (mmproj) 识图"
                                  >
                                    <ImageIcon size={10} />
                                    支持图像
                                  </span>
                                )}
                                {bm.size && bm.size !== '未知' && (
                                  <span className="badge badge-neutral" style={{ fontSize: '10px' }}>{bm.size}</span>
                                )}
                              </div>

                              {isDownloaded ? (
                                <span className="badge badge-emerald" style={{ fontSize: '10px', flexShrink: 0 }}>已就绪</span>
                              ) : (
                                <span className="badge badge-amber" style={{ fontSize: '10px', flexShrink: 0 }}>未下载</span>
                              )}
                            </div>

                            {/* 模型名称与描述 */}
                            <h4 style={{ fontSize: '13px', fontWeight: 700, color: 'var(--text-main)', marginBottom: '3px', wordBreak: 'break-word' }}>
                              {bm.name}
                            </h4>
                            <p style={{
                              fontSize: '11.5px',
                              color: 'var(--text-dim)',
                              marginBottom: '8px',
                              lineHeight: '1.4',
                              display: '-webkit-box',
                              WebkitLineClamp: 2,
                              WebkitBoxOrient: 'vertical',
                              overflow: 'hidden'
                            }}>
                              {bm.description || '无详细描述'}
                            </p>

                            {/* 仓库与文件名 */}
                            <div style={{
                              fontSize: '10.5px',
                              fontFamily: 'var(--font-mono)',
                              background: 'var(--bg-subtle)',
                              padding: '6px 8px',
                              borderRadius: '4px',
                              color: 'var(--text-muted)',
                              wordBreak: 'break-all'
                            }}>
                              <div>Repo: <span style={{ color: 'var(--c-llama-sky)' }}>{bm.repoId}</span></div>
                              <div style={{ marginTop: '2px' }}>File: <span style={{ color: '#a855f7' }}>{bm.filename}</span></div>
                              {bm.supportsVision && bm.mmprojFilename && (
                                <div style={{ marginTop: '3px', fontFamily: 'inherit', color: companionReady ? 'var(--c-emerald)' : 'var(--text-dim)' }}>
                                  {companionReady
                                    ? `✅ 配套投影 ${bm.mmprojFilename} 已在本地`
                                    : `🖼️ 推荐配套投影: ${bm.mmprojFilename}`}
                                </div>
                              )}
                            </div>
                          </div>

                          {/* 底部动作条 */}
                          <div style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            paddingTop: '8px',
                            borderTop: '1px solid var(--border-subtle)'
                          }}>
                            <div style={{ display: 'flex', gap: '3px' }}>
                              <button
                                onClick={() => handleCopyCommand(bm)}
                                className="btn btn-ghost"
                                style={{ padding: '4px 6px', fontSize: '11px' }}
                                title="复制下载指令"
                              >
                                <Copy size={12} />
                              </button>
                              <button
                                onClick={() => setEditingBookmark({ ...bm })}
                                className="btn btn-ghost"
                                style={{ padding: '4px 6px', fontSize: '11px', color: 'var(--c-llama-sky)' }}
                                title="编辑分类、图像支持与备注"
                              >
                                <Pencil size={12} />
                              </button>
                              <button
                                onClick={() => onDeleteBookmark(bm.id)}
                                className="btn btn-ghost"
                                style={{ padding: '4px 6px', fontSize: '11px', color: 'var(--c-rose)' }}
                                title="移除收藏"
                              >
                                <Trash2 size={12} />
                              </button>
                            </div>

                            {isDownloaded ? (
                              isMmproj ? (
                                <span
                                  className="badge badge-emerald"
                                  style={{ padding: '3px 8px', fontSize: '11px' }}
                                  title="视觉投影文件无法单独启动，请在主界面主力模型的启动参数中选择挂载 --mmproj"
                                >
                                  <ImageIcon size={11} />
                                  视觉附件已就绪
                                </span>
                              ) : (
                                <button
                                  onClick={() => onStartModel(bm.filename)}
                                  className="btn btn-success"
                                  style={{ padding: '3px 10px', fontSize: '11.5px' }}
                                >
                                  <Play size={12} />
                                  启动服务
                                </button>
                              )
                            ) : (
                              <button
                                onClick={() => handleDownloadBookmark(bm)}
                                className="btn btn-primary"
                                style={{ padding: '3px 10px', fontSize: '11.5px' }}
                              >
                                <DownloadCloud size={12} />
                                一键下载
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            {/* 3. 本地已有模型管理面板 */}
            {activeTab === 'local' && (
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
                {/* 顶部工具栏 */}
                <div style={{
                  padding: '12px 18px',
                  borderBottom: '1px solid var(--border-color)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px'
                }}>
                  <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '8px'
                  }}>
                    {/* 搜索框 */}
                    <div style={{ position: 'relative', width: '220px' }}>
                      <input
                        type="text"
                        placeholder="搜索名称、API 别名、量化…"
                        value={localSearch}
                        onChange={(e) => setLocalSearch(e.target.value)}
                        className="input-text"
                        style={{ fontSize: '12px', padding: '5px 8px 5px 28px' }}
                      />
                      <Search size={13} style={{ position: 'absolute', left: '9px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-dim)', pointerEvents: 'none' }} />
                    </div>

                    {/* 状态筛选胶囊 */}
                    <div style={{ display: 'flex', gap: '3px' }}>
                      <button
                        onClick={() => setLocalFilter('ALL')}
                        className={`btn ${localFilter === 'ALL' ? 'btn-primary' : 'btn-ghost'}`}
                        style={{ padding: '3px 8px', fontSize: '11px' }}
                      >
                        全部 ({models.length})
                      </button>
                      <button
                        onClick={() => setLocalFilter('VISIBLE')}
                        className={`btn ${localFilter === 'VISIBLE' ? 'btn-primary' : 'btn-ghost'}`}
                        style={{ padding: '3px 8px', fontSize: '11px' }}
                      >
                        显示中 ({visibleModelsCount})
                      </button>
                      <button
                        onClick={() => setLocalFilter('HIDDEN')}
                        className={`btn ${localFilter === 'HIDDEN' ? 'btn-primary' : 'btn-ghost'}`}
                        style={{ padding: '3px 8px', fontSize: '11px' }}
                      >
                        已隐藏 ({hiddenModelsCount})
                      </button>
                      {brokenModelsCount > 0 && (
                        <button
                          onClick={() => setLocalFilter('BROKEN')}
                          className={`btn ${localFilter === 'BROKEN' ? 'btn-danger' : 'btn-ghost'}`}
                          style={{ padding: '3px 8px', fontSize: '11px' }}
                        >
                          已失效 ({brokenModelsCount})
                        </button>
                      )}
                    </div>

                    {/* 操作快捷按钮 */}
                    <div style={{ display: 'flex', gap: '4px' }}>
                      <button
                        onClick={() => onOpenFolder?.(config?.modelsPath)}
                        className="btn btn-ghost"
                        style={{ padding: '3px 8px', fontSize: '11.5px' }}
                        title="在资源管理器中打开模型存储目录"
                      >
                        <FolderOpen size={13} />
                        打开目录
                      </button>
                      <button
                        onClick={() => onRefreshModels?.()}
                        className="btn btn-ghost"
                        style={{ padding: '3px 8px', fontSize: '11.5px' }}
                        title="重新扫描并刷新本地模型"
                      >
                        <RefreshCw size={13} />
                        刷新
                      </button>
                    </div>
                  </div>

                  {/* 分类筛选栏（与模型收藏夹一致：主力模型 / 向量嵌入 / 精排重排 / 图像投影） */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                    {BOOKMARK_CATEGORIES.map((cat) => {
                      const active = localCategoryFilter === cat.id;
                      const count = localCategoryCounts[cat.id] ?? 0;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => setLocalCategoryFilter(cat.id)}
                          className={`btn ${active ? 'btn-primary' : 'btn-secondary'}`}
                          style={{
                            padding: '3px 10px',
                            fontSize: '11.5px',
                            borderRadius: '999px'
                          }}
                        >
                          {cat.label} ({count})
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 模型卡片网格列表 */}
                <div style={{
                  flex: 1,
                  overflowY: 'auto',
                  padding: '14px 18px',
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))',
                  gap: '10px',
                  alignContent: 'start'
                }}>
                  {filteredLocalModels.length === 0 ? (
                    <div style={{ gridColumn: '1 / -1', textAlign: 'center', padding: '40px 20px', color: 'var(--text-muted)' }}>
                      <HardDrive size={32} style={{ opacity: 0.2, margin: '0 auto 8px' }} />
                      <p style={{ fontSize: '13px' }}>
                        {localSearch || localFilter !== 'ALL' || localCategoryFilter !== 'ALL' ? '未找到符合条件的本地模型' : '本地模型库暂无 GGUF 模型'}
                      </p>
                    </div>
                  ) : (
                    filteredLocalModels.map((m) => {
                      const alias = modelAlias(m);
                      const current = runningAlias(serverStatus, m.filename);
                      const isHidden = m.isHidden === true;
                      const isBroken = m.isBroken === true;

                      return (
                        <div
                          key={m.filename}
                          style={{
                            padding: '12px 14px',
                            borderRadius: '8px',
                            background: isBroken ? 'rgba(239, 68, 68, 0.04)' : isHidden ? 'var(--bg-subtle)' : 'var(--bg-input)',
                            border: `1px solid ${isBroken ? 'rgba(239, 68, 68, 0.35)' : isHidden ? 'var(--border-subtle)' : 'var(--border-color)'}`,
                            opacity: isHidden ? 0.75 : 1,
                            display: 'flex',
                            flexDirection: 'column',
                            justifyContent: 'space-between',
                            gap: '8px'
                          }}
                        >
                          <div>
                            {/* 头部架构、量化与状态徽标 */}
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '5px' }}>
                              <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                                <span className={`badge ${CATEGORY_META[m.category]?.badgeClass || 'badge-primary'}`} style={{ fontSize: '10px' }}>
                                  {CATEGORY_META[m.category]?.label || '主力模型'}
                                </span>
                                {m.category === 'chat' && (m.supportsVision || m.launchParams?.mmproj) && (
                                  <span className="badge badge-emerald" style={{ fontSize: '10px', display: 'inline-flex', alignItems: 'center', gap: '2px' }}>
                                    <ImageIcon size={10} /> 支持图像
                                  </span>
                                )}
                                {m.family && <span className="badge badge-neutral" style={{ fontSize: '10px' }}>{m.family}</span>}
                                {m.params && <span className="badge badge-neutral" style={{ fontSize: '10px' }}>{m.params}</span>}
                                <span className="badge badge-neutral" style={{ fontSize: '10px' }}>{m.quant}</span>
                              </div>

                              <div style={{ display: 'flex', gap: '4px' }}>
                                {isBroken && (
                                  <span className="badge badge-rose" style={{ fontSize: '10px' }}>
                                    <AlertTriangle size={10} /> 已失效
                                  </span>
                                )}
                                {isHidden && (
                                  <span className="badge badge-neutral" style={{ fontSize: '10px' }}>
                                    <EyeOff size={10} /> 已隐藏
                                  </span>
                                )}
                                {!isHidden && !isBroken && (
                                  <span className="badge badge-emerald" style={{ fontSize: '10px' }}>
                                    就绪
                                  </span>
                                )}
                              </div>
                            </div>

                            {/* 模型名称 */}
                            <h4 style={{
                              fontSize: '12.5px',
                              fontWeight: 700,
                              color: isBroken ? 'var(--c-rose)' : 'var(--text-main)',
                              lineHeight: '1.4',
                              wordBreak: 'break-all',
                              marginBottom: '6px'
                            }}>
                              {m.customName || m.defaultName || m.filename}
                            </h4>
                            {(m.customName || m.defaultName) && <div style={{ fontSize: 11, color: 'var(--text-muted)', overflowWrap: 'anywhere' }}>{m.filename}</div>}
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, margin: '4px 0 8px', fontSize: 11 }}>
                              <span style={{ color: 'var(--text-muted)', flexShrink: 0 }}>API</span>
                              <button className="btn btn-ghost" title={`复制当前 API 别名 ${current || alias}`}
                                style={{ padding: 0, minWidth: 0, fontSize: 11 }} onClick={() => handleCopyPath(current || alias, 'API 别名')}>
                                <code style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{current || alias}</code>
                                <Copy size={12} style={{ flexShrink: 0 }} />
                              </button>
                              <button className="btn btn-ghost" style={{ flexShrink: 0, marginLeft: 'auto', padding: '3px 6px', fontSize: 12, color: 'var(--c-llama-sky)' }}
                                onClick={() => setEditingModel(m)}><Pencil size={13} />重命名</button>
                            </div>
                            {current && current !== alias && <div style={{ fontSize: 11, marginBottom: 6, overflowWrap: 'anywhere', color: 'var(--text-muted)' }}>重启后生效 · {alias}</div>}

                            {/* 元数据 */}
                            <div style={{
                              fontSize: '11px',
                              color: 'var(--text-dim)',
                              background: 'var(--bg-card)',
                              padding: '5px 8px',
                              borderRadius: '4px',
                              border: '1px solid var(--border-subtle)',
                              display: 'flex',
                              justifyContent: 'space-between',
                              marginBottom: '6px'
                            }}>
                              <span>体积: <strong style={{ color: 'var(--c-llama-sky)' }}>{m.sizeFormatted}</strong></span>
                              <span>修改: {formatTime(m.modifiedTime)}</span>
                            </div>
                          </div>

                          {/* 底部动作工具栏 */}
                          <div style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            paddingTop: '6px',
                            borderTop: '1px solid var(--border-subtle)',
                            gap: '4px'
                          }}>
                            {/* 左侧管理开关组 */}
                            <div style={{ display: 'flex', gap: '2px' }}>
                              {/* 隐藏/显示开关 */}
                              <button
                                type="button"
                                onClick={() => handleToggleHide(m)}
                                className="btn btn-ghost"
                                style={{
                                  padding: '3px 6px',
                                  fontSize: '10.5px',
                                  color: isHidden ? 'var(--c-llama-sky)' : 'var(--text-dim)'
                                }}
                                title={isHidden ? '取消隐藏，在主控制台中正常显示' : '将模型标记为隐藏（主列表默认不显示）'}
                              >
                                {isHidden ? <Eye size={12} /> : <EyeOff size={12} />}
                                <span>{isHidden ? '显示' : '隐藏'}</span>
                              </button>

                              {/* 标记失效开关 */}
                              <button
                                type="button"
                                onClick={() => handleToggleBroken(m)}
                                className="btn btn-ghost"
                                style={{
                                  padding: '3px 6px',
                                  fontSize: '10.5px',
                                  color: isBroken ? 'var(--c-emerald)' : 'var(--c-rose)'
                                }}
                                title={isBroken ? '取消失效标记，恢复正常状态' : '将模型标记为失效/损坏'}
                              >
                                <AlertTriangle size={12} />
                                <span>{isBroken ? '恢复' : '失效'}</span>
                              </button>

                              {/* 复制路径 */}
                              <button
                                type="button"
                                onClick={() => handleCopyPath(m.fullPath)}
                                className="btn btn-ghost"
                                style={{ padding: '3px 5px', fontSize: '11px' }}
                                title="复制完整路径"
                              >
                                <Copy size={12} />
                              </button>

                              {/* 定位文件夹 */}
                              <button
                                type="button"
                                onClick={() => onOpenFolder?.(m.fullPath)}
                                className="btn btn-ghost"
                                style={{ padding: '3px 5px', fontSize: '11px' }}
                                title="在资源管理器中高亮定位"
                              >
                                <FolderOpen size={12} />
                              </button>

                              {/* 删除文件 */}
                              <button
                                type="button"
                                onClick={() => setModelToDelete(m)}
                                className="btn btn-ghost"
                                style={{ padding: '3px 5px', fontSize: '11px', color: 'var(--c-rose)' }}
                                title="从磁盘永久删除模型文件"
                              >
                                <Trash2 size={12} />
                              </button>
                            </div>

                            {/* 启动服务（视觉投影文件仅作挂载附件，不可单独启动） */}
                            {(m.isMmprojModel || m.ggufMeta?.architecture === 'clip' || /mmproj/i.test(m.filename || '')) ? (
                              <span
                                className="badge badge-emerald"
                                style={{ padding: '2px 8px', fontSize: '10.5px' }}
                                title="视觉投影附件，请在主界面主力模型启动参数中挂载 --mmproj"
                              >
                                <ImageIcon size={10} />
                                视觉附件
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => onStartModel?.(m.filename)}
                                disabled={isBroken}
                                className="btn btn-success"
                                style={{ padding: '2px 8px', fontSize: '11px' }}
                                title={isBroken ? '已标记为失效模型' : '立即载入并启动'}
                              >
                                <Play size={11} />
                                启动
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            {/* 4. 实时下载任务面板 (迅雷风格) */}
            {activeTab === 'jobs' && (
              <div style={{ flex: 1, overflowY: 'auto', padding: '18px 22px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {/* 迅雷风格顶部 HUD 统计与全局控制工具栏 */}
                <div style={{
                  padding: '12px 16px',
                  borderRadius: '8px',
                  background: 'var(--bg-subtle)',
                  border: '1px solid var(--border-color)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '12px'
                }}>
                  {/* 左侧：全局下载速度大字 HUD 与任务计数 */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                    <div style={{
                      width: '38px',
                      height: '38px',
                      borderRadius: '8px',
                      background: downloadingCount > 0 ? 'rgba(9, 105, 218, 0.15)' : 'var(--bg-card)',
                      border: downloadingCount > 0 ? '1px solid var(--primary)' : '1px solid var(--border-color)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: downloadingCount > 0 ? 'var(--primary)' : 'var(--text-dim)'
                    }}>
                      <DownloadCloud size={20} style={{ animation: downloadingCount > 0 ? 'pulse 1.5s infinite' : 'none' }} />
                    </div>

                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{ fontSize: '12px', color: 'var(--text-dim)' }}>全局下行速率:</span>
                        <strong style={{
                          fontSize: '16px',
                          fontWeight: 800,
                          fontFamily: 'var(--font-mono)',
                          color: downloadingCount > 0 ? 'var(--primary)' : 'var(--text-muted)'
                        }}>
                          ⚡ {totalSpeedFormatted}
                        </strong>
                      </div>
                      <div style={{ fontSize: '11px', color: 'var(--text-dim)', marginTop: '2px' }}>
                        下载中: <span style={{ color: 'var(--primary)', fontWeight: 600 }}>{downloadingCount}</span> · 
                        已暂停: <span style={{ color: 'var(--c-amber)', fontWeight: 600 }}>{pausedCount}</span> · 
                        已完成: <span style={{ color: 'var(--c-emerald)', fontWeight: 600 }}>{completedCount}</span> · 
                        异常/已取消: <span style={{ color: 'var(--c-rose)', fontWeight: 600 }}>{failedCount}</span>
                      </div>
                    </div>
                  </div>

                  {/* 右侧：全局批量控制按钮 */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    {downloadingCount > 0 && (
                      <button
                        type="button"
                        onClick={onPauseAll}
                        className="btn btn-secondary"
                        style={{ fontSize: '11.5px', padding: '4px 10px', display: 'flex', alignItems: 'center', gap: '5px' }}
                        title="暂停当前全部正在下载的任务"
                      >
                        <Pause size={12} />
                        全部暂停
                      </button>
                    )}

                    {(pausedCount > 0 || failedCount > 0) && (
                      <button
                        type="button"
                        onClick={onResumeAll}
                        className="btn btn-primary"
                        style={{ fontSize: '11.5px', padding: '4px 10px', display: 'flex', alignItems: 'center', gap: '5px' }}
                        title="恢复继续所有暂停或中断的任务"
                      >
                        <Play size={12} />
                        全部继续
                      </button>
                    )}

                    {(completedCount > 0 || failedCount > 0) && (
                      <button
                        type="button"
                        onClick={onClearCompleted}
                        className="btn btn-ghost"
                        style={{ fontSize: '11.5px', padding: '4px 10px', display: 'flex', alignItems: 'center', gap: '5px', color: 'var(--text-muted)' }}
                        title="从队列中清空已完成与已取消的历史记录"
                      >
                        <Trash2 size={12} />
                        清空完成/失效
                      </button>
                    )}
                  </div>
                </div>

                {/* 分类筛选胶囊 */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', overflowX: 'auto', paddingBottom: '2px' }}>
                  <button
                    type="button"
                    onClick={() => setJobsFilter('ALL')}
                    className={`btn ${jobsFilter === 'ALL' ? 'btn-primary' : 'btn-secondary'}`}
                    style={{ fontSize: '11px', padding: '3px 9px', height: '26px' }}
                  >
                    全部 ({downloadJobs.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setJobsFilter('DOWNLOADING')}
                    className={`btn ${jobsFilter === 'DOWNLOADING' ? 'btn-primary' : 'btn-secondary'}`}
                    style={{ fontSize: '11px', padding: '3px 9px', height: '26px' }}
                  >
                    下载中 ({downloadingCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setJobsFilter('PAUSED')}
                    className={`btn ${jobsFilter === 'PAUSED' ? 'btn-primary' : 'btn-secondary'}`}
                    style={{ fontSize: '11px', padding: '3px 9px', height: '26px' }}
                  >
                    已暂停 ({pausedCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setJobsFilter('COMPLETED')}
                    className={`btn ${jobsFilter === 'COMPLETED' ? 'btn-primary' : 'btn-secondary'}`}
                    style={{ fontSize: '11px', padding: '3px 9px', height: '26px' }}
                  >
                    已完成 ({completedCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setJobsFilter('FAILED')}
                    className={`btn ${jobsFilter === 'FAILED' ? 'btn-primary' : 'btn-secondary'}`}
                    style={{ fontSize: '11px', padding: '3px 9px', height: '26px' }}
                  >
                    异常/已取消 ({failedCount})
                  </button>
                </div>

                {/* 任务列表 */}
                {filteredDownloadJobs.length === 0 ? (
                  <div style={{
                    padding: '48px 24px',
                    borderRadius: '8px',
                    background: 'var(--bg-subtle)',
                    border: '1px dashed var(--border-color)',
                    textAlign: 'center',
                    color: 'var(--text-muted)'
                  }}>
                    <DownloadCloud size={32} style={{ opacity: 0.25, margin: '0 auto 10px' }} />
                    <div style={{ fontSize: '13px', fontWeight: 600 }}>暂无匹配的下载任务</div>
                    <div style={{ fontSize: '12px', color: 'var(--text-dim)', marginTop: '4px' }}>
                      可在「快捷解析与下载」中粘贴链接或在「模型收藏库」中点击一键下载发起
                    </div>
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    {filteredDownloadJobs.map((job) => {
                      const isDownloading = job.status === 'downloading';
                      const isPaused = job.status === 'paused';
                      const isCompleted = job.status === 'completed';
                      const isFailed = job.status === 'failed';
                      const isCancelled = job.status === 'cancelled';

                      return (
                        <div
                          key={job.id}
                          className="glass-panel"
                          style={{
                            padding: '12px 15px',
                            borderRadius: '8px',
                            background: 'var(--bg-card)',
                            borderColor: isDownloading 
                              ? 'rgba(9, 105, 218, 0.45)' 
                              : isPaused 
                              ? 'rgba(245, 158, 11, 0.35)' 
                              : isCompleted 
                              ? 'rgba(31, 136, 61, 0.35)' 
                              : 'var(--border-color)',
                            boxShadow: isDownloading ? '0 4px 14px -4px rgba(9, 105, 218, 0.18)' : 'none',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '9px',
                            transition: 'all 0.2s ease'
                          }}
                        >
                          {/* 1. 任务头部：名称、状态标签、来源信息与操作按钮 */}
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                              <HardDrive size={15} style={{ color: isDownloading ? 'var(--primary)' : isCompleted ? 'var(--c-emerald)' : 'var(--text-dim)', flexShrink: 0 }} />
                              <span style={{ fontWeight: 700, fontSize: '13px', color: 'var(--text-main)', wordBreak: 'break-all' }}>
                                {job.filename}
                              </span>

                              {/* 状态徽章 */}
                              {isDownloading && (
                                <span className="badge badge-primary" style={{ fontSize: '10px', display: 'flex', alignItems: 'center', gap: '3px' }}>
                                  <Activity size={10} style={{ animation: 'pulse 1s infinite' }} />
                                  下载中
                                </span>
                              )}
                              {isPaused && (
                                <span className="badge badge-amber" style={{ fontSize: '10px', display: 'flex', alignItems: 'center', gap: '3px' }}>
                                  <Pause size={10} />
                                  已暂停
                                </span>
                              )}
                              {isCompleted && (
                                <span className="badge badge-emerald" style={{ fontSize: '10px', display: 'flex', alignItems: 'center', gap: '3px' }}>
                                  <CheckCircle2 size={10} />
                                  下载完成
                                </span>
                              )}
                              {isFailed && (
                                <span className="badge badge-rose" style={{ fontSize: '10px', display: 'flex', alignItems: 'center', gap: '3px' }}>
                                  <AlertCircle size={10} />
                                  下载中断
                                </span>
                              )}
                              {isCancelled && (
                                <span className="badge badge-neutral" style={{ fontSize: '10px' }}>
                                  已取消
                                </span>
                              )}
                            </div>

                            {/* 右侧动作控制按钮 (迅雷风格独立按键) */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                              {isDownloading && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => onPauseDownload?.(job.id)}
                                    className="btn btn-secondary"
                                    style={{ fontSize: '11px', padding: '3px 8px', display: 'flex', alignItems: 'center', gap: '4px' }}
                                    title="安全暂停当前下载并保存进度"
                                  >
                                    <Pause size={12} />
                                    暂停
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onCancelDownload?.(job.id)}
                                    className="btn btn-ghost"
                                    style={{ fontSize: '11px', padding: '3px 6px', color: 'var(--c-rose)' }}
                                    title="取消下载"
                                  >
                                    <X size={13} />
                                  </button>
                                </>
                              )}

                              {isPaused && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => resumeWithCurrentSettings(job.id)}
                                    className="btn btn-primary"
                                    style={{ fontSize: '11px', padding: '3px 10px', display: 'flex', alignItems: 'center', gap: '4px', fontWeight: 600 }}
                                    title="利用断点续传继续下载"
                                  >
                                    <Play size={12} />
                                    继续下载
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onDeleteJob?.(job.id, true)}
                                    className="btn btn-ghost"
                                    style={{ fontSize: '11px', padding: '3px 6px', color: 'var(--text-dim)' }}
                                    title="删除任务并清理未完成的临时文件"
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                </>
                              )}

                              {(isFailed || isCancelled) && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => resumeWithCurrentSettings(job.id)}
                                    className="btn btn-secondary"
                                    style={{ fontSize: '11px', padding: '3px 8px', display: 'flex', alignItems: 'center', gap: '4px' }}
                                    title="重试并恢复下载"
                                  >
                                    <RotateCcw size={12} />
                                    重新下载
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onDeleteJob?.(job.id, true)}
                                    className="btn btn-ghost"
                                    style={{ fontSize: '11px', padding: '3px 6px', color: 'var(--text-dim)' }}
                                    title="删除任务记录"
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                </>
                              )}

                              {isCompleted && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => onStartModel?.(job.filename)}
                                    className="btn btn-success"
                                    style={{ fontSize: '11px', padding: '3px 10px', display: 'flex', alignItems: 'center', gap: '4px', fontWeight: 700 }}
                                    title="载入模型并立即启动 Llama 服务"
                                  >
                                    <Play size={12} />
                                    立即启动服务
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onOpenFolder?.(job.filePath || config?.modelsPath)}
                                    className="btn btn-secondary"
                                    style={{ fontSize: '11px', padding: '3px 7px' }}
                                    title="在文件资源管理器中打开"
                                  >
                                    <FolderOpen size={12} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onDeleteJob?.(job.id, false)}
                                    className="btn btn-ghost"
                                    style={{ fontSize: '11px', padding: '3px 5px', color: 'var(--text-dim)' }}
                                    title="从任务列表中清除记录 (保留已下载模型文件)"
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                </>
                              )}
                            </div>
                          </div>

                          {/* 2. 迅雷风格流光进度条 */}
                          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                            <div style={{
                              flex: 1,
                              height: '7px',
                              borderRadius: '4px',
                              background: 'var(--bg-subtle)',
                              border: '1px solid var(--border-color)',
                              overflow: 'hidden',
                              position: 'relative'
                            }}>
                              <div style={{
                                width: `${job.percent || (isCompleted ? 100 : 0)}%`,
                                height: '100%',
                                borderRadius: '3px',
                                background: isCompleted 
                                  ? 'var(--c-emerald)' 
                                  : isFailed 
                                  ? 'var(--c-rose)' 
                                  : isPaused 
                                  ? 'var(--c-amber)' 
                                  : 'linear-gradient(90deg, var(--primary), #38bdf8)',
                                transition: 'width 0.25s ease'
                              }} />
                            </div>
                            <span style={{
                              fontSize: '12px',
                              fontFamily: 'var(--font-mono)',
                              fontWeight: 700,
                              minWidth: '46px',
                              textAlign: 'right',
                              color: isCompleted ? 'var(--c-emerald)' : isDownloading ? 'var(--primary)' : 'var(--text-muted)'
                            }}>
                              {job.percent ? `${job.percent}%` : isCompleted ? '100%' : '0%'}
                            </span>
                          </div>

                          {/* 3. 迅雷风格实时速度与指标详情栏 */}
                          <div style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            flexWrap: 'wrap',
                            gap: '6px',
                            fontSize: '11px',
                            color: 'var(--text-dim)'
                          }}>
                            {/* 左侧指标 */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                              <span>
                                📦 已下载: <strong style={{ color: 'var(--text-main)', fontFamily: 'var(--font-mono)' }}>{job.downloadedFormatted}</strong> / {job.totalFormatted}
                              </span>

                              {isDownloading && (
                                <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                  ⚡ 实时速度: <strong style={{ color: 'var(--primary)', fontFamily: 'var(--font-mono)', fontSize: '12px' }}>{job.speed || '0 B/s'}</strong>
                                </span>
                              )}

                              {isPaused && (
                                <span style={{ color: 'var(--c-amber)' }}>
                                  {job.restored ? '服务已重启，点击「继续下载」从原下载源恢复' : '已暂停，可继续下载'}
                                </span>
                              )}

                              {isCompleted && (
                                <span style={{ color: 'var(--c-emerald)' }}>
                                  ✅ 100% 完整校验完毕
                                </span>
                              )}

                              {job.error && (
                                <span style={{ color: 'var(--c-rose)' }} title={job.error}>
                                  ❌ 错误: {job.error}
                                </span>
                              )}
                            </div>

                            {/* 右侧指标 */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                              {isDownloading && job.etaSeconds > 0 && (
                                <span style={{ color: '#8b5cf6', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '3px' }}>
                                  <Clock size={11} />
                                  预计剩余: {formatDuration(job.etaSeconds)}
                                </span>
                              )}
                              <span style={{ color: 'var(--text-dim)' }}>
                                来源: {job.repoId}
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {isOpen && editingModel && <RenameModelDialog model={editingModel} models={models}
          current={runningAlias(serverStatus, editingModel.filename)}
          onSave={onUpdateModelMeta} onClose={() => setEditingModel(null)} />}

        {/* 编辑收藏分类与视觉属性模态框 */}
        {editingBookmark && (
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
        )}

        {/* 删除确认模态框 */}
        {modelToDelete && (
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
        )}
      </div>
    </div>
  );
}
