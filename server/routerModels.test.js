import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getDefaultBookmarks, getRecommendedModelParams } from './db.js';
import { parseHfInput } from './hfDownloader.js';
import { llamaManager } from './llamaManager.js';
import { resolveModelParams } from '../src/utils/launchArgs.js';

test('默认收藏保留 3 个对话、4 个 RAG 和 1 个视觉投影条目', () => {
  const bookmarks = getDefaultBookmarks();
  assert.deepEqual(bookmarks.map(bm => bm.id), ['bm-1', 'bm-2', 'bm-4', 'bm-5', 'bm-6', 'bm-7', 'bm-8', 'bm-9']);
  for (const bm of bookmarks) {
    assert.ok(['chat', 'embedding', 'rerank', 'mmproj'].includes(bm.category));
    if (bm.category !== 'mmproj') {
      assert.equal(bm.name, bm.repoId);
    }
  }
  const qwen35 = bookmarks.find(bm => bm.filename === 'Qwen3.5-9B-Q4_K_M.gguf');
  assert.equal(qwen35.category, 'chat');
  assert.equal(qwen35.supportsVision, true);
  assert.equal(qwen35.mmprojFilename, 'mmproj-F16.gguf');

  const qwen35Mmproj = bookmarks.find(bm => bm.filename === 'mmproj-F16.gguf');
  assert.ok(qwen35Mmproj);
  assert.equal(qwen35Mmproj.repoId, 'unsloth/Qwen3.5-9B-GGUF');
  assert.equal(qwen35Mmproj.category, 'mmproj');

  const base9b = getRecommendedModelParams('Qwen3.5-9B-Q4_K_M.gguf');
  assert.equal(base9b.ctxSize, 32768);
  assert.equal(base9b.flashAttn, true);
  assert.equal(base9b.cacheTypeK, 'q4_0');
  assert.equal(base9b.cacheTypeV, 'q4_0');
  assert.equal(base9b.threads, undefined);

  const distill = getRecommendedModelParams('subdir/Qwen3.5-9B-distill-r036-Q4_K_M.gguf');
  assert.equal(distill.ctxSize, 32768);
  assert.equal(distill.cacheTypeK, 'q4_0');

  const embed8b = getRecommendedModelParams('Qwen3-Embedding-8B-Q4_K_M.gguf');
  assert.equal(embed8b.ctxSize, 8192);
  assert.equal(embed8b.flashAttn, false);
  assert.equal(embed8b.embeddings, true);

  const embedSmall = getRecommendedModelParams('Qwen3-Embedding-0.6B-Q8_0.gguf');
  assert.equal(embedSmall.ctxSize, 8192);
  assert.equal(embedSmall.embeddings, true);

  const rerankQwen = getRecommendedModelParams('qwen3-reranker-0.6b-q8_0.gguf');
  assert.equal(rerankQwen.ctxSize, 8192);
  assert.equal(rerankQwen.reranking, true);

  const rerankGte = getRecommendedModelParams('gte-multilingual-reranker-base-Q8_0.gguf');
  assert.equal(rerankGte.ctxSize, 8192);
  assert.equal(rerankGte.reranking, true);

  assert.equal(getRecommendedModelParams('unknown-custom-model.gguf'), null);
});

test('解析 HuggingFace 链接时默认使用仓库标识作为展示名称', () => {
  const parsed = parseHfInput('https://huggingface.co/XxACCOxX/Qwen4-distill-qwen3.5-9b/blob/main/Qwen3.5-9B-distill-r036-Q4_K_M.gguf');
  assert.equal(parsed.suggestedName, 'XxACCOxX/Qwen4-distill-qwen3.5-9b');
  const example = parseHfInput('hf download hf://unsloth/Qwen3.5-9B-GGUF/Qwen3.5-9B-Q4_K_M.gguf');
  assert.equal(example.suggestedName, 'unsloth/Qwen3.5-9B-GGUF');
});

test('参数解析按 全局默认 < 推荐初始化 < SQLite记忆 < 本次覆盖 生效并继承全局线程数', () => {
  const globalParams = { nGpuLayers: 99, ctxSize: 8000, threads: 12, flashAttn: false, cacheTypeK: 'f16', cacheTypeV: 'f16' };
  const model = {
    filename: 'Qwen3.5-9B-Q4_K_M.gguf',
    recommendedParams: getRecommendedModelParams('Qwen3.5-9B-Q4_K_M.gguf')
  };

  const fromRecommended = resolveModelParams(globalParams, null, model);
  assert.equal(fromRecommended.ctxSize, 32768);
  assert.equal(fromRecommended.threads, 12);
  assert.equal(fromRecommended.flashAttn, true);
  assert.equal(fromRecommended.cacheTypeK, 'q4_0');

  const fromSaved = resolveModelParams(globalParams, { ctxSize: 16384, cacheTypeK: 'q8_0', cacheTypeV: 'q8_0' }, model);
  assert.equal(fromSaved.ctxSize, 16384);
  assert.equal(fromSaved.cacheTypeK, 'q8_0');
  assert.equal(fromSaved.threads, 12);
});

test('路由模式仅在系统临时目录生成合并 INI，正确输出 RAG 与对话模型参数并在停止后清理', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'router-models-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const recFile = path.join(dir, 'Qwen3.5-9B-Q4_K_M.gguf');
  const mmprojFile = path.join(dir, 'mmproj-F16.gguf');
  const embedFile = path.join(dir, 'Qwen3-Embedding-0.6B-Q8_0.gguf');
  const rerankFile = path.join(dir, 'gte-multilingual-reranker-base-Q8_0.gguf');
  for (const f of [recFile, mmprojFile, embedFile, rerankFile]) fs.writeFileSync(f, 'stub');

  const manager = new llamaManager.constructor();
  const iniPath = manager.generateRouterPresetIni([
    {
      filename: 'Qwen3.5-9B-Q4_K_M.gguf',
      fullPath: recFile,
      recommendedParams: getRecommendedModelParams('Qwen3.5-9B-Q4_K_M.gguf'),
      launchParams: { mmproj: 'mmproj-F16.gguf' }
    },
    {
      filename: 'mmproj-F16.gguf',
      fullPath: mmprojFile,
      isMmprojModel: true,
      launchParams: null
    },
    {
      filename: 'Qwen3-Embedding-0.6B-Q8_0.gguf',
      fullPath: embedFile,
      recommendedParams: getRecommendedModelParams('Qwen3-Embedding-0.6B-Q8_0.gguf'),
      launchParams: null
    },
    {
      filename: 'gte-multilingual-reranker-base-Q8_0.gguf',
      fullPath: rerankFile,
      recommendedParams: getRecommendedModelParams('gte-multilingual-reranker-base-Q8_0.gguf'),
      launchParams: null
    }
  ], { nGpuLayers: 99, ctxSize: 8000, threads: 10, flashAttn: false, cacheTypeK: 'f16', cacheTypeV: 'f16' });

  const content = fs.readFileSync(iniPath, 'utf8');
  assert.equal(content.startsWith('\uFEFF'), false);
  assert.doesNotMatch(content, /\[mmproj-F16\]/);
  assert.match(content, /\[Qwen3\.5-9B-Q4_K_M\][\s\S]*ctx-size = 32768[\s\S]*threads = 10[\s\S]*cache-type-k = q4_0[\s\S]*mmproj = /);
  assert.match(content, /\[Qwen3-Embedding-0\.6B-Q8_0\][\s\S]*ctx-size = 8192[\s\S]*embeddings = true/);
  assert.match(content, /\[gte-multilingual-reranker-base-Q8_0\][\s\S]*ctx-size = 8192[\s\S]*reranking = true/);

  manager.cleanup();
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(fs.existsSync(iniPath), false);
});
