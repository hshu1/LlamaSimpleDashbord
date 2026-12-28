import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { resumeOptions } from '../src/components/downloads/mirrors.js';
import { inferBookmarkCategoryClient, fuzzyMatchBookmark } from '../src/components/downloads/catalog.js';

test('恢复下载保留原站点，未切换时不发送其他镜像的临时令牌', () => {
  const job = { restored: true, endpoint: 'https://original.example' };
  const saved = 'https://mirror.example';
  assert.deepEqual(resumeOptions(job, saved + '/', saved, 'private', false), { endpoint: job.endpoint });
  assert.deepEqual(resumeOptions(job, saved, saved, 'private', true), { endpoint: job.endpoint, token: '' });
  assert.deepEqual(resumeOptions(job, 'https://new.example/', saved, ' temp ', false),
    { endpoint: 'https://new.example', token: 'temp' });
  assert.deepEqual(resumeOptions({}, saved, saved, '', false), { endpoint: saved, token: undefined });
});

test('收藏分类优先保留用户设置，搜索覆盖投影文件和向量模型', () => {
  assert.equal(inferBookmarkCategoryClient({ filename: 'bge-m3.gguf', category: 'chat' }), 'chat');
  assert.equal(inferBookmarkCategoryClient({ filename: 'bge-reranker.gguf' }), 'rerank');
  assert.ok(fuzzyMatchBookmark({ filename: 'mmproj-F16.gguf' }, '投影 F16'));
  assert.ok(fuzzyMatchBookmark({ filename: 'bge-m3.gguf' }, '向量 BGE'));
  assert.ok(!fuzzyMatchBookmark({ filename: 'bge-m3.gguf' }, '投影'));
});

test('首页、下载面板和弹窗可用旧配置渲染', async t => {
  const vite = await createServer({ configFile: false, server: { middlewareMode: true, watch: null, hmr: false },
    optimizeDeps: { noDiscovery: true, include: [] } });
  t.after(() => vite.close());
  async function render(name, props) {
    const { default: Component } = await vite.ssrLoadModule('/src/components/' + name + '.jsx');
    return renderToStaticMarkup(createElement(Component, props));
  }
  const model = { filename: 'alpha.gguf', size: '1 MB', sizeBytes: 1048576, launchParams: { ctxSize: 7777 } };
  const common = { config: { defaultHost: '127.0.0.1', defaultPort: 8080 },
    models: [model], serverStatus: { status: 'STOPPED' }, logs: [] };
  const home = await render('HomeView', common);
  assert.match(home, /alpha\.gguf/);
  assert.match(home, /value="7777"/);
  assert.match(home, /three-column-grid/);
  const modal = await render('DownloadTab', { ...common, isOpen: true });
  for (const label of ['快捷解析与下载', '模型收藏库', '本地已有模型', '实时下载任务', '保存为默认']) {
    assert.ok(modal.includes(label), label);
  }
  const bookmark = { id: 'legacy', filename: model.filename, name: '旧收藏', repoId: 'test/repo', tags: [] };
  const bookmarks = await render('downloads/BookmarkPanel', { ...common, bookmarks: [bookmark],
    bookmarkFilter: 'DOWNLOADED', bookmarkCategoryFilter: 'ALL', bookmarkSearch: '' });
  assert.match(bookmarks, /旧收藏/);
  const local = await render('downloads/LocalModelsPanel', { ...common,
    localCategoryFilter: 'ALL', localFilter: 'ALL', localSearch: 'alpha' });
  assert.match(local, /alpha\.gguf/);
  const jobs = await render('downloads/JobsPanel', { jobsFilter: 'PAUSED', downloadingCount: 0, pausedCount: 1,
    downloadJobs: [{ id: 'x', filename: 'paused.gguf', status: 'paused', progress: 42 }] });
  assert.match(jobs, /paused\.gguf/);
  assert.match(await render('downloads/EditBookmarkDialog', { editingBookmark: bookmark }), /旧收藏/);
  assert.match(await render('downloads/DeleteModelDialog', { modelToDelete: model }), /alpha\.gguf/);
});
