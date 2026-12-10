const aliases = new Map(Object.entries({
  ngl: 'n-gpu-layers', c: 'ctx-size', t: 'threads', np: 'parallel', b: 'batch-size', fa: 'flash-attn',
  rerank: 'reranking', embedding: 'embeddings'
}));
const modelTypeKeys = new Set(['reranking', 'embeddings']);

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

export function normalizeModelParams(params = {}, filename = '') {
  const isRerankName = /rerank/i.test(filename);
  const isEmbedName = !isRerankName && /embed|bge/i.test(filename);
  const parseNum = (val, fallback) => {
    if (val == null || String(val).trim() === '') return fallback;
    const n = Number(val);
    return Number.isFinite(n) ? n : fallback;
  };

  const extraArgs = typeof params?.extraArgs === 'string' ? params.extraArgs.trim() : '';
  const extraOptions = new Map(readExtraOptions(extraArgs));
  const typeEnabled = (key, inferred) => {
    if (params?.[key] !== undefined) return Boolean(params[key]);
    const arg = extraOptions.get(key);
    return arg === undefined ? inferred : ['true', '1', 'on'].includes(arg.toLowerCase());
  };
  const reranking = typeEnabled('reranking', isRerankName);
  const embeddings = !reranking && typeEnabled('embeddings', isEmbedName);

  return {
    nGpuLayers: parseNum(params?.nGpuLayers, 99),
    ctxSize: parseNum(params?.ctxSize, 8000),
    batchSize: parseNum(params?.batchSize, 2048),
    threads: parseNum(params?.threads, 8),
    parallel: parseNum(params?.parallel, 1),
    flashAttn: Boolean(params?.flashAttn),
    cacheTypeK: params?.cacheTypeK || 'f16',
    cacheTypeV: params?.cacheTypeV || 'f16',
    mcpProxy: Boolean(params?.mcpProxy),
    embeddings,
    reranking,
    extraArgs
  };
}

export function resolveModelParams(globalParams, overrides, filename) {
  return normalizeModelParams({
    ...globalParams,
    embeddings: undefined,
    reranking: undefined,
    extraArgs: stripModelTypeArgs(globalParams?.extraArgs),
    ...overrides
  }, filename);
}
