const aliases = new Map(Object.entries({
  ngl: 'n-gpu-layers', c: 'ctx-size', t: 'threads', np: 'parallel', b: 'batch-size', fa: 'flash-attn',
  rerank: 'reranking', embedding: 'embeddings'
}));
const modelTypeKeys = new Set(['reranking', 'embeddings']);
const ENCODER_ONLY_ARCHS = new Set(['bert', 'nomic-bert', 'jina-bert-v2', 'roberta', 'xlm-roberta', 'neo-bert', 'modern-bert']);
const PURE_RECURRENT_ARCHS = new Set(['mamba', 'mamba2', 'rwkv6', 'rwkv6qwen2', 'rwkv7']);

function splitArgs(input) {
  return input.match(/(?:"(?:[^"\\]|\\[\s\S])*"|'[^']*'|[^\s"'])+/g) || [];
}

function unquote(word) {
  return word.replace(/"((?:[^"\\]|\\[\s\S])*)"|'([^']*)'/g, (_, double, single) =>
    double === undefined ? single : double.replace(/\\"/g, '"'));
}

export function tokenizeArgs(input) {
  return splitArgs(input).map(unquote);
}

export function readExtraOptions(input) {
  const tokens = splitArgs(input);
  const options = [];
  for (let i = 0; i < tokens.length; i++) {
    const raw = [tokens[i]];
    const match = /^--?([a-z][\w-]*)(?:=([\s\S]*))?$/i.exec(unquote(raw[0]));
    if (!match) continue;
    const next = tokens[i + 1];
    let value = match[2];
    if (value === undefined && next !== undefined && (!next.startsWith('-') || /^-(?:\d|\.\d)/.test(next))) {
      raw.push(tokens[++i]);
      value = unquote(next);
    }
    options.push([aliases.get(match[1]) || match[1], value ?? 'true', raw.join(' ')]);
  }
  return options;
}

export function stripModelTypeArgs(input) {
  if (typeof input !== 'string') return '';
  const options = readExtraOptions(input);
  return options.some(([key]) => modelTypeKeys.has(key))
    ? options.filter(([key]) => !modelTypeKeys.has(key)).map(([, , raw]) => raw).join(' ')
    : input;
}

/**
 * 基于 GGUF 元数据与文件名推导模型角色及各启动参数的支持能力
 */
export function getModelCapabilities(modelOrFilename = '', currentParams = {}) {
  const isObj = Boolean(modelOrFilename && typeof modelOrFilename === 'object');
  const filename = isObj ? (modelOrFilename.filename || '') : String(modelOrFilename || '');
  const ggufMeta = isObj ? (modelOrFilename.ggufMeta || null) : null;
  const arch = typeof ggufMeta?.architecture === 'string' ? ggufMeta.architecture.toLowerCase() : '';
  const poolingType = ggufMeta?.poolingType;

  const isEncoderOnly = Boolean(arch && ENCODER_ONLY_ARCHS.has(arch));
  const isPureRecurrent = Boolean(
    (arch && PURE_RECURRENT_ARCHS.has(arch)) ||
    (ggufMeta?.hasSsm && ggufMeta?.headCount === 0)
  );

  const isMmproj = Boolean(
    (isObj && modelOrFilename.isMmprojModel) ||
    arch === 'clip' ||
    /mmproj/i.test(filename)
  );
  const isRerank = !isMmproj && Boolean(
    (isObj && modelOrFilename.isRerankModel) ||
    poolingType === 4 ||
    (poolingType == null && /rerank/i.test(filename))
  );
  const isEmbedding = !isMmproj && !isRerank && Boolean(
    (isObj && modelOrFilename.isEmbeddingModel) ||
    (poolingType >= 1 && poolingType <= 3) ||
    isEncoderOnly ||
    (poolingType == null && /embed|bge/i.test(filename))
  );

  const role = isMmproj ? 'mmproj' : isRerank ? 'rerank' : isEmbedding ? 'embedding' : 'chat';
  const hasKvCache = role === 'chat' && !isEncoderOnly && !isPureRecurrent;
  const supportsFlashAttn = !isEncoderOnly && !isPureRecurrent;
  const effectiveFlashAttn = supportsFlashAttn && Boolean(currentParams?.flashAttn);
  const maxContextLength = Number.isFinite(ggufMeta?.contextLength) && ggufMeta.contextLength > 0
    ? ggufMeta.contextLength
    : null;

  const kvDisabledReason = role === 'rerank'
    ? '精排重排模型为单次前向打分，无自回归生成 KV 缓存'
    : role === 'embedding'
    ? '向量嵌入模型为单次前向池化，无自回归生成 KV 缓存'
    : isPureRecurrent
    ? '纯循环/SSM 架构无注意力 KV 缓存'
    : isEncoderOnly
    ? '纯编码器架构无生成 KV 缓存'
    : '';

  return {
    role,
    architecture: arch || null,
    maxContextLength,
    flashAttn: {
      supported: supportsFlashAttn,
      reason: isPureRecurrent
        ? '纯循环/SSM 架构无注意力层，不支持 Flash Attention'
        : isEncoderOnly
        ? '纯编码器架构不适用 Flash Attention'
        : ''
    },
    cacheTypeK: {
      supported: hasKvCache,
      reason: kvDisabledReason
    },
    cacheTypeV: {
      supported: hasKvCache && effectiveFlashAttn,
      requiresFlashAttn: hasKvCache && !effectiveFlashAttn,
      reason: !hasKvCache
        ? kvDisabledReason
        : !effectiveFlashAttn
        ? 'llama.cpp 要求先开启 Flash Attention (-fa on) 后才能量化 KV Cache V'
        : ''
    },
    mcpProxy: {
      supported: role === 'chat',
      reason: role === 'rerank'
        ? '精排重排模型不支持 WebUI 对话及 MCP 代理'
        : role === 'embedding'
        ? '向量嵌入模型不支持 WebUI 对话及 MCP 代理'
        : ''
    },
    embeddings: {
      supported: role === 'embedding',
      forced: role === 'embedding',
      reason: role === 'embedding'
        ? '专用向量嵌入模型已自动锁定启用 --embeddings'
        : role === 'rerank'
        ? '精排重排模型不支持 --embeddings 模式'
        : '仅专用向量模型支持（普通对话模型开启会导致无法聊天）'
    },
    reranking: {
      supported: role === 'rerank',
      forced: role === 'rerank',
      reason: role === 'rerank'
        ? '专用精排重排模型已自动锁定启用 --reranking'
        : role === 'embedding'
        ? '向量嵌入模型不支持 --reranking 模式'
        : '仅专用 Rerank 精排模型支持（普通对话模型无重排打分头）'
    },
    mmproj: {
      supported: role === 'chat',
      reason: role === 'chat'
        ? ''
        : role === 'rerank'
        ? '精排重排模型不支持挂载视觉投影文件'
        : role === 'embedding'
        ? '向量嵌入模型不支持挂载视觉投影文件'
        : '视觉投影文件需挂载到主力对话模型上使用'
    }
  };
}

export function normalizeModelParams(params = {}, modelOrFilename = '') {
  const parseNum = (val, fallback) => {
    if (val == null || String(val).trim() === '') return fallback;
    const n = Number(val);
    return Number.isFinite(n) ? n : fallback;
  };

  const extraArgs = typeof params?.extraArgs === 'string' ? params.extraArgs.trim() : '';
  const caps = getModelCapabilities(modelOrFilename, { flashAttn: Boolean(params?.flashAttn) });
  const flashAttn = caps.flashAttn.supported ? Boolean(params?.flashAttn) : false;
  const cacheTypeK = caps.cacheTypeK.supported ? (params?.cacheTypeK || 'f16') : 'f16';
  const cacheTypeV = (caps.cacheTypeK.supported && flashAttn) ? (params?.cacheTypeV || 'f16') : 'f16';
  const mcpProxy = caps.mcpProxy.supported ? Boolean(params?.mcpProxy) : false;
  const reranking = caps.reranking.forced;
  const embeddings = !reranking && caps.embeddings.forced;
  const mmproj = caps.mmproj.supported && typeof params?.mmproj === 'string' ? params.mmproj.trim() : '';

  return {
    nGpuLayers: parseNum(params?.nGpuLayers, 99),
    ctxSize: parseNum(params?.ctxSize, 8000),
    batchSize: parseNum(params?.batchSize, 2048),
    threads: parseNum(params?.threads, 8),
    parallel: parseNum(params?.parallel, 1),
    flashAttn,
    cacheTypeK,
    cacheTypeV,
    mcpProxy,
    embeddings,
    reranking,
    mmproj,
    extraArgs
  };
}

export function resolveModelParams(globalParams, overrides, modelOrFilename) {
  const recommended = (
    modelOrFilename &&
    typeof modelOrFilename === 'object' &&
    modelOrFilename.recommendedParams &&
    typeof modelOrFilename.recommendedParams === 'object'
  ) ? modelOrFilename.recommendedParams : null;
  return normalizeModelParams({
    ...globalParams,
    embeddings: undefined,
    reranking: undefined,
    extraArgs: stripModelTypeArgs(globalParams?.extraArgs),
    ...recommended,
    ...overrides
  }, modelOrFilename);
}
