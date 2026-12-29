import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase } from './db.js';
import { execFileSync } from 'node:child_process';
import { restore, snapshot } from './dbBackup.js';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), '旧版配置-'));
  const file = path.join(dir, 'winllamacppdeck.db');
  const backups = path.join(dir, 'backups');
  const connections = [];
  t.after(() => {
    for (const db of connections) if (db.isOpen) db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  function open(fn = path => new DatabaseSync(path)) {
    const db = fn(file);
    connections.push(db);
    return db;
  }
  return { file, backups, open };
}

const legacy = `
  PRAGMA journal_mode=WAL;
  CREATE TABLE user_settings(key TEXT PRIMARY KEY, value TEXT, updated_at TEXT);
  INSERT INTO user_settings VALUES ('custom', '"原配置"', 'yesterday');
  CREATE TABLE presets(id TEXT PRIMARY KEY, name TEXT, desc TEXT, tags TEXT, raw_command TEXT, params TEXT, is_custom INTEGER, updated_at TEXT);
  INSERT INTO presets(id,name,params) VALUES ('1','个人方案','{"ctxSize":4096}');
  CREATE TABLE bookmarks(id TEXT PRIMARY KEY, name TEXT, repo_id TEXT, filename TEXT, source_url TEXT, description TEXT, tags TEXT, size TEXT, added_at TEXT, updated_at TEXT);
  INSERT INTO bookmarks(id,name,repo_id,filename) VALUES ('mine','我的收藏','local/model','custom.gguf');
  CREATE TABLE model_metadata(filename TEXT PRIMARY KEY, custom_name TEXT, description TEXT, is_hidden INTEGER, is_broken INTEGER, tags TEXT, updated_at TEXT);
  INSERT INTO model_metadata(filename,custom_name,is_hidden) VALUES ('custom.gguf','别名',1);
  CREATE TABLE future_data(extra TEXT);
  INSERT INTO future_data VALUES ('保留');
`;
const setting = db => db.prepare('SELECT value FROM user_settings').get().value;
const hasPriority = db => db.prepare('PRAGMA table_info(presets)').all().some(c => c.name === 'priority');

test('WAL migration preserves user data, snapshots once and supports reversible offline restore', async t => {
  const { file, backups, open } = fixture(t);
  const original = open();
  original.exec(legacy);
  assert.ok(fs.statSync(file + '-wal').size > 0);
  const db = open(openDatabase);
  original.close();
  assert.equal(setting(db), '"原配置"');
  assert.equal(db.prepare('SELECT priority FROM presets').get().priority, 50);
  assert.equal(db.prepare('SELECT params FROM presets').get().params, '{"ctxSize":4096}');
  assert.equal(db.prepare("SELECT name FROM bookmarks WHERE id='mine'").get().name, '我的收藏');
  assert.equal(db.prepare('SELECT is_hidden FROM model_metadata').get().is_hidden, 1);
  assert.equal(db.prepare('SELECT extra FROM future_data').get().extra, '保留');
  db.exec("UPDATE user_settings SET value='later'; DELETE FROM bookmarks");
  db.close();
  const again = open(openDatabase);
  assert.equal(again.prepare('SELECT count(*) AS n FROM bookmarks').get().n, 0);
  again.close();
  const files = fs.readdirSync(backups);
  assert.equal(files.length, 1);
  const previous = await restore(file, files[0]);
  const restored = open();
  assert.equal(setting(restored), '"原配置"');
  assert.equal(hasPriority(restored), false);
  restored.close();
  await restore(file, path.basename(previous));
  const reverted = open();
  assert.equal(setting(reverted), 'later');
  assert.ok(hasPriority(reverted));
});

test('failed upgrade rolls back schema and data and can retry', t => {
  const { backups, open } = fixture(t);
  const db = open();
  db.exec(legacy + "CREATE TRIGGER deny BEFORE UPDATE ON bookmarks BEGIN SELECT RAISE(ABORT, 'denied'); END;");
  assert.throws(() => open(openDatabase), /denied/);
  assert.equal(hasPriority(db), false);
  assert.equal(setting(db), '"原配置"');
  assert.equal(fs.readdirSync(backups).length, 1);
  db.exec('DROP TRIGGER deny');
  assert.ok(hasPriority(open(openDatabase)));
});

test('unwritable backup location blocks changes', t => {
  const { backups, open } = fixture(t);
  const db = open();
  db.exec(legacy);
  fs.writeFileSync(backups, 'blocked');
  assert.throws(() => open(openDatabase), /backups/);
  assert.equal(hasPriority(db), false);
});

test('new database has no backup and invalid restore cannot replace it', async t => {
  const { file, backups, open } = fixture(t);
  const db = open(openDatabase);
  db.exec("INSERT INTO user_settings VALUES ('x','keep','today')");
  db.close();
  assert.ok(!fs.existsSync(backups));
  fs.mkdirSync(backups);
  fs.writeFileSync(path.join(backups, 'migration-bad.db'), 'corrupt');
  await assert.rejects(restore(file, 'migration-bad.db'));
  await assert.rejects(restore(file, '../winllamacppdeck.db'));
  assert.equal(setting(open()), 'keep');
});

test('portable restore targets sibling config even outside launcher environment', t => {
  const { file, open } = fixture(t);
  const root = path.dirname(file);
  const server = path.join(root, 'app', 'server');
  const config = path.join(root, 'config');
  fs.mkdirSync(server, { recursive: true });
  fs.mkdirSync(config);
  for (const name of ['restoreDb.mjs', 'dbBackup.js', 'paths.js']) {
    fs.copyFileSync(new URL(name, import.meta.url), path.join(server, name));
  }
  const target = path.join(config, 'winllamacppdeck.db');
  const db = open(() => new DatabaseSync(target));
  db.exec(legacy);
  const saved = snapshot(target, 'migration');
  db.exec('DELETE FROM user_settings');
  db.close();
  const childEnv = { ...process.env, LLAMA_DESKTOP: '0' };
  delete childEnv.NODE_TEST_CONTEXT;
  execFileSync(process.execPath, [path.join(server, 'restoreDb.mjs'), '--offline-portable', path.basename(saved)],
    { cwd: root, env: childEnv, stdio: 'ignore' });
  assert.equal(setting(open(() => new DatabaseSync(target))), '"原配置"');
  assert.ok(!fs.existsSync(path.join(server, 'config')));
});

test('existing current database retains aliases, custom parameters and deliberately empty bookmarks', t => {
  const { open, backups } = fixture(t);
  const db = open(openDatabase);
  db.exec(`DELETE FROM bookmarks;
    INSERT INTO model_metadata(filename, api_alias, launch_params, updated_at)
    VALUES ('test.gguf','my-api','{"nGpuLayers":0}','now');
    INSERT INTO storage_state VALUES ('future_version','keep');`);
  db.close();
  const again = open(openDatabase);
  assert.equal(again.prepare('SELECT api_alias FROM model_metadata').get().api_alias, 'my-api');
  assert.equal(again.prepare('SELECT launch_params FROM model_metadata').get().launch_params, '{"nGpuLayers":0}');
  assert.equal(again.prepare('SELECT count(*) AS n FROM bookmarks').get().n, 0);
  assert.equal(again.prepare("SELECT value FROM storage_state WHERE key='future_version'").get().value, 'keep');
  assert.ok(!fs.existsSync(backups));
});
