import test from 'node:test';
import path from 'node:path';
import { parseNvidia, parseDevices } from './hardware.js';
import { llamaManager } from './llamaManager.js';
import { selectCudaVersion } from './cudaAssets.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import {
  buildDirName,
  compareBuildTags,
  defaultRuntimeDir,
  ensureEnvironment,
  environmentCandidates,
  extractBuildTag,
  listRecentWindowsBuilds,
  parseWindowsAssets,
  resolveInstallBaseDir,
  resolveWindowsBuild,
  selectWindowsBuild
} from './environment.js';

test('空输出不代表 CPU 模式', () => {
  assert.equal(parseDevices('').verified, false);
  assert.deepEqual(parseDevices('Available devices:\r\n'), { verified: true, devices: [] });
  assert.equal(parseDevices('Available devices:\n  CUDA0: GPU (8123 MiB)').devices.length, 1);
});

test('按已加载模型分别记录 GPU 层数，重载后清除旧结果', () => {
  const manager = new llamaManager.constructor();
  manager.status = 'RUNNING';
  manager.routerModels = ['a', 'b'].map(id => ({ id, status: 'loaded' }));
  manager.trackOffload('load_tensors: offloaded 33/33 layers to GPU', 'a');
  manager.trackOffload('load_tensors: offloaded 0/25 layers to GPU', 'b');
  assert.deepEqual(manager.getStatus().gpuLayers, [{ id: 'a', layers: '33/33' }, { id: 'b', layers: '0/25' }]);
  manager.trackOffload('', 'a', true);
  assert.deepEqual(manager.getStatus().gpuLayers, [{ id: 'b', layers: '0/25' }]);
});

const releases = [
  { assets: [{ name: 'nightly-tag.txt' }] },
  { assets: [
    'llama-b123-bin-win-cpu-x64.zip',
    'llama-b123-bin-win-cpu-arm64.zip',
    'llama-b123-bin-win-cuda-13.5-x64.zip',
    'llama-b123-bin-win-cuda-12.4-x64.zip',
    'cudart-llama-bin-win-cuda-12.4-x64.zip'
  ].map(name => ({ name })) }
];

test('显卡型号、显存和驱动版本分别解析，无可用设备时不选 CUDA', () => {
  const header = '<driver_version>610.74</driver_version><cuda_umd_version>13.3</cuda_umd_version>';
  const gpu = '<gpu id="0"><product_name>RTX 4060</product_name><fb_memory_usage><total>8188 MiB</total></fb_memory_usage></gpu>';
  const result = parseNvidia(header + gpu);
  assert.equal(result.driver, '610.74');
  assert.equal(result.cuda, '13.3');
  assert.deepEqual(result.cards, [{ name: 'RTX 4060', memory: '8188 MiB' }]);
  assert.equal(parseNvidia(header).cuda, undefined);
  assert.equal(parseNvidia('').cards.length, 0);
});

test('独立脚本在没有 CUDA 时选择纯 CPU，提供更多版本时按驱动匹配', () => {
  const versions = new Map([['13.5', {}], ['13.3', {}], ['12.4', {}]]);
  assert.equal(selectCudaVersion(versions, 'auto', null).selected, null);
  assert.equal(selectCudaVersion(versions, 'auto', '11.8').selected, null);
  assert.equal(selectCudaVersion(versions, 'auto', '13.3').selected, '13.3');
  assert.equal(selectCudaVersion(versions, 'cpu', '13.3').selected, null);
});

test('匹配驱动支持的 CUDA 版本和同版本运行库', () => {
  const build = selectWindowsBuild(releases, 'x64', '13.3');
  assert.equal(build.label, 'CUDA 12.4');
  assert.equal(build.assets.length, 2);
  assert.ok(build.assets.every(asset => asset.name.endsWith('12.4-x64.zip')));
});

test('驱动过旧、未知或 ARM64 时匹配 CPU 包', () => {
  for (const [arch, driver] of [['x64', null], ['x64', '11.8'], ['arm64', '13.5']]) {
    const { assets } = selectWindowsBuild(releases, arch, driver);
    assert.equal(assets[0].name, 'llama-b123-bin-win-cpu-' + arch + '.zip');
  }
});

test('检测未保存的路径时，缺失程序不能回退到另一套安装', async () => {
  const executablePath = process.execPath;
  const requested = path.join(process.cwd(), 'missing-' + process.pid, 'llama-server.exe');
  const candidates = environmentCandidates(requested, executablePath, () => process.execPath);
  assert.deepEqual(candidates, [requested]);
  const result = await ensureEnvironment({ candidates, pinned: false });
  assert.equal(result.state, 'missing');
});

test('空路径和无效路径不触发自动搜索或回退到已保存的版本', () => {
  for (const input of ['', 'wrong/path', '//host/share/llama-server.exe']) {
    assert.deepEqual(environmentCandidates(input, process.execPath, () => assert.fail('不应自动搜索')), []);
  }
});

test('选到文件夹或错误文件时返回安装引导，不联网', async t => {
  const network = t.mock.method(globalThis, 'fetch', () => { throw new Error('检测不能联网'); });
  for (const file of [process.cwd(), process.execPath]) {
    const result = await ensureEnvironment({
      candidates: environmentCandidates(file, '', () => assert.fail('不应回退')),
      check: () => { throw new Error('错误的程序路径'); }
    });
    assert.equal(result.state, 'missing');
    assert.equal(result.canInstall, process.platform === 'win32' && ['x64', 'arm64'].includes(process.arch));
  }
  assert.equal(network.mock.callCount(), 0);
});

test('程序存在但版本无法识别时保留路径和诊断信息', async () => {
  const result = await ensureEnvironment({
    candidates: [process.execPath],
    check: file => file
  });
  assert.equal(result.state, 'error');
  assert.equal(result.executablePath, process.execPath);
  assert.match(result.message, /未识别到 llama-server 版本/);
});

test('本地缺少程序时仅报告缺失，不请求 GitHub', async t => {
  const network = t.mock.method(globalThis, 'fetch', () => { throw new Error('检测不能联网'); });
  const result = await ensureEnvironment({ candidates: [], pinned: false });
  assert.equal(result.state, 'missing');
  assert.equal(result.canInstall, process.platform === 'win32' && ['x64', 'arm64'].includes(process.arch));
  assert.equal(network.mock.callCount(), 0);
});

test('受环境变量约束的路径缺失时不下载替代程序', async () => {
  await assert.rejects(ensureEnvironment({ candidates: [], pinned: true }), /LLAMA_SERVER_EXECUTABLE/);
});

test('重启中断版本查询，不再发起备用下载', async t => {
  const controller = new AbortController();
  const network = t.mock.method(globalThis, 'fetch', (_, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
  const pending = resolveWindowsBuild('x64', null, () => {}, controller.signal);
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(network.mock.callCount(), 1);
});

const digest = 'sha256:' + 'a'.repeat(64);
const link = name => '<a href="/ggml-org/llama.cpp/releases/download/b123/' + name + '">ZIP</a>';

test('API 403 限流时从官方发布页取得 CUDA 和运行库校验值', async t => {
  const messages = [];
  const rows = releases[1].assets.map(a => '<li>' + link(a.name) + '<span>' + digest + '</span></li>').join('');
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.startsWith('https://api.github.com/')) {
      return new Response('', { status: 403, headers: { 'x-ratelimit-remaining': '0' } });
    }
    if (url.endsWith('/releases')) return new Response('<a href="/ggml-org/llama.cpp/releases/tag/b123">b123</a>');
    assert.equal(url, 'https://github.com/ggml-org/llama.cpp/releases/expanded_assets/b123');
    return new Response(rows);
  });
  const result = await resolveWindowsBuild('x64', '13.3', text => messages.push(text));
  assert.match(messages[0], /限流/);
  assert.equal(result.assets.length, 2);
  assert.ok(result.assets.every(a => a.digest === digest && a.name.endsWith('12.4-x64.zip')));
});

test('缺少校验值时不会误用相邻附件的摘要', () => {
  const rows = '<li>' + link('llama-b123-bin-win-cpu-x64.zip') + '</li><li>' + digest + '</li>';
  const [asset] = parseWindowsAssets(rows, 'b123');
  assert.equal(asset.digest, undefined);
  assert.deepEqual(parseWindowsAssets(rows, 'b124'), []);
});

test('版本号提取与比较兼容新旧格式', () => {
  assert.equal(extractBuildTag('1.2.0-dev (build 13739, commit 6ef95e020)'), 'b13739');
  assert.equal(extractBuildTag('9994 (abcdef12)'), 'b9994');
  assert.equal(extractBuildTag('', 'D:\\99_lamma\\lamma\\llama-b9994-bin-win-cuda-13.3-x64\\llama-server.exe'), 'b9994');
  assert.ok(compareBuildTags('b13739', 'b9994') > 0);
  assert.equal(compareBuildTags('b13739', 'b13739'), 0);
});

test('安装基础目录优先使用原版本同级目录，不存在时回退到项目默认目录', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'llama-env-test-'));
  try {
    const versionedDir = path.join(tmpRoot, 'llama-b9994-bin-win-cuda-13.3-x64');
    const plainDir = path.join(tmpRoot, 'custom_bin');
    fs.mkdirSync(versionedDir);
    fs.mkdirSync(plainDir);

    assert.equal(resolveInstallBaseDir(path.join(versionedDir, 'llama-server.exe')), tmpRoot);
    assert.equal(resolveInstallBaseDir(path.join(plainDir, 'llama-server.exe')), plainDir);
    assert.equal(resolveInstallBaseDir(path.join(tmpRoot, 'nonexistent', 'llama-server.exe')), defaultRuntimeDir);
    assert.equal(resolveInstallBaseDir(''), defaultRuntimeDir);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('查询最近 5 个版本在 API 限流时回退官方发布页并按顺序返回', async t => {
  const tags = ['b13739', 'b13738', 'b13737', 'b13736', 'b13735', 'b13734'];
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.startsWith('https://api.github.com/')) {
      return new Response('', { status: 403, headers: { 'x-ratelimit-remaining': '0' } });
    }
    if (url.endsWith('/releases')) {
      return new Response(tags.map(tag => `<a href="/ggml-org/llama.cpp/releases/tag/${tag}">${tag}</a>`).join(''));
    }
    const m = url.match(/expanded_assets\/(b\d+)$/);
    assert.ok(m);
    const tag = m[1];
    const html = [
      `llama-${tag}-bin-win-cuda-12.4-x64.zip`,
      `cudart-llama-bin-win-cuda-12.4-x64.zip`
    ].map(name => `<li><a href="/ggml-org/llama.cpp/releases/download/${tag}/${name}">ZIP</a><span>${digest}</span></li>`).join('');
    return new Response(html);
  });
  const list = await listRecentWindowsBuilds('x64', '13.4', 5);
  assert.equal(list.length, 5);
  assert.deepEqual(list.map(item => item.tag), tags.slice(0, 5));
  assert.equal(list[0].dirName, 'llama-b13739-bin-win-cuda-12.4-x64');
  assert.equal(buildDirName(list[0].assets, list[0].tag), 'llama-b13739-bin-win-cuda-12.4-x64');
});
