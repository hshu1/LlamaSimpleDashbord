import { portableRoot } from './paths.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { 
  deleteUserSetting,
  getAllUserSettings, 
  getUserSetting, 
  setUserSetting, 
  clearAllUserSettings,
  getUserPresets,
  saveUserPresets
} from './db.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_CONFIG_DIR = path.join(__dirname, 'defaultConfig');
const DEFAULT_CONFIG_PATH = path.join(DEFAULT_CONFIG_DIR, 'config.default.json');
const UNSUPPORTED_PRESET_MIRRORS = new Set([
  'https://huggingface.modelscope.cn',
  'https://mirrors.tuna.tsinghua.edu.cn/huggingface',
  'https://ai.gitcode.com/models'
]);
const normalizeMirrorUrl = url => typeof url === 'string' ? url.trim().replace(/\/+$/, '') : '';

/**
 * 递归检索指定目录下的指定文件 (默认深度 3)
 */
export function findFileInDir(baseDir, filename, maxDepth = 3, currentDepth = 0) {
  if (!fs.existsSync(baseDir) || currentDepth > maxDepth) return null;
  try {
    const entries = fs.readdirSync(baseDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isFile() && entry.name.toLowerCase() === filename.toLowerCase()) {
        return path.join(baseDir, entry.name);
      }
    }
    const subDirs = entries
      .filter(e => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules' && e.name !== 'dist')
      .sort((a, b) => b.name.localeCompare(a.name, undefined, { numeric: true }));
    for (const entry of subDirs) {
      const found = findFileInDir(path.join(baseDir, entry.name), filename, maxDepth, currentDepth + 1);
      if (found) return found;
    }
  } catch (e) {}
  return null;
}

/**
 * 自动定位或推导默认的 llama-server 可执行文件路径
 */
export function searchForLlamaServer() {
  const isWin = process.platform === 'win32';
  const targetBin = isWin ? 'llama-server.exe' : 'llama-server';
  const projectRoot = path.resolve(__dirname, '..');
  const workspaceRoot = path.resolve(projectRoot, '..');

  if (portableRoot) {
    const engine = path.join(portableRoot, 'llamacpp_cuda');
    return findFileInDir(engine, targetBin) || path.join(engine, targetBin);
  }
  const candidateBases = [
    path.join(workspaceRoot, 'lamma'),
    path.join(workspaceRoot, 'llama'),
    path.join(workspaceRoot, 'bin'),
    workspaceRoot,
    path.join(projectRoot, 'bin'),
    projectRoot
  ];

  for (const base of candidateBases) {
    if (!fs.existsSync(base)) continue;
    const found = findFileInDir(base, targetBin, 3);
    if (found) {
      return found;
    }
  }

  return path.join(workspaceRoot, 'lamma', targetBin);
}

/**
 * 自动定位或推导默认的 models 存储目录
 */
export function searchForModelsDir() {
  if (portableRoot) {
    return path.join(portableRoot, 'models');
  }
  const projectRoot = path.resolve(__dirname, '..');
  const workspaceRoot = path.resolve(projectRoot, '..');

  const candidates = [
    path.join(workspaceRoot, 'models'),
    path.join(projectRoot, 'models'),
    path.join(workspaceRoot, 'models_gguf'),
    path.join(projectRoot, 'models_gguf'),
    path.join(workspaceRoot, 'gguf'),
    workspaceRoot
  ];

  for (const dir of candidates) {
    if (fs.existsSync(dir)) {
      try {
        const stats = fs.statSync(dir);
        if (stats.isDirectory()) {
          return dir;
        }
      } catch (e) {}
    }
  }

  return path.join(workspaceRoot, 'models');
}

/**
 * 读取 JSON 初始化基准配置（只读出厂默认）
 */
export function getInitialConfig() {
  let rawConfig = {};

  if (fs.existsSync(DEFAULT_CONFIG_PATH)) {
    try {
      const data = fs.readFileSync(DEFAULT_CONFIG_PATH, 'utf-8');
      rawConfig = JSON.parse(data);
    } catch (e) {
      console.error('[ConfigManager] 读取 JSON 初始化配置失败:', e);
    }
  }

  const defaultExe = searchForLlamaServer();
  const defaultModels = searchForModelsDir();

  // 若 JSON 初始化参数中路径为空或不存在，采用系统自动推导
  let exePath = rawConfig.executablePath;
  if (!exePath || !fs.existsSync(exePath)) {
    exePath = defaultExe;
  }

  let modelsDir = rawConfig.modelsPath;
  if (!modelsDir || !fs.existsSync(modelsDir)) {
    modelsDir = defaultModels;
  }

  return {
    theme: rawConfig.theme || "system",
    themePalette: rawConfig.themePalette || null,
    executablePath: process.env.LLAMA_SERVER_EXECUTABLE || exePath,
    modelsPath: modelsDir,
    defaultHost: rawConfig.defaultHost || "127.0.0.1",
    defaultPort: rawConfig.defaultPort || 8080,
    hfMirror: rawConfig.hfMirror || "https://hf-mirror.com",
    customMirrors: Array.isArray(rawConfig.customMirrors) ? rawConfig.customMirrors : [
      'https://hf-mirror.com',
      'https://huggingface.co'
    ],
    hfToken: rawConfig.hfToken || "",
    activeModel: rawConfig.activeModel || "",
    hideOfficialPresets: rawConfig.hideOfficialPresets === true,
    serverMode: rawConfig.serverMode === 'single' ? 'single' : 'router',
    routerConfig: {
      modelsMax: typeof rawConfig.routerConfig?.modelsMax === 'number' ? rawConfig.routerConfig.modelsMax : 5,
      modelsAutoload: rawConfig.routerConfig?.modelsAutoload !== false,
      sleepIdleSeconds: typeof rawConfig.routerConfig?.sleepIdleSeconds === 'number' ? rawConfig.routerConfig.sleepIdleSeconds : -1
    },
    launchParams: rawConfig.launchParams || {
      nGpuLayers: 99,
      ctxSize: 8000,
      threads: 8,
      parallel: 1,
      flashAttn: false,
      cacheTypeK: "f16",
      cacheTypeV: "f16",
      mcpProxy: false,
      extraArgs: ""
    },
    presets: Array.isArray(rawConfig.presets) ? rawConfig.presets : []
  };
}

/**
 * 获取与模型匹配的有效预设列表（系统预设 + 用户自定义预设）
 * 按 0-100 浮点优先级降序排序，同优先级专属模型优先
 */
export function getEffectivePresets(modelFilename = null) {
  const initial = getInitialConfig();
  const rawSystemPresets = Array.isArray(initial.presets) ? initial.presets : [];

  // 是否屏蔽官方预设方案（优先使用 SQLite 个人参数，其次 JSON 出厂默认）
  const hideOfficialSetting = getUserSetting('hideOfficialPresets');
  const hideOfficial = hideOfficialSetting !== undefined
    ? hideOfficialSetting === true
    : initial.hideOfficialPresets === true;

  // 格式化系统预设（只读，默认全局，基础优先级 30.0）；屏蔽时直接跳过
  const systemPresets = hideOfficial ? [] : rawSystemPresets.map(p => ({
    id: p.id,
    name: p.name || p.id,
    desc: p.desc || '',
    tags: Array.isArray(p.tags) ? p.tags : [],
    rawCommand: p.rawCommand || '',
    params: p.params || {},
    modelFilename: null,
    priority: typeof p.priority === 'number' ? p.priority : 30.0,
    isCustom: false,
    updatedAt: ''
  }));

  // 获取用户自定义预设
  const userPresets = getUserPresets(modelFilename) || [];

  // 合并
  const combined = [...new Map([...systemPresets, ...userPresets].map(p => [p.id, p])).values()];

  // 排序
  combined.sort((a, b) => {
    // 1. 优先级降序 (0 - 100 浮点)
    const prioA = typeof a.priority === 'number' ? a.priority : (parseFloat(a.priority) || 0);
    const prioB = typeof b.priority === 'number' ? b.priority : (parseFloat(b.priority) || 0);
    if (Math.abs(prioA - prioB) > 0.001) {
      return prioB - prioA;
    }

    // 2. 当前专属模型优先
    if (modelFilename) {
      const isMatchA = a.modelFilename && a.modelFilename.toLowerCase() === modelFilename.toLowerCase();
      const isMatchB = b.modelFilename && b.modelFilename.toLowerCase() === modelFilename.toLowerCase();
      if (isMatchA && !isMatchB) return -1;
      if (!isMatchA && isMatchB) return 1;
    }

    // 3. 用户自定义优先于系统预设
    if (a.isCustom && !b.isCustom) return -1;
    if (!a.isCustom && b.isCustom) return 1;

    // 4. 更新时间倒序
    const timeA = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
    const timeB = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
    return timeB - timeA;
  });

  return combined;
}

/**
 * 获取当前生效配置 (核心覆盖机制):
 * 优先使用 SQLite 中的个人参数，当不存在个人参数时使用 JSON 初始化参数
 */
export function getEffectiveConfig(modelFilename = null) {
  const initial = getInitialConfig();
  const userSettings = getAllUserSettings();
  const userPresets = getUserPresets();

  const overriddenKeys = [];

  // 合并顶层基础字段
  const result = { ...initial };

  const checkKeys = [
    'theme',
    'themePalette',
    'executablePath',
    'modelsPath',
    'defaultHost',
    'defaultPort',
    'hfMirror',
    'customMirrors',
    'activeModel',
    'hideOfficialPresets',
    'serverMode'
  ];

  for (const key of checkKeys) {
    if (userSettings[key] !== undefined && userSettings[key] !== null) {
      result[key] = userSettings[key];
      overriddenKeys.push(key);
    }
  }

  if (UNSUPPORTED_PRESET_MIRRORS.has(normalizeMirrorUrl(result.hfMirror))) {
    result.hfMirror = 'https://hf-mirror.com';
  }
  if (Array.isArray(result.customMirrors)) {
    result.customMirrors = result.customMirrors.filter(url => !UNSUPPORTED_PRESET_MIRRORS.has(normalizeMirrorUrl(url)));
  }

  result.hfToken = userSettings.hfCredential?.token || '';
  result.hfTokenOrigin = userSettings.hfCredential?.origin || '';
  if (result.hfToken) overriddenKeys.push('hfToken');

  // 合并 routerConfig
  if (userSettings.routerConfig && typeof userSettings.routerConfig === 'object') {
    result.routerConfig = {
      ...initial.routerConfig,
      ...userSettings.routerConfig
    };
    overriddenKeys.push('routerConfig');
  }

  // 合并 launchParams (深度合并)
  if (userSettings.launchParams && typeof userSettings.launchParams === 'object') {
    result.launchParams = {
      ...initial.launchParams,
      ...userSettings.launchParams
    };
    overriddenKeys.push('launchParams');
  }

  // 获取完整合并与排序后的预设方案
  const effectivePresets = getEffectivePresets(modelFilename || result.activeModel || null);
  result.presets = effectivePresets;

  if (userPresets && userPresets.length > 0) {
    overriddenKeys.push('presets');
  }

  const isCustomized = overriddenKeys.length > 0;

  return {
    config: result,
    overriddenKeys,
    isCustomized,
    initialConfig: initial
  };
}

/**
 * 保存用户个人参数到 SQLite (不修改 JSON 初始文件)
 */
export function saveUserConfig(updates = {}) {
  if (!updates || typeof updates !== 'object') return getEffectiveConfig();

  if (updates.hfToken !== undefined) {
    if (typeof updates.hfToken !== 'string') throw new Error('HF Token 格式错误');
    const token = updates.hfToken.trim();
    const mirror = updates.hfMirror ?? getEffectiveConfig().config.hfMirror;
    if (token) {
      const url = new URL(mirror);
      if (url.protocol !== 'https:' || url.username || url.password) throw new Error('保存 HF Token 需要有效的 HTTPS 镜像');
      setUserSetting('hfCredential', { token, origin: url.origin });
    } else deleteUserSetting('hfCredential');
    deleteUserSetting('hfToken');
  }

  const stringKeys = [
    'theme',
    'executablePath',
    'modelsPath',
    'defaultHost',
    'hfMirror',
    'activeModel'
  ];

  for (const key of stringKeys) {
    if (updates[key] !== undefined) {
      setUserSetting(key, updates[key]);
    }
  }

  if (updates.themePalette !== undefined) {
    setUserSetting('themePalette', updates.themePalette);
  }

  if (Array.isArray(updates.customMirrors)) {
    setUserSetting('customMirrors', updates.customMirrors);
  }

  if (updates.defaultPort !== undefined) {
    const port = parseInt(updates.defaultPort, 10);
    setUserSetting('defaultPort', isNaN(port) ? 8080 : port);
  }

  if (updates.hideOfficialPresets !== undefined) {
    setUserSetting('hideOfficialPresets', updates.hideOfficialPresets === true);
  }

  if (updates.serverMode === 'router' || updates.serverMode === 'single') {
    setUserSetting('serverMode', updates.serverMode);
  }

  if (updates.routerConfig && typeof updates.routerConfig === 'object') {
    const currentRouter = getUserSetting('routerConfig') || {};
    const rawMax = parseInt(updates.routerConfig.modelsMax, 10);
    const rawSleep = parseInt(updates.routerConfig.sleepIdleSeconds, 10);
    const mergedRouter = {
      ...currentRouter,
      ...updates.routerConfig,
      modelsMax: isNaN(rawMax) ? (currentRouter.modelsMax ?? 5) : Math.max(0, rawMax),
      modelsAutoload: updates.routerConfig.modelsAutoload !== undefined
        ? updates.routerConfig.modelsAutoload !== false
        : (currentRouter.modelsAutoload ?? true),
      sleepIdleSeconds: isNaN(rawSleep) ? (currentRouter.sleepIdleSeconds ?? -1) : rawSleep
    };
    setUserSetting('routerConfig', mergedRouter);
  }

  if (updates.launchParams && typeof updates.launchParams === 'object') {
    // 获取当前已有的个人 launchParams 或初始化 launchParams
    const currentPersonal = getUserSetting('launchParams') || {};
    const mergedLaunchParams = {
      ...currentPersonal,
      ...updates.launchParams
    };
    setUserSetting('launchParams', mergedLaunchParams);
  }

  if (Array.isArray(updates.presets) && updates.presets.length > 0) {
    saveUserPresets(updates.presets);
  }

  return getEffectiveConfig();
}

/**
 * 重置配置：清空 SQLite 个人参数，立即回退为 JSON 初始化参数
 */
export function resetToDefaultConfig() {
  clearAllUserSettings();
  return getEffectiveConfig();
}
