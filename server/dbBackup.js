import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';
import { randomUUID } from 'node:crypto';

function validate(db) {
  const rows = db.prepare('PRAGMA integrity_check').all();
  if (rows.length !== 1 || rows[0].integrity_check !== 'ok') throw new Error('数据库完整性检查失败');
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name IN ('user_settings','bookmarks','presets','model_metadata')").get()) {
    throw new Error('未识别的控制台数据库');
  }
}

// Independent reader includes committed WAL pages. The migration holds BEGIN IMMEDIATE
// on its own connection, so no other writer can change the snapshot before upgrade.
export function snapshot(file, reason) {
  const dir = path.join(path.dirname(file), 'backups');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const target = path.join(dir, reason + '-' + new Date().toISOString().replaceAll(':', '-') + '-' + randomUUID() + '.db');
  const temp = target + '.part';
  const source = new DatabaseSync(file, { readOnly: true });
  try {
    source.prepare('VACUUM INTO ?').run(temp);
    const copy = new DatabaseSync(temp, { readOnly: true });
    try { validate(copy); } finally { copy.close(); }
    fs.renameSync(temp, target);
    return target;
  } finally {
    source.close();
    fs.rmSync(temp, { force: true });
  }
}

// Offline only. SQLite's backup API commits the destination as one transaction.
export async function restore(file, name) {
  if (!/^(migration|restore)-[a-zA-Z0-9.-]+\.db$/.test(name)) throw new Error('请指定 backups 下的备份文件名');
  const input = path.join(path.dirname(file), 'backups', name);
  const source = new DatabaseSync(input, { readOnly: true });
  try {
    validate(source);
    const previous = fs.existsSync(file) && fs.statSync(file).size ? snapshot(file, 'restore') : null;
    if (previous) console.log('恢复前快照', previous);
    await backup(source, file);
    return previous;
  } finally {
    source.close();
  }
}
