import { DatabaseSync } from 'node:sqlite';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const USER_CONFIG_DIR = path.join(__dirname, 'config');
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
  initSchema(dbInstance);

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
      added_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  // 4. 模型元数据与管理状态表 (支持隐藏、失效标记、自定义别名与备注)
  db.exec(`
    CREATE TABLE IF NOT EXISTS model_metadata (
      filename TEXT PRIMARY KEY,
      custom_name TEXT DEFAULT '',
      description TEXT DEFAULT '',
      is_hidden INTEGER DEFAULT 0,
      is_broken INTEGER DEFAULT 0,
      tags TEXT DEFAULT '[]',
      updated_at TEXT NOT NULL
    );
  `);
}

/**
 * 平滑迁移或初始化默认 JSON 文件数据到 SQLite
 */
function migrateLegacyJsonData(db) {
  try {
    const countQuery = db.prepare('SELECT COUNT(*) as count FROM bookmarks');
    const { count } = countQuery.get();
    if (count === 0 && fs.existsSync(DEFAULT_BOOKMARKS_JSON)) {
      try {
        const raw = fs.readFileSync(DEFAULT_BOOKMARKS_JSON, 'utf-8');
        const list = JSON.parse(raw);
        if (Array.isArray(list) && list.length > 0) {
          const insertStmt = db.prepare(`
            INSERT INTO bookmarks (id, name, repo_id, filename, source_url, description, tags, size, added_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `);
          for (const item of list) {
            insertStmt.run(
              item.id || ('bm_' + Date.now() + Math.random().toString(36).substring(2, 6)),
              item.name || item.filename || '未命名',
              item.repoId || '',
              item.filename || '',
              item.sourceUrl || '',
              item.description || '',
              JSON.stringify(item.tags || []),
              item.size || '未知',
              item.addedAt || new Date().toISOString(),
              new Date().toISOString()
            );
          }
          console.log(`[Storage] 已成功从 bookmarks.default.json 载入 ${list.length} 条默认收藏数据至 SQLite 数据库。`);
        }
      } catch (err) {
        console.error('[Storage] 自动载入默认 bookmarks 失败:', err);
      }
    }
  } catch (e) {
    console.error('[Storage] 迁移检查异常:', e);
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
  db.exec('DELETE FROM user_settings;');
  db.exec('DELETE FROM presets;');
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
      WHERE model_filename IS NULL OR model_filename = '' OR model_filename = ?
      ORDER BY priority DESC, updated_at DESC
    `);
    rows = stmt.all(modelFilename);
  } else {
    stmt = db.prepare('SELECT * FROM presets ORDER BY priority DESC, updated_at DESC');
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
  const db = getDb();
  db.exec('DELETE FROM presets;');

  const stmt = db.prepare(`
    INSERT INTO presets (id, name, desc, tags, raw_command, params, model_filename, priority, is_custom, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const now = new Date().toISOString();
  for (const p of presets) {
    const rawPriority = typeof p.priority === 'number' ? p.priority : parseFloat(p.priority);
    const priority = isNaN(rawPriority) ? 50.0 : Math.max(0, Math.min(100, parseFloat(rawPriority.toFixed(2))));
    const modelFilename = (p.modelFilename && p.modelFilename.trim() && p.modelFilename !== 'all') ? p.modelFilename.trim() : null;

    stmt.run(
      p.id || ('preset_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6)),
      p.name || p.id,
      p.desc || '',
      JSON.stringify(p.tags || []),
      p.rawCommand || '',
      JSON.stringify(p.params || {}),
      modelFilename,
      priority,
      p.isCustom !== false ? 1 : 0,
      p.createdAt || now,
      now
    );
  }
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

/**
 * 获取所有收藏条目
 */
export function getAllBookmarks() {
  const db = getDb();
  const stmt = db.prepare('SELECT * FROM bookmarks ORDER BY rowid DESC');
  const rows = stmt.all();

  return rows.map(r => ({
    id: r.id,
    name: r.name,
    repoId: r.repo_id,
    filename: r.filename,
    sourceUrl: r.source_url || '',
    description: r.description || '',
    tags: r.tags ? JSON.parse(r.tags) : [],
    size: (r.size && r.size.trim()) ? r.size : '未知',
    addedAt: r.added_at,
    updatedAt: r.updated_at
  }));
}

/**
 * 保存或更新单条收藏
 */
export function saveBookmark(bookmark) {
  const db = getDb();
  const now = new Date().toISOString();

  // 检查是否已存在同 repoId 和 filename 的记录
  const findStmt = db.prepare('SELECT id FROM bookmarks WHERE repo_id = ? AND filename = ?');
  const existing = findStmt.get(bookmark.repoId, bookmark.filename);

  if (existing) {
    const updateStmt = db.prepare(`
      UPDATE bookmarks SET
        name = ?,
        source_url = ?,
        description = ?,
        tags = ?,
        size = ?,
        updated_at = ?
      WHERE id = ?
    `);
    updateStmt.run(
      bookmark.name || bookmark.filename,
      bookmark.sourceUrl || '',
      bookmark.description || '',
      JSON.stringify(bookmark.tags || []),
      bookmark.size || '未知',
      now,
      existing.id
    );
  } else {
    const insertStmt = db.prepare(`
      INSERT INTO bookmarks (id, name, repo_id, filename, source_url, description, tags, size, added_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
  if (fs.existsSync(DEFAULT_BOOKMARKS_JSON)) {
    try {
      const raw = fs.readFileSync(DEFAULT_BOOKMARKS_JSON, 'utf-8');
      return JSON.parse(raw);
    } catch (e) {
      console.error('[Storage] 读取默认收藏夹 JSON 失败:', e);
    }
  }
  return [];
}

/**
 * 一键重置收藏夹为出厂默认 JSON 模板
 */
export function resetBookmarksToDefault() {
  const db = getDb();
  db.exec('DELETE FROM bookmarks;');

  const defaultList = getDefaultBookmarks();
  if (Array.isArray(defaultList) && defaultList.length > 0) {
    const insertStmt = db.prepare(`
      INSERT INTO bookmarks (id, name, repo_id, filename, source_url, description, tags, size, added_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const now = new Date().toISOString();
    for (const item of defaultList) {
      insertStmt.run(
        item.id || ('bm_' + Date.now() + Math.random().toString(36).substring(2, 6)),
        item.name || item.filename || '未命名',
        item.repoId || '',
        item.filename || '',
        item.sourceUrl || '',
        item.description || '',
        JSON.stringify(item.tags || []),
        item.size || '未知',
        item.addedAt || now,
        now
      );
    }
  }

  return getAllBookmarks();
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
    try {
      parsedTags = typeof r.tags === 'string' ? JSON.parse(r.tags) : (r.tags || []);
    } catch {}

    map[r.filename] = {
      filename: r.filename,
      customName: r.custom_name || '',
      description: r.description || '',
      isHidden: r.is_hidden === 1,
      isBroken: r.is_broken === 1,
      tags: Array.isArray(parsedTags) ? parsedTags : [],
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
  try {
    parsedTags = typeof r.tags === 'string' ? JSON.parse(r.tags) : (r.tags || []);
  } catch {}

  return {
    filename: r.filename,
    customName: r.custom_name || '',
    description: r.description || '',
    isHidden: r.is_hidden === 1,
    isBroken: r.is_broken === 1,
    tags: Array.isArray(parsedTags) ? parsedTags : [],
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

  const customName = updates.customName !== undefined ? updates.customName : (existing?.custom_name || '');
  const description = updates.description !== undefined ? updates.description : (existing?.description || '');
  const isHidden = updates.isHidden !== undefined ? (updates.isHidden ? 1 : 0) : (existing?.is_hidden || 0);
  const isBroken = updates.isBroken !== undefined ? (updates.isBroken ? 1 : 0) : (existing?.is_broken || 0);
  const tags = updates.tags !== undefined ? JSON.stringify(updates.tags) : (existing?.tags || '[]');

  const stmt = db.prepare(`
    INSERT INTO model_metadata (filename, custom_name, description, is_hidden, is_broken, tags, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(filename) DO UPDATE SET
      custom_name = excluded.custom_name,
      description = excluded.description,
      is_hidden = excluded.is_hidden,
      is_broken = excluded.is_broken,
      tags = excluded.tags,
      updated_at = excluded.updated_at
  `);

  stmt.run(filename, customName, description, isHidden, isBroken, tags, now);
  return getAllModelMetadata();
}

