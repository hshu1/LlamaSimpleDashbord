import { configDir } from './paths.js';
import { DatabaseSync } from 'node:sqlite';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const USER_CONFIG_DIR = configDir;
const DEFAULT_CONFIG_DIR = path.join(__dirname, 'defaultConfig');

const DB_PATH = path.join(USER_CONFIG_DIR, 'lamma.db');
const DEFAULT_BOOKMARKS_JSON = path.join(DEFAULT_CONFIG_DIR, 'bookmarks.default.json');

// 确保用户配置目录与默认配置目录存在
if (!fs.existsSync(USER_CONFIG_DIR)) {
  fs.mkdirSync(USER_CONFIG_DIR, { recursive: true });
}
if (!fs.existsSync(DEFAULT_CONFIG_DIR)) {
  fs.mkdirSync(DEFAULT_CONFIG_DIR, { recursive: true });
}

let dbInstance = null;

/**
 * 获取或初始化 SQLite 数据库实例
 */
export function getDb() {
  if (dbInstance) return dbInstance;

  dbInstance = new DatabaseSync(DB_PATH);

  // 开启 WAL 模式以获得最佳并发与读写性能
  try {
    dbInstance.exec('PRAGMA journal_mode = WAL;');
  } catch (e) {
    // 忽略特定环境警告
  }

  // 初始化数据库表
  const existingBookmarks = dbInstance.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='bookmarks'").get();
  transaction(() => {
    initSchema(dbInstance);
    dbInstance.exec('CREATE TABLE IF NOT EXISTS storage_state (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    dbInstance.prepare('INSERT OR IGNORE INTO storage_state VALUES (?, ?)').run('bookmarks', existingBookmarks ? 'ready' : 'pending');
  });

  // 尝试自动迁移旧版 JSON 数据（如果数据库为空且存在历史数据）
  migrateLegacyJsonData(dbInstance);

  return dbInstance;
}

/**
 * 初始化数据表结构
 */
function initSchema(db) {
  // 1. 用户个人易变参数表 (Key-Value)
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  // 2. 个人预设方案表 (支持适用模型范围与 0-100 浮点优先级)
  db.exec(`
    CREATE TABLE IF NOT EXISTS presets (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      desc TEXT,
      tags TEXT,
      raw_command TEXT,
      params TEXT NOT NULL,
      model_filename TEXT DEFAULT NULL,
      priority REAL DEFAULT 50.0,
      is_custom INTEGER DEFAULT 1,
      created_at TEXT DEFAULT '',
      updated_at TEXT NOT NULL
    );
  `);

  // 动态自动迁移旧数据表结构（增加字段）
  try {
    const tableInfo = db.prepare('PRAGMA table_info(presets)').all();
    const columnNames = tableInfo.map(c => c.name);
    if (!columnNames.includes('model_filename')) {
      db.exec('ALTER TABLE presets ADD COLUMN model_filename TEXT DEFAULT NULL;');
    }
    if (!columnNames.includes('priority')) {
      db.exec('ALTER TABLE presets ADD COLUMN priority REAL DEFAULT 50.0;');
    }
    if (!columnNames.includes('created_at')) {
      db.exec("ALTER TABLE presets ADD COLUMN created_at TEXT DEFAULT '';");
    }
  } catch (e) {
    console.error('[Storage] 自动迁移 presets 表结构异常:', e);
  }

  // 3. 模型收藏夹表
  db.exec(`
    CREATE TABLE IF NOT EXISTS bookmarks (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      repo_id TEXT NOT NULL,
      filename TEXT NOT NULL,
      source_url TEXT,
      description TEXT,
      tags TEXT,
      size TEXT DEFAULT '未知',
      category TEXT DEFAULT 'chat',
      supports_vision INTEGER DEFAULT 0,
      mmproj_filename TEXT DEFAULT '',
      added_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  // 动态自动迁移 bookmarks 表结构（增加分类与视觉能力字段）
  try {
    const bmInfo = db.prepare('PRAGMA table_info(bookmarks)').all();
    const bmCols = bmInfo.map(c => c.name);
    if (!bmCols.includes('category')) {
      db.exec("ALTER TABLE bookmarks ADD COLUMN category TEXT DEFAULT '';");
    }
    if (!bmCols.includes('supports_vision')) {
      db.exec('ALTER TABLE bookmarks ADD COLUMN supports_vision INTEGER DEFAULT 0;');
    }
    if (!bmCols.includes('mmproj_filename')) {
      db.exec("ALTER TABLE bookmarks ADD COLUMN mmproj_filename TEXT DEFAULT '';");
    }
  } catch (e) {
    console.error('[Storage] 自动迁移 bookmarks 表结构异常:', e);
  }

  // 4. 模型元数据与管理状态表 (支持隐藏、失效标记、自定义别名与备注)
  db.exec(`
    CREATE TABLE IF NOT EXISTS model_metadata (
      filename TEXT PRIMARY KEY,
      custom_name TEXT DEFAULT '',
      description TEXT DEFAULT '',
      is_hidden INTEGER DEFAULT 0,
      is_broken INTEGER DEFAULT 0,
      tags TEXT DEFAULT '[]',
      launch_params TEXT DEFAULT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  // 动态自动迁移 model_metadata 表结构（增加 launch_params 字段）
  try {
    const metaInfo = db.prepare('PRAGMA table_info(model_metadata)').all();
    const metaCols = metaInfo.map(c => c.name);
    if (!metaCols.includes('api_alias')) {
      db.exec("ALTER TABLE model_metadata ADD COLUMN api_alias TEXT DEFAULT ''");
    }
    if (!metaCols.includes('launch_params')) {
      db.exec('ALTER TABLE model_metadata ADD COLUMN launch_params TEXT DEFAULT NULL;');
    }
  } catch (e) {
    console.error('[Storage] 自动迁移 model_metadata 表结构异常:', e);
  }
}

/**
 * 平滑迁移或初始化默认 JSON 文件数据到 SQLite
 */
function migrateLegacyJsonData(db) {
  if (db.prepare("SELECT value FROM storage_state WHERE key='bookmarks'").get()?.value === 'pending') {
    try {
      transaction(() => {
        if (db.prepare("SELECT value FROM storage_state WHERE key='bookmarks'").get().value !== 'pending') return;
        // 初始化模板此前读取失败时，保留用户在此期间添加的收藏。
        if (!db.prepare('SELECT 1 FROM bookmarks LIMIT 1').get()) insertDefaultBookmarks(db, getDefaultBookmarks());
        db.exec("UPDATE storage_state SET value='ready' WHERE key='bookmarks'");
      });
    } catch (err) {
      console.error('[Storage] 默认收藏加载失败：', err.message);
    }
  }

  // 一次性分类回填与 Qwen3.5-9B 视觉投影模型补充（幂等）
  const visionState = db.prepare("SELECT value FROM storage_state WHERE key='bookmarks_vision_v1'").get()?.value;
  if (visionState !== 'ready') {
    try {
      const defaults = getDefaultBookmarks();
      const defaultByKey = new Map(
        defaults.map(item => [`${String(item.repoId).toLowerCase()}::${String(item.filename).toLowerCase()}`, item])
      );
      transaction(() => {
        const rows = db.prepare('SELECT id, repo_id, filename, tags, category, supports_vision, mmproj_filename FROM bookmarks').all();
        const updateStmt = db.prepare(
          'UPDATE bookmarks SET category = ?, supports_vision = ?, mmproj_filename = ? WHERE id = ?'
        );
        for (const r of rows) {
          let tags = [];
          try {
            const parsed = JSON.parse(r.tags || '[]');
            if (Array.isArray(parsed)) tags = parsed;
          } catch {}
          const key = `${String(r.repo_id || '').toLowerCase()}::${String(r.filename || '').toLowerCase()}`;
          const def = defaultByKey.get(key);
          const category = normalizeBookmarkCategory(r.category) || inferBookmarkCategory({
            filename: r.filename,
            repoId: r.repo_id,
            tags,
            category: def?.category
          });
          const supportsVision = category === 'chat'
            ? (r.supports_vision ? 1 : (def?.supportsVision ? 1 : 0))
            : 0;
          const mmprojFilename = category === 'chat'
            ? ((r.mmproj_filename || '').trim() || (def?.mmprojFilename || ''))
            : '';
          updateStmt.run(category, supportsVision, mmprojFilename, r.id);
        }

        // 若默认模板中存在视觉投影收藏（如 Qwen3.5-9B mmproj），且当前库里尚未收藏则补充
        const visionDefaults = defaults.filter(item => item.category === 'mmproj');
        const existsStmt = db.prepare('SELECT 1 FROM bookmarks WHERE repo_id = ? AND filename = ?');
        const toInsert = visionDefaults.filter(item => !existsStmt.get(item.repoId, item.filename));
        if (toInsert.length > 0) {
          insertDefaultBookmarks(db, toInsert);
        }

        db.prepare("INSERT OR REPLACE INTO storage_state (key, value) VALUES ('bookmarks_vision_v1', 'ready')").run();
      });
    } catch (err) {
      console.error('[Storage] 收藏夹分类与视觉模型迁移失败：', err.message);
    }
  }
}

// SAVEPOINT 支持配置保存与批量模型元数据更新共用同一外层事务。
export function transaction(write) {
  const db = getDb();
  db.exec('SAVEPOINT dashboard_write');
  try {
    const result = write();
    db.exec('RELEASE dashboard_write');
    return result;
  } catch (err) {
    db.exec('ROLLBACK TO dashboard_write; RELEASE dashboard_write');
    throw err;
  }
}

// ----------------- 用户个人参数 (user_settings) 接口 -----------------

/**
 * 获取单个个人参数
 */
export function getUserSetting(key) {
  const db = getDb();
  const stmt = db.prepare('SELECT value FROM user_settings WHERE key = ?');
  const row = stmt.get(key);
  if (!row) return undefined;
  try {
    return JSON.parse(row.value);
  } catch {
    return row.value;
  }
}

/**
 * 检查是否存在某个个人参数
 */
export function hasUserSetting(key) {
  const db = getDb();
  const stmt = db.prepare('SELECT 1 FROM user_settings WHERE key = ?');
  return !!stmt.get(key);
}

/**
 * 设置单个个人参数
 */
export function setUserSetting(key, val) {
  const db = getDb();
  const stmt = db.prepare(`
    INSERT INTO user_settings (key, value, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET
      value = excluded.value,
      updated_at = excluded.updated_at
  `);
  const serialized = typeof val === 'string' ? JSON.stringify(val) : JSON.stringify(val);
  stmt.run(key, serialized, new Date().toISOString());
}

/**
 * 删除单个个人参数
 */
export function deleteUserSetting(key) {
  const db = getDb();
  const stmt = db.prepare('DELETE FROM user_settings WHERE key = ?');
  stmt.run(key);
}

/**
 * 获取所有个人参数对象
 */
export function getAllUserSettings() {
  const db = getDb();
  const stmt = db.prepare('SELECT key, value FROM user_settings');
  const rows = stmt.all();
  const result = {};
  for (const row of rows) {
    try {
      result[row.key] = JSON.parse(row.value);
    } catch {
      result[row.key] = row.value;
    }
  }
  return result;
}

/**
 * 清空所有个人参数与自定义预设（恢复默认）
 */
export function clearAllUserSettings() {
  const db = getDb();
  transaction(() => {
    db.exec('DELETE FROM user_settings; DELETE FROM presets;');
  });
}

// ----------------- 个人预设 (presets) 接口 -----------------

/**
 * 获取用户个人保存的所有预设（支持按关联模型文件过滤）
 */
export function getUserPresets(modelFilename = null) {
  const db = getDb();
  let stmt;
  let rows;

  if (modelFilename) {
    stmt = db.prepare(`
      SELECT * FROM presets 
      WHERE is_custom <> 0 AND (model_filename IS NULL OR model_filename = '' OR model_filename = ? COLLATE NOCASE)
      ORDER BY priority DESC, updated_at DESC
    `);
    rows = stmt.all(modelFilename);
  } else {
    stmt = db.prepare('SELECT * FROM presets WHERE is_custom <> 0 ORDER BY priority DESC, updated_at DESC');
    rows = stmt.all();
  }

  if (!rows || rows.length === 0) return [];

  return rows.map(r => {
    let parsedParams = {};
    let parsedTags = [];
    try {
      parsedParams = typeof r.params === 'string' ? JSON.parse(r.params) : (r.params || {});
    } catch (e) {}
    try {
      parsedTags = typeof r.tags === 'string' ? JSON.parse(r.tags) : (r.tags || []);
    } catch (e) {}

    const priorityNum = typeof r.priority === 'number' ? r.priority : (parseFloat(r.priority) || 50.0);

    return {
      id: r.id,
      name: r.name,
      desc: r.desc || '',
      tags: Array.isArray(parsedTags) ? parsedTags : [],
      rawCommand: r.raw_command || '',
      params: parsedParams,
      modelFilename: (r.model_filename && r.model_filename.trim()) ? r.model_filename.trim() : null,
      priority: Math.max(0, Math.min(100, parseFloat(priorityNum.toFixed(2)))),
      isCustom: r.is_custom !== 0,
      createdAt: r.created_at || r.updated_at,
      updatedAt: r.updated_at
    };
  });
}

/**
 * 获取单个用户预设
 */
export function getUserPresetById(id) {
  if (!id) return null;
  const db = getDb();
  const stmt = db.prepare('SELECT * FROM presets WHERE id = ?');
  const r = stmt.get(id);
  if (!r) return null;

  let parsedParams = {};
  let parsedTags = [];
  try {
    parsedParams = typeof r.params === 'string' ? JSON.parse(r.params) : (r.params || {});
  } catch (e) {}
  try {
    parsedTags = typeof r.tags === 'string' ? JSON.parse(r.tags) : (r.tags || []);
  } catch (e) {}

  const priorityNum = typeof r.priority === 'number' ? r.priority : (parseFloat(r.priority) || 50.0);

  return {
    id: r.id,
    name: r.name,
    desc: r.desc || '',
    tags: Array.isArray(parsedTags) ? parsedTags : [],
    rawCommand: r.raw_command || '',
    params: parsedParams,
    modelFilename: (r.model_filename && r.model_filename.trim()) ? r.model_filename.trim() : null,
    priority: Math.max(0, Math.min(100, parseFloat(priorityNum.toFixed(2)))),
    isCustom: r.is_custom !== 0,
    createdAt: r.created_at || r.updated_at,
    updatedAt: r.updated_at
  };
}

/**
 * 保存或更新单个用户预设方案 (UPSERT)
 */
export function saveUserPreset(preset = {}) {
  const db = getDb();
  const now = new Date().toISOString();

  const id = preset.id || ('preset_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6));
  const name = (preset.name && preset.name.trim()) ? preset.name.trim() : '未命名自定义方案';
  const desc = preset.desc || '';
  const tags = Array.isArray(preset.tags) ? preset.tags : [];
  const rawCommand = preset.rawCommand || '';
  const params = preset.params && typeof preset.params === 'object' ? preset.params : {};
  const modelFilename = (preset.modelFilename && preset.modelFilename.trim() && preset.modelFilename !== 'all')
    ? preset.modelFilename.trim()
    : null;
  
  let rawPriority = typeof preset.priority === 'number' ? preset.priority : parseFloat(preset.priority);
  if (isNaN(rawPriority)) rawPriority = 50.0;
  const priority = Math.max(0, Math.min(100, parseFloat(rawPriority.toFixed(2))));

  // 检查是否已有创建时间
  const existing = getUserPresetById(id);
  const createdAt = existing?.createdAt || now;

  const stmt = db.prepare(`
    INSERT INTO presets (id, name, desc, tags, raw_command, params, model_filename, priority, is_custom, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      desc = excluded.desc,
      tags = excluded.tags,
      raw_command = excluded.raw_command,
      params = excluded.params,
      model_filename = excluded.model_filename,
      priority = excluded.priority,
      is_custom = excluded.is_custom,
      updated_at = excluded.updated_at
  `);

  stmt.run(
    id,
    name,
    desc,
    JSON.stringify(tags),
    rawCommand,
    JSON.stringify(params),
    modelFilename,
    priority,
    createdAt,
    now
  );

  return getUserPresetById(id);
}

/**
 * 删除指定的用户自定义预设
 */
export function deleteUserPreset(id) {
  if (!id) return false;
  const db = getDb();
  const stmt = db.prepare('DELETE FROM presets WHERE id = ? AND is_custom = 1');
  const info = stmt.run(id);
  return info.changes > 0;
}

/**
 * 批量持久化保存预设方案列表
 */
export function saveUserPresets(presets) {
  if (!Array.isArray(presets)) return;
  const byId = new Map();
  for (const p of presets) {
    if (p && p.isCustom !== false) byId.set(p.id || Symbol(), p);
  }

  const db = getDb();
  transaction(() => {
    db.exec('DELETE FROM presets WHERE is_custom = 0');
    // 配置快照可能只包含当前模型的预设，保留未随快照提交的条目。
    for (const preset of byId.values()) saveUserPreset(preset);
  });
}

/**
 * 重置并清空所有用户自定义预设
 */
export function resetUserPresets() {
  const db = getDb();
  db.exec('DELETE FROM presets;');
  return true;
}

// ----------------- 模型收藏夹 (bookmarks) 接口 -----------------

const VALID_BOOKMARK_CATEGORIES = new Set(['chat', 'embedding', 'rerank', 'mmproj']);

export function normalizeBookmarkCategory(category) {
  const clean = typeof category === 'string' ? category.trim().toLowerCase() : '';
  return VALID_BOOKMARK_CATEGORIES.has(clean) ? clean : '';
}

export function inferBookmarkCategory(item = {}) {
  const explicit = normalizeBookmarkCategory(item.category);
  if (explicit) return explicit;
  const filename = String(item.filename || '');
  const repoId = String(item.repoId || item.repo_id || '');
  const tagsText = Array.isArray(item.tags) ? item.tags.join(' ') : '';
  const combined = `${filename} ${repoId} ${tagsText}`;
  if (/mmproj/i.test(filename) || /\bmmproj\b/i.test(tagsText)) return 'mmproj';
  if (item.recommendedParams?.reranking || /rerank/i.test(combined)) return 'rerank';
  if (item.recommendedParams?.embeddings || /embed|bge/i.test(combined)) return 'embedding';
  return 'chat';
}

/**
 * 获取所有收藏条目
 */
export function getAllBookmarks() {
  const db = getDb();
  const stmt = db.prepare('SELECT * FROM bookmarks ORDER BY rowid DESC');
  const rows = stmt.all();

  return rows.map(r => {
    let tags = [];
    try {
      const parsed = JSON.parse(r.tags || '[]');
      if (Array.isArray(parsed)) tags = parsed;
    } catch {}
    const category = normalizeBookmarkCategory(r.category) || inferBookmarkCategory({
      filename: r.filename,
      repoId: r.repo_id,
      tags
    });
    return {
      id: r.id,
      name: r.name,
      repoId: r.repo_id,
      filename: r.filename,
      sourceUrl: r.source_url || '',
      description: r.description || '',
      tags,
      size: (r.size && r.size.trim()) ? r.size : '未知',
      category,
      supportsVision: category === 'chat' && Boolean(r.supports_vision),
      mmprojFilename: category === 'chat' ? (r.mmproj_filename || '') : '',
      addedAt: r.added_at,
      updatedAt: r.updated_at
    };
  });
}

/**
 * 保存或更新单条收藏
 */
export function saveBookmark(bookmark) {
  const db = getDb();
  const now = new Date().toISOString();
  const category = inferBookmarkCategory(bookmark);
  const supportsVision = category === 'chat' && Boolean(bookmark.supportsVision) ? 1 : 0;
  const mmprojFilename = category === 'chat' && typeof bookmark.mmprojFilename === 'string'
    ? bookmark.mmprojFilename.trim()
    : '';

  // 优先按 id 查找（编辑模式），其次按同 repoId + filename 去重更新
  const existingById = bookmark.id
    ? db.prepare('SELECT id FROM bookmarks WHERE id = ?').get(bookmark.id)
    : null;
  const existingByFile = db.prepare('SELECT id FROM bookmarks WHERE repo_id = ? AND filename = ?')
    .get(bookmark.repoId, bookmark.filename);
  const existing = existingById || existingByFile;

  if (existing) {
    const updateStmt = db.prepare(`
      UPDATE bookmarks SET
        name = ?,
        repo_id = ?,
        filename = ?,
        source_url = ?,
        description = ?,
        tags = ?,
        size = ?,
        category = ?,
        supports_vision = ?,
        mmproj_filename = ?,
        updated_at = ?
      WHERE id = ?
    `);
    updateStmt.run(
      bookmark.name || bookmark.filename,
      bookmark.repoId,
      bookmark.filename,
      bookmark.sourceUrl || '',
      bookmark.description || '',
      JSON.stringify(bookmark.tags || []),
      bookmark.size || '未知',
      category,
      supportsVision,
      mmprojFilename,
      now,
      existing.id
    );
  } else {
    const insertStmt = db.prepare(`
      INSERT INTO bookmarks (id, name, repo_id, filename, source_url, description, tags, size, category, supports_vision, mmproj_filename, added_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertStmt.run(
      bookmark.id || ('bm_' + Date.now() + Math.random().toString(36).substring(2, 6)),
      bookmark.name || bookmark.filename,
      bookmark.repoId,
      bookmark.filename,
      bookmark.sourceUrl || `hf://${bookmark.repoId}/${bookmark.filename}`,
      bookmark.description || '',
      JSON.stringify(bookmark.tags || []),
      bookmark.size || '未知',
      category,
      supportsVision,
      mmprojFilename,
      bookmark.addedAt || now,
      now
    );
  }

  return getAllBookmarks();
}

/**
 * 删除收藏条目
 */
export function deleteBookmark(id) {
  const db = getDb();
  const stmt = db.prepare('DELETE FROM bookmarks WHERE id = ?');
  stmt.run(id);
  return getAllBookmarks();
}

/**
 * 更新指定文件的体积大小
 */
export function updateBookmarkSize(filename, size) {
  if (!filename || !size) return false;
  const db = getDb();
  const stmt = db.prepare(`
    UPDATE bookmarks SET size = ?, updated_at = ?
    WHERE filename = ? AND (size != ? OR size IS NULL OR size = '未知')
  `);
  stmt.run(size, new Date().toISOString(), filename, size);
  return true;
}

/**
 * 获取 JSON 默认初始收藏列表 (只读模板)
 */
export function getDefaultBookmarks() {
  const list = JSON.parse(fs.readFileSync(DEFAULT_BOOKMARKS_JSON, 'utf8'));
  if (!Array.isArray(list) || list.some(item =>
    !item || !['repoId', 'filename'].every(key => typeof item[key] === 'string' && item[key].trim()) ||
    ['id', 'name', 'sourceUrl', 'description', 'size', 'addedAt', 'category', 'mmprojFilename'].some(key => item[key] != null && typeof item[key] !== 'string') ||
    (item.supportsVision != null && typeof item.supportsVision !== 'boolean') ||
    (item.tags != null && !(Array.isArray(item.tags) && item.tags.every(tag => typeof tag === 'string'))) ||
    (item.recommendedParams != null && (typeof item.recommendedParams !== 'object' || Array.isArray(item.recommendedParams)))
  )) throw new Error('默认收藏模板格式错误');
  return list;
}

function normalizeModelLookupKey(filename = '') {
  const normalized = String(filename).replaceAll('\\', '/').trim();
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

let recommendedParamsCache = null;

/**
 * 读取默认推荐收藏模板中的模型初始化启动参数 (只读)
 */
export function getRecommendedModelParamsMap() {
  try {
    const stat = fs.statSync(DEFAULT_BOOKMARKS_JSON);
    if (recommendedParamsCache && recommendedParamsCache.mtimeMs === stat.mtimeMs && recommendedParamsCache.size === stat.size) {
      return recommendedParamsCache.map;
    }
    const map = new Map();
    for (const item of getDefaultBookmarks()) {
      if (!item?.filename || !item.recommendedParams) continue;
      map.set(normalizeModelLookupKey(item.filename), { ...item.recommendedParams });
    }
    recommendedParamsCache = { mtimeMs: stat.mtimeMs, size: stat.size, map };
    return map;
  } catch {
    return new Map();
  }
}

export function getRecommendedModelParams(filename) {
  if (!filename) return null;
  const map = getRecommendedModelParamsMap();
  const normalized = normalizeModelLookupKey(filename);
  if (map.has(normalized)) return { ...map.get(normalized) };
  const base = path.posix.basename(normalized);
  return map.has(base) ? { ...map.get(base) } : null;
}

function insertDefaultBookmarks(db, defaultList) {
  const insertStmt = db.prepare(`
    INSERT INTO bookmarks (id, name, repo_id, filename, source_url, description, tags, size, category, supports_vision, mmproj_filename, added_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const now = new Date().toISOString();
  for (const item of defaultList) {
    const category = inferBookmarkCategory(item);
    const supportsVision = category === 'chat' && Boolean(item.supportsVision) ? 1 : 0;
    const mmprojFilename = category === 'chat' && typeof item.mmprojFilename === 'string' ? item.mmprojFilename.trim() : '';
    insertStmt.run(
      item.id || ('bm_' + Date.now() + Math.random().toString(36).substring(2, 6)),
      item.name || item.filename || '未命名',
      item.repoId || '',
      item.filename || '',
      item.sourceUrl || '',
      item.description || '',
      JSON.stringify(item.tags || []),
      item.size || '未知',
      category,
      supportsVision,
      mmprojFilename,
      item.addedAt || now,
      now
    );
  }
}

export function resetBookmarksToDefault() {
  const list = getDefaultBookmarks();
  const db = getDb();
  return transaction(() => {
    db.exec('DELETE FROM bookmarks');
    insertDefaultBookmarks(db, list);
    db.exec("UPDATE storage_state SET value='ready' WHERE key='bookmarks'");
    return getAllBookmarks();
  });
}

// ----------------- 模型元数据与状态管理 (model_metadata) 接口 -----------------

/**
 * 获取所有本地模型元数据字典 (以 filename 为键)
 */
export function getAllModelMetadata() {
  const db = getDb();
  const stmt = db.prepare('SELECT * FROM model_metadata');
  const rows = stmt.all();
  const map = {};
  for (const r of rows) {
    let parsedTags = [];
    let parsedLaunchParams = null;
    try {
      parsedTags = typeof r.tags === 'string' ? JSON.parse(r.tags) : (r.tags || []);
    } catch {}
    if (r.launch_params) {
      try {
        parsedLaunchParams = typeof r.launch_params === 'string' ? JSON.parse(r.launch_params) : r.launch_params;
      } catch {}
    }

    map[r.filename] = {
      filename: r.filename,
      customName: r.custom_name || '',
      apiAlias: r.api_alias || '',
      description: r.description || '',
      isHidden: r.is_hidden === 1,
      isBroken: r.is_broken === 1,
      tags: Array.isArray(parsedTags) ? parsedTags : [],
      launchParams: (parsedLaunchParams && typeof parsedLaunchParams === 'object') ? parsedLaunchParams : null,
      updatedAt: r.updated_at
    };
  }
  return map;
}

/**
 * 获取单个本地模型元数据
 */
export function getModelMetadata(filename) {
  if (!filename) return null;
  const db = getDb();
  const stmt = db.prepare('SELECT * FROM model_metadata WHERE filename = ?');
  const r = stmt.get(filename);
  if (!r) return null;

  let parsedTags = [];
  let parsedLaunchParams = null;
  try {
    parsedTags = typeof r.tags === 'string' ? JSON.parse(r.tags) : (r.tags || []);
  } catch {}
  if (r.launch_params) {
    try {
      parsedLaunchParams = typeof r.launch_params === 'string' ? JSON.parse(r.launch_params) : r.launch_params;
    } catch {}
  }

  return {
    filename: r.filename,
    customName: r.custom_name || '',
    apiAlias: r.api_alias || '',
    description: r.description || '',
    isHidden: r.is_hidden === 1,
    isBroken: r.is_broken === 1,
    tags: Array.isArray(parsedTags) ? parsedTags : [],
    launchParams: (parsedLaunchParams && typeof parsedLaunchParams === 'object') ? parsedLaunchParams : null,
    updatedAt: r.updated_at
  };
}

/**
 * 保存或更新单个模型元数据 (UPSERT)
 */
export function saveModelMetadata(filename, updates = {}) {
  if (!filename) return null;
  const db = getDb();
  const now = new Date().toISOString();
  
  const existingStmt = db.prepare('SELECT * FROM model_metadata WHERE filename = ?');
  const existing = existingStmt.get(filename);

  const apiAlias = updates.apiAlias ?? existing?.api_alias ?? '';
  const customName = updates.customName !== undefined ? updates.customName : (existing?.custom_name || '');
  const description = updates.description !== undefined ? updates.description : (existing?.description || '');
  const isHidden = updates.isHidden !== undefined ? (updates.isHidden ? 1 : 0) : (existing?.is_hidden || 0);
  const isBroken = updates.isBroken !== undefined ? (updates.isBroken ? 1 : 0) : (existing?.is_broken || 0);
  const tags = updates.tags !== undefined ? JSON.stringify(updates.tags) : (existing?.tags || '[]');
  const launchParams = updates.launchParams !== undefined
    ? (updates.launchParams && typeof updates.launchParams === 'object' ? JSON.stringify(updates.launchParams) : null)
    : (existing?.launch_params ?? null);

  const stmt = db.prepare(`
    INSERT INTO model_metadata (filename, custom_name, api_alias, description, is_hidden, is_broken, tags, launch_params, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(filename) DO UPDATE SET
      custom_name = excluded.custom_name,
      api_alias = excluded.api_alias,
      description = excluded.description,
      is_hidden = excluded.is_hidden,
      is_broken = excluded.is_broken,
      tags = excluded.tags,
      launch_params = excluded.launch_params,
      updated_at = excluded.updated_at
  `);

  stmt.run(filename, customName, apiAlias, description, isHidden, isBroken, tags, launchParams, now);
  return getAllModelMetadata();
}

