import { createInterface } from 'node:readline';
import { spawn, execFile } from 'child_process';
import fs from 'fs';
import os from 'node:os';
import path from 'path';
import { randomUUID } from 'node:crypto';
import EventEmitter from 'events';
import http from 'http';
import { normalizeModelParams, resolveModelParams, readExtraOptions, tokenizeArgs } from '../src/utils/launchArgs.js';
import { defaultAlias, isValidAlias } from '../src/utils/modelNames.js';

function resolveEffectiveModelParams(globalParams, model, override) {
  const overrides = override
    ? { ...(model?.launchParams || null), ...override }
    : model?.launchParams;
  return resolveModelParams(globalParams, overrides, model);
}
/**
 * 提取并清洗模型别名（去除 .gguf 后缀并确保满足 INI / API 别名字符集）
 */
export function toModelAlias(filename = '') {
  const name = path.isAbsolute(filename) ? path.basename(filename) : filename.replace(/\\/g, '/');
  return defaultAlias(name);
}

function resolveValidatedAlias(filename, apiAlias) {
  const custom = typeof apiAlias === 'string' ? apiAlias.trim() : '';
  const alias = custom || toModelAlias(filename);
  if (!isValidAlias(alias) || alias.toLowerCase() === 'default') {
    throw new Error(`API 别名不合法，请在本地已有模型中修改 API 别名：${filename}`);
  }
  return alias;
}

/**
 * 生成参数签名，用于检测运行期间某模型的配置是否与当前 INI 不一致
 */
function buildParamsSignature(norm) {
  return JSON.stringify({
    nGpuLayers: norm.nGpuLayers,
    ctxSize: norm.ctxSize,
    batchSize: norm.batchSize,
    threads: norm.threads,
    parallel: norm.parallel,
    flashAttn: norm.flashAttn,
    cacheTypeK: norm.cacheTypeK,
    cacheTypeV: norm.cacheTypeV,
    mcpProxy: norm.mcpProxy,
    embeddings: norm.embeddings,
    reranking: norm.reranking,
    mmproj: norm.mmproj || '',
    extraArgs: norm.extraArgs
  });
}

export class LlamaManager extends EventEmitter {
  constructor() {
    super();
    this.process = null;
    this.status = 'STOPPED'; // STOPPED, STARTING, RUNNING, STOPPING, ERROR
    this.mode = 'router';    // 'router' | 'single'
    this.pid = null;
    this.activeModel = null;
    this.activeModelPath = null;
    this.currentParams = null;
    this.host = '127.0.0.1';
    this.port = 8080;
    this.startTime = null;
    this.errorMsg = null;
    this.logs = [];
    this.maxLogs = 2000;
    this.offloads = new Map();
    this.healthCheckTimer = null;
    this.modelsPollTimer = null;

    // Router 多模型状态追踪
    this.routerConfig = {
      modelsMax: 5,
      modelsAutoload: true,
      sleepIdleSeconds: -1
    };
    this.executablePath = '';
    this.modelsDir = '';
    this.routerModels = []; // [{ id, filename, status: 'unloaded'|'loading'|'loaded'|'failed', params }]
    this.appliedPresetSignatures = new Map(); // alias -> signature
    this.appliedModelParams = new Map();      // alias -> normalizedParams
    this.aliasToFilename = new Map();         // alias -> filename
    this.dirtyIniAliases = new Set();         // 运行中修改过参数但尚未刷新进 INI 的 alias
    this.pendingLoadAliases = new Set();      // 乐观标记正在请求加载中的 alias
    this.modelPollSequence = 0;
    this.appliedModelPoll = 0;
    this.initialLoads = null;
    this.startupWaiters = [];
    this.stopPromise = null;
    this.processClosedMap = new WeakMap();
  }

  addLog(content, source = 'stdout', modelId = null, modelStart = false) {
    const timestamp = new Date().toISOString();
    const logEntry = {
      id: Date.now() + Math.random().toString(36).substring(2, 6),
      time: timestamp,
      run: this.startTime,
      modelId,
      modelStart,
      source,
      content: content.toString()
    };

    this.logs.push(logEntry);
    if (this.logs.length > this.maxLogs) {
      this.logs.shift();
    }

    this.emit('log', logEntry);
  }

  /**
   * 获取本地可连接的 Host（Windows 上不能直接作为客户端连接 0.0.0.0 或 ::，需回退为 127.0.0.1）
   */
  getConnectHost() {
    if (!this.host || this.host === '0.0.0.0' || this.host === '::') {
      return '127.0.0.1';
    }
    return this.host;
  }

  getStatus() {
    const loadedModels = this.mode === 'router'
      ? this.routerModels.filter(m => m.status === 'loaded')
      : [];
    const loadingModels = this.mode === 'router'
      ? this.routerModels.filter(m => m.status === 'loading')
      : [];

    const effectiveActiveModel = this.mode === 'single'
      ? this.activeModel
      : (loadedModels[0]?.filename || loadingModels[0]?.filename || null);

    const effectiveCurrentParams = this.mode === 'single'
      ? this.currentParams
      : (loadedModels[0]?.params || this.currentParams);

    const connectHost = this.getConnectHost();

    return {
      status: this.status,
      runtimeExecutable: this.executablePath,
      gpuLayers: this.status !== 'RUNNING' ? [] : (this.mode === 'single'
        ? [{ id: this.activeAlias || this.activeModel, layers: this.offloads.get(null) }]
        : loadedModels.map(m => ({ id: m.id, layers: this.offloads.get(m.id) })))
        .filter(m => m.layers),
      mode: this.mode,
      pid: this.pid,
      activeModel: effectiveActiveModel,
      activeAlias: this.mode === 'single' ? this.activeAlias : this.appliedAlias(effectiveActiveModel),
      activeModelPath: this.activeModelPath,
      currentParams: effectiveCurrentParams,
      routerConfig: this.routerConfig,
      pendingInitialModels: this.initialLoads?.aliases || [],
      routerModels: this.routerModels,
      loadedModels,
      loadingModels,
      loadedCount: loadedModels.length,
      loadingCount: loadingModels.length,
      hasPendingIniSync: this.dirtyIniAliases.size > 0,
      dirtyAliases: Array.from(this.dirtyIniAliases),
      host: this.host,
      port: this.port,
      endpoint: `http://${connectHost}:${this.port}`,
      startTime: this.startTime,
      uptime: this.startTime ? Math.floor((Date.now() - new Date(this.startTime).getTime()) / 1000) : 0,
      errorMsg: this.errorMsg
    };
  }

  getLogs(offset = 0) {
    return this.logs.slice(offset);
  }

  clearLogs() {
    this.logs = [];
    this.emit('logs_cleared');
  }

  appliedAlias(filename) {
    for (const [alias, file] of this.aliasToFilename) {
      if (file === filename) return alias;
    }
    return null;
  }

  /**
   * 标记某模型的预设参数被更新（判断是否与当前运行中的 INI 存在差异）
   */
  markModelParamsUpdated(modelOrFilename, params) {
    const filename = typeof modelOrFilename === 'string' ? modelOrFilename : modelOrFilename?.filename;
    if (!filename || !params) return;
    const alias = this.appliedAlias(filename);
    const norm = normalizeModelParams(params, modelOrFilename);
    const newSig = buildParamsSignature(norm);
    const currentSig = this.appliedPresetSignatures.get(alias);
    if (this.status === 'RUNNING' && this.mode === 'router' && currentSig && currentSig !== newSig) {
      this.dirtyIniAliases.add(alias);
      this.emit('status_change', this.getStatus());
    }
  }

  /**
   * 为 Router 模式生成无 BOM UTF-8 的 INI 预设文件
   * 注意：b9994 禁止 UTF-8 BOM，且禁止顶层无段键值（如 version = 1），否则会产生幽灵 [default] 模型
   */
  generateRouterPresetIni(models = [], fallbackGlobalParams = {}, perModelOverrides = {}) {
    this.appliedPresetSignatures.clear();
    this.appliedModelParams.clear();
    this.aliasToFilename.clear();
    this.dirtyIniAliases.clear();

    const sections = [];
    const usedAliases = new Set();
    const nextRouterModels = [];
    const reserved = new Set([
      'm', 'model', 'port', 'host', 'a', 'alias', 'models-dir', 'models-preset', 'webui-mcp-proxy', 'embeddings', 'reranking', 'mmproj'
    ]);

    const mmprojPathMap = new Map();
    for (const m of models) {
      if (!m || !m.filename || m.isBroken || !m.fullPath || !fs.existsSync(m.fullPath)) continue;
      if (m.isMmprojModel || /mmproj/i.test(m.filename)) {
        const key = m.filename.replaceAll('\\', '/').toLowerCase();
        mmprojPathMap.set(key, m.fullPath);
        mmprojPathMap.set(path.posix.basename(key), m.fullPath);
      }
    }

    for (const m of models) {
      if (!m || !m.filename || m.isBroken) continue;
      if (m.isMmprojModel || /mmproj/i.test(m.filename)) continue;
      if (m.fullPath && !fs.existsSync(m.fullPath)) continue;

      const alias = resolveValidatedAlias(m.filename, m.apiAlias);
      if (usedAliases.has(alias.toLowerCase())) throw new Error(`API 别名重复，请在本地已有模型中重命名：${alias}`);
      usedAliases.add(alias.toLowerCase());
      // 若无专属参数，优先套用模型推荐初始化参数，再继承全局参数并按模型真实能力清洗不支持项
      const norm = resolveEffectiveModelParams(fallbackGlobalParams, m, perModelOverrides[m.filename]);

      const entries = new Map([
        ['model', m.fullPath],
        ['n-gpu-layers', norm.nGpuLayers],
        ['ctx-size', norm.ctxSize],
        ['batch-size', norm.batchSize],
        ['threads', norm.threads],
        ['parallel', norm.parallel]
      ]);

      if (norm.flashAttn) {
        entries.set('flash-attn', 'on');
      }
      if (norm.cacheTypeK && norm.cacheTypeK !== 'f16') {
        entries.set('cache-type-k', norm.cacheTypeK);
      }
      if (norm.cacheTypeV && norm.cacheTypeV !== 'f16') {
        entries.set('cache-type-v', norm.cacheTypeV);
      }
      if (norm.reranking) {
        entries.set('reranking', 'true');
      } else if (norm.embeddings) {
        entries.set('embeddings', 'true');
      }
      if (norm.mmproj) {
        const lookupKey = norm.mmproj.replaceAll('\\', '/').toLowerCase();
        const candidatePath = mmprojPathMap.get(lookupKey)
          || mmprojPathMap.get(path.posix.basename(lookupKey))
          || (path.isAbsolute(norm.mmproj) ? norm.mmproj : path.resolve(path.dirname(m.fullPath), norm.mmproj));
        if (candidatePath && fs.existsSync(candidatePath)) {
          entries.set('mmproj', candidatePath);
        }
      }

      // 安全转换附加参数 (--key val -> key = val; --flag -> flag = true)，跳过路由托管保留键
      for (const [key, value] of new Map(readExtraOptions(norm.extraArgs))) {
        if (!reserved.has(key) && !entries.has(key) && !/[\r\n]/.test(value)) {
          entries.set(key, value);
        }
      }

      sections.push([`[${alias}]`, ...Array.from(entries, ([key, value]) => `${key} = ${value}`)].join('\n'));
      this.appliedPresetSignatures.set(alias, buildParamsSignature(norm));
      this.appliedModelParams.set(alias, norm);
      this.aliasToFilename.set(alias, m.filename);

      nextRouterModels.push({
        id: alias,
        filename: m.filename,
        status: 'unloaded',
        params: norm
      });
    }

    const iniContent = (sections.join('\n\n') + '\n').replace(/^\uFEFF/, '');
    const prevIni = this.routerIni;
    this.routerIni = path.join(os.tmpdir(), 'llama-router-' + randomUUID() + '.ini');
    fs.writeFileSync(this.routerIni, iniContent, { flag: 'wx', mode: 0o600 });
    if (prevIni && prevIni !== this.routerIni) {
      fs.promises.unlink(prevIni).catch(() => {});
    }
    this.routerModels = nextRouterModels;

    return this.routerIni;
  }

  /**
   * 发起对本地 llama-server 的 HTTP JSON 请求
   */
  httpJsonRequest(method, urlPath, bodyObj = null, timeoutMs = 120000) {
    return new Promise((resolve, reject) => {
      const payload = bodyObj ? JSON.stringify(bodyObj) : null;
      const req = http.request({
        hostname: this.getConnectHost(),
        port: this.port,
        path: urlPath,
        method,
        timeout: timeoutMs,
        headers: payload
          ? {
              'Content-Type': 'application/json',
              'Content-Length': Buffer.byteLength(payload)
            }
          : {}
      }, (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', chunk => { raw += chunk; });
        res.on('error', reject);
        res.on('end', () => {
          let parsed;
          try {
            parsed = raw ? JSON.parse(raw) : {};
          } catch {
            parsed = { raw };
          }
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve(parsed);
          } else {
            const errMsg = parsed?.error?.message || parsed?.error || `HTTP ${res.statusCode}`;
            reject(new Error(typeof errMsg === 'string' ? errMsg : JSON.stringify(errMsg)));
          }
        });
      });

      req.on('error', (err) => reject(err));
      req.on('timeout', () => {
        req.destroy();
        reject(new Error(`请求 ${urlPath} 超时`));
      });

      if (payload) {
        req.write(payload);
      }
      req.end();
    });
  }

  /**
   * 同步 Router 网关内所有模型的实时状态 (GET /models)
   */
  async syncRouterModels({ requireFresh = false } = {}) {
    if (this.mode !== 'router' || this.status !== 'RUNNING') {
      return this.routerModels;
    }

    const currentProc = this.process;
    const poll = ++this.modelPollSequence;
    try {
      const res = await this.httpJsonRequest('GET', '/models', null, 3000);
      if (this.process !== currentProc || this.status !== 'RUNNING') return this.routerModels;
      // 后发请求可能先返回，旧快照不能覆盖新状态。
      if (poll < this.appliedModelPoll) return this.routerModels;
      const list = res?.data;
      const statusOf = item => typeof item.status === 'string' ? item.status : item.status?.value;
      if (!Array.isArray(list) || list.some(item => !item?.id ||
        (item.id !== 'default' && !statusOf(item)))) {
        throw new Error('路由网关返回的模型列表无效');
      }

      const prevStateMap = new Map(this.routerModels.map(m => [m.id, m.status]));
      const prevSummary = JSON.stringify(this.routerModels.map(m => `${m.id}:${m.status}`));

      const updated = [];
      for (const item of list) {
        const alias = item.id;
        if (!alias || alias === 'default') continue;
        let rawStatus = statusOf(item);
        if (rawStatus === 'unloaded' && this.pendingLoadAliases.has(alias)) {
          rawStatus = 'loading';
        } else if (rawStatus === 'loaded' || rawStatus === 'failed') {
          this.pendingLoadAliases.delete(alias);
        }

        const prevSt = prevStateMap.get(alias);
        if (rawStatus === 'unloaded' && prevSt === 'failed') rawStatus = 'failed';
        if (prevSt && prevSt !== 'loaded' && rawStatus === 'loaded') {
          this.addLog(`✅ 模型已加载就绪: ${alias}`, 'sys', alias);
        } else if (prevSt === 'loaded' && rawStatus === 'unloaded') {
          this.addLog(`⏹️ 路由网关已卸载模型: ${alias}`, 'sys', alias);
        }

        updated.push({
          id: alias,
          filename: this.aliasToFilename.get(alias) || `${alias}.gguf`,
          status: rawStatus,
          params: this.appliedModelParams.get(alias) || null
        });
      }

      // 保留本地已知但尚未出现在响应里的条目
      for (const [alias, filename] of this.aliasToFilename.entries()) {
        if (!updated.some(u => u.id === alias)) {
          updated.push({
            id: alias,
            filename,
            status: this.pendingLoadAliases.has(alias) ? 'loading' : 'unloaded',
            params: this.appliedModelParams.get(alias) || null
          });
        }
      }

      for (const model of updated) {
        if (['unloaded', 'failed'].includes(model.status)) this.offloads.delete(model.id);
      }
      this.appliedModelPoll = poll;
      this.routerModels = updated;
      const nextSummary = JSON.stringify(this.routerModels.map(m => `${m.id}:${m.status}`));
      if (prevSummary !== nextSummary) {
        this.emit('status_change', this.getStatus());
      }
    } catch (err) {
      if (requireFresh) throw err;
      // 网关刚启动或短暂繁忙时忽略单次轮询失败
    }

    return this.routerModels;
  }

  startModelsPolling() {
    if (this.modelsPollTimer) clearInterval(this.modelsPollTimer);
    if (this.mode !== 'router') return;

    this.modelsPollTimer = setInterval(() => {
      if (this.status !== 'RUNNING' || this.mode !== 'router') {
        clearInterval(this.modelsPollTimer);
        this.modelsPollTimer = null;
        return;
      }
      this.syncRouterModels();
    }, 1800);
  }

  waitUntilRunning(timeoutMs = 15000) {
    if (this.status === 'RUNNING') return Promise.resolve(true);
    if (this.status !== 'STARTING') {
      return Promise.reject(new Error(this.errorMsg || '服务未能进入运行状态'));
    }

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.startupWaiters = this.startupWaiters.filter(w => w !== waiter);
        reject(new Error('等待路由网关就绪超时'));
      }, timeoutMs);

      const waiter = (ok, err) => {
        clearTimeout(timer);
        if (ok) resolve(true);
        else reject(new Error(err || '服务启动失败'));
      };

      this.startupWaiters.push(waiter);
    });
  }

  resolveStartupWaiters(ok, errMsg = '') {
    const waiters = [...this.startupWaiters];
    this.startupWaiters = [];
    for (const w of waiters) {
      w(ok, errMsg);
    }
  }

  /**
   * 后台触发 Router 加载指定模型别名列表
   */
  triggerRouterLoadsInBackground(aliases = []) {
    const validAliases = [...new Set(aliases)].filter(a => this.aliasToFilename.has(a) && !this.pendingLoadAliases.has(a));
    if (validAliases.length === 0) return;

    for (const alias of validAliases) {
      this.pendingLoadAliases.add(alias);
    }

    this.routerModels = this.routerModels.map(m =>
      validAliases.includes(m.id) && m.status !== 'loaded'
        ? { ...m, status: 'loading' }
        : m
    );
    this.emit('status_change', this.getStatus());

    const currentProc = this.process;
    // 串行调用 /models/load，避免同时瞬时冲击磁盘 I/O；中途若被取消/暂停/重启则立刻终止后续加载
    (async () => {
      for (const alias of validAliases) {
        if (this.status !== 'RUNNING' || this.mode !== 'router' || this.process !== currentProc) break;
        if (!this.pendingLoadAliases.has(alias)) continue;
        this.addLog(`⏳ 正在向路由网关请求加载模型: ${alias}...`, 'sys', alias);
        try {
          await this.httpJsonRequest('POST', '/models/load', { model: alias }, 300000);
          if (this.process !== currentProc) break;
          this.pendingLoadAliases.delete(alias);
          await this.syncRouterModels();
        } catch (err) {
          if (this.process !== currentProc) break;
          this.pendingLoadAliases.delete(alias);
          this.addLog(`❌ 加载模型 ${alias} 失败: ${err.message}`, 'sys', alias);
          this.routerModels = this.routerModels.map(m =>
            m.id === alias ? { ...m, status: 'failed' } : m
          );
          this.emit('status_change', this.getStatus());
        }
      }
    })();
  }

  /**
   * 启动服务（支持 'router' 多模型路由模式 与 'single' 传统单模型模式）
   */
  async startServer({
    mode = 'router',
    executablePath,
    modelPath = '',
    modelsDir = '',
    modelFilename = path.basename(modelPath),
    modelObj = null,
    models = [],
    initialLoadFilenames = [],
    perModelOverrides = {},
    params = {},
    routerConfig = {},
    host = '127.0.0.1',
    port = 8080
  }) {
    if (this.status === 'STOPPING' || this.stopPromise) throw new Error('服务正在停止，请稍后重试');
    if (this.status === 'RUNNING' || this.status === 'STARTING') {
      throw new Error('服务已在运行中，请先停止当前服务或直接使用多模型加载接口');
    }

    if (!fs.existsSync(executablePath)) {
      throw new Error(`找不到可执行文件: ${executablePath}`);
    }

    this.mode = mode === 'single' ? 'single' : 'router';
    this.executablePath = executablePath;
    this.offloads.clear();
    this.status = 'STARTING';
    this.errorMsg = null;
    this.host = host;
    this.port = parseInt(port, 10) || 8080;
    this.currentParams = params;
    this.startTime = new Date().toISOString();
    this.pendingLoadAliases.clear();

    let args;

    try {
      if (this.mode === 'single') {
        if (!modelPath || !fs.existsSync(modelPath)) {
          this.status = 'STOPPED';
          throw new Error(`找不到模型文件: ${modelPath}`);
        }

        this.activeModel = modelFilename;
        this.activeAlias = resolveValidatedAlias(modelFilename, modelObj?.apiAlias);
        this.activeModelPath = modelPath;
        this.routerModels = [];
        this.emit('status_change', this.getStatus());

        this.addLog(`========================================`, 'sys');
        this.addLog(`🚀 正在启动 llama-server (单模型独占模式)...`, 'sys');
        this.addLog(`可执行文件: ${executablePath}`, 'sys');
        this.addLog(`模型文件: ${modelPath}`, 'sys');
        this.addLog(`监听地址: ${this.host}:${this.port}`, 'sys');
        this.addLog(`========================================`, 'sys');

        const norm = normalizeModelParams(params, modelObj || this.activeModel);
        args = [
          '-m', modelPath,
          '--alias', this.activeAlias,
          '--host', this.host,
          '--port', this.port.toString(),
          '--n-gpu-layers', norm.nGpuLayers.toString(),
          '--ctx-size', norm.ctxSize.toString(),
        ];

        if (norm.threads) args.push('-t', norm.threads.toString());
        if (norm.parallel) args.push('-np', norm.parallel.toString());
        if (norm.batchSize) args.push('-b', norm.batchSize.toString());
        if (norm.flashAttn) args.push('-fa', 'on');
        if (norm.cacheTypeK && norm.cacheTypeK !== 'f16') args.push('--cache-type-k', norm.cacheTypeK);
        if (norm.cacheTypeV && norm.cacheTypeV !== 'f16') args.push('--cache-type-v', norm.cacheTypeV);
        if (norm.mcpProxy) args.push('--webui-mcp-proxy');
        if (norm.reranking) args.push('--reranking');
        else if (norm.embeddings) args.push('--embeddings');
        if (norm.mmproj) {
          const mmprojCandidates = path.isAbsolute(norm.mmproj)
            ? [norm.mmproj]
            : [
                ...(modelsDir ? [path.resolve(modelsDir, norm.mmproj)] : []),
                path.resolve(path.dirname(modelPath), norm.mmproj)
              ];
          const resolvedMmproj = mmprojCandidates.find(p => fs.existsSync(p));
          if (resolvedMmproj) {
            args.push('--mmproj', resolvedMmproj);
          }
        }
        if (norm.extraArgs && typeof norm.extraArgs === 'string') {
          args.push(...tokenizeArgs(norm.extraArgs));
        }
      } else {
        // Router 多模型网关模式
        this.activeModel = null;
        this.activeModelPath = null;
        this.routerConfig = {
          modelsMax: Number.isFinite(Number(routerConfig?.modelsMax)) ? Number(routerConfig.modelsMax) : 5,
          modelsAutoload: routerConfig?.modelsAutoload !== false,
          sleepIdleSeconds: Number.isFinite(Number(routerConfig?.sleepIdleSeconds)) ? Number(routerConfig.sleepIdleSeconds) : -1
        };

        const iniPath = this.generateRouterPresetIni(models, params, perModelOverrides);
        this.emit('status_change', this.getStatus());

        this.addLog(`========================================`, 'sys');
        this.addLog(`🚀 正在启动 llama-server (Router 多模型网关模式)...`, 'sys');
        this.addLog(`可执行文件: ${executablePath}`, 'sys');
        this.addLog(`预设文件: ${iniPath} (共登记 ${this.routerModels.length} 个本地模型)`, 'sys');
        this.addLog(`最大并发驻留模型数 (--models-max): ${this.routerConfig.modelsMax === 0 ? '不限制 (0)' : this.routerConfig.modelsMax}`, 'sys');
        this.addLog(`按需自动加载: ${this.routerConfig.modelsAutoload ? '已启用' : '已关闭'}`, 'sys');
        this.addLog(`监听地址: ${this.host}:${this.port}`, 'sys');
        this.addLog(`========================================`, 'sys');

        args = [
          '--models-preset', iniPath,
          '--models-max', this.routerConfig.modelsMax.toString(),
          '--host', this.host,
          '--port', this.port.toString()
        ];

        if (!this.routerConfig.modelsAutoload) {
          args.push('--no-models-autoload');
        }
        if (this.routerConfig.sleepIdleSeconds > 0) {
          args.push('--sleep-idle-seconds', this.routerConfig.sleepIdleSeconds.toString());
        }

        const anyMcpProxy = this.appliedModelParams.size
          ? [...this.appliedModelParams.values()].some(modelParams => modelParams.mcpProxy)
          : Boolean(params?.mcpProxy);
        if (anyMcpProxy) {
          args.push('--webui-mcp-proxy');
        }
      }

      this.addLog(`执行命令: "${executablePath}" ${args.join(' ')}`, 'sys');

      const proc = spawn(executablePath, args, {
        windowsHide: true,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8', LC_ALL: 'C.UTF-8' }
      });

      this.processClosedMap.set(proc, new Promise(resolve => {
        proc.once('close', resolve);
      }));

      this.initialLoads = this.mode === 'router' ? { proc, aliases: [...new Set(initialLoadFilenames.map(file => this.appliedAlias(file)).filter(Boolean))] } : null;
      this.process = proc;
      this.pid = proc.pid;
      this.emit('status_change', this.getStatus());

      const childPorts = new Map();
      for (const source of ['stdout', 'stderr']) {
        let spawningModel = null;
        const lines = createInterface({ input: proc[source], crlfDelay: Infinity });
        lines.on('line', line => {
          if (this.process !== proc || !line.trim()) return;
          const spawnInfo = line.match(/spawning server instance with name=(.+?) on port (\d+)/);
          if (spawnInfo) childPorts.set(spawnInfo[2], spawnInfo[1]);
          const childPort = line.match(/^\s*\[(\d+)\]/)?.[1];
          if (spawnInfo) spawningModel = spawnInfo[1];
          else if (!childPort && !/\bload:\s+(?:spawning server instance with args:| {2,}\S)/.test(line)) spawningModel = null;
          const modelId = childPort ? childPorts.get(childPort) : spawningModel;
          this.trackOffload(line, modelId, Boolean(spawnInfo));
          this.addLog(line, source, modelId, Boolean(spawnInfo));
          if (!childPort) this.checkStartupSuccess(line);
        });
      }

      proc.on('error', (err) => {
        if (this.process !== proc) return;
        if (this.status === 'STOPPING') return;
        this.status = 'ERROR';
        this.errorMsg = `进程启动异常: ${err.message}`;
        this.addLog(`❌ 进程错误: ${err.message}`, 'sys');
        this.resolveStartupWaiters(false, this.errorMsg);
        this.cleanup();
        this.emit('status_change', this.getStatus());
      });

      proc.on('close', (code, signal) => {
        if (this.process !== proc) return;
        this.addLog(`🛑 llama-server 进程已退出 (代码: ${code})`, 'sys');
        if (this.status === 'STOPPING' && this.stopPromise) return;
        if (this.status === 'STARTING') {
          this.resolveStartupWaiters(false, `进程退出 (代码: ${code})`);
        }
        if (this.status === 'STARTING') {
          this.status = 'ERROR';
          this.errorMsg = '网关或模型进程在就绪前退出，退出码 ' + code;
        } else if (this.status === 'RUNNING' && (signal || code !== 0)) {
          this.status = 'ERROR';
          this.errorMsg = 'llama-server 异常退出，' + (signal ? '信号 ' + signal : '退出码 ' + code);
        } else this.status = 'STOPPED';
        this.cleanup();
        this.emit('status_change', this.getStatus());
      });

      this.startHealthPolling();

      await new Promise((resolve, reject) => {
        proc.once('spawn', resolve);
        proc.once('error', reject);
      });

      return { success: true, pid: this.pid, status: this.status, mode: this.mode };
    } catch (err) {
      this.status = 'ERROR';
      this.errorMsg = err.message;
      this.addLog(`❌ 启动失败: ${err.message}`, 'sys');
      this.resolveStartupWaiters(false, err.message);
      this.cleanup();
      this.emit('status_change', this.getStatus());
      throw err;
    }
  }

  onServerReady(reasonMsg) {
    if (this.status !== 'STARTING') return;
    this.status = 'RUNNING';
    this.addLog(reasonMsg, 'sys');
    if (this.healthCheckTimer) {
      clearInterval(this.healthCheckTimer);
      this.healthCheckTimer = null;
    }
    if (this.mode === 'router') {
      this.startModelsPolling();
      const initial = this.initialLoads;
      this.initialLoads = null;
      if (initial?.proc === this.process && initial.aliases.length) this.triggerRouterLoadsInBackground(initial.aliases);
      else this.syncRouterModels();
    }
    this.emit('status_change', this.getStatus());
    this.resolveStartupWaiters(true);
  }

  trackOffload(line, modelId, starting) {
    if (starting) this.offloads.delete(modelId);
    const match = line.match(/\boffloaded\s+(\d+\/\d+)\s+layers to GPU\b/i);
    if (!match || (this.mode === 'router' && !modelId)) return;
    this.offloads.set(this.mode === 'single' ? null : modelId, match[1]);
    if (this.status === 'RUNNING') this.emit('status_change', this.getStatus());
  }

  checkStartupSuccess(logText) {
    if (this.status === 'STARTING') {
      if (
        logText.includes('HTTP server is listening') ||
        logText.includes('server is listening on') ||
        logText.includes('main: server is listening') ||
        logText.includes('listening on http') ||
        logText.includes('all slots are idle')
      ) {
        const label = this.mode === 'router'
          ? `✅ Router 多模型网关现已就绪并在 http://${this.host}:${this.port} 监听！`
          : `✅ 模型加载完毕，llama-server 现已就绪并在 http://${this.host}:${this.port} 监听！`;
        this.onServerReady(label);
      }
    }
  }

  startHealthPolling() {
    if (this.healthCheckTimer) clearInterval(this.healthCheckTimer);
    const currentProc = this.process;

    this.healthCheckTimer = setInterval(() => {
      if (this.status !== 'STARTING') {
        clearInterval(this.healthCheckTimer);
        this.healthCheckTimer = null;
        return;
      }

      const connectHost = this.getConnectHost();
      const req = http.get(`http://${connectHost}:${this.port}/health`, { timeout: 1000 }, (res) => {
        if (res.statusCode === 200 && this.status === 'STARTING' && this.process === currentProc) {
          this.onServerReady(`✅ 健康检查通过，服务已成功就绪 (http://${this.host}:${this.port})`);
        }
        res.resume();
      });

      req.on('error', () => {});
      req.on('timeout', () => { req.destroy(); });
    }, 1000);
  }

  /**
   * 动态加载一个或多个模型（自动启动网关 / 零中断并行加载 / 改参自动快照热刷新恢复）
   */
  async loadModels({
    items = [], // [{ filename, params }]
    allModels = [],
    executablePath,
    globalParams = {},
    routerConfig = {},
    host = '127.0.0.1',
    port = 8080,
    serverMode = 'router',
    applyNewParams = true
  }) {
    if (this.status === 'STOPPING' || this.stopPromise) throw new Error('服务正在停止，请稍后重试');
    if (!Array.isArray(items) || items.length === 0) {
      throw new Error('请至少指定一个要加载的模型');
    }

    const perModelOverrides = {};
    const targetFilenames = [];
    const configuredAlias = file => allModels.find(m => m.filename === file)?.apiAlias || toModelAlias(file);
    const targetAliases = [];

    for (const item of items) {
      if (!item?.filename) continue;
      targetFilenames.push(item.filename);
      targetAliases.push(configuredAlias(item.filename));
      if (item.params && typeof item.params === 'object') {
        perModelOverrides[item.filename] = item.params;
      }
    }
    if (targetFilenames.length === 0) throw new Error('请至少指定一个要加载的模型');
    for (const filename of targetFilenames) {
      if (!allModels.some(model => model.filename === filename && !model.isBroken && fs.existsSync(model.fullPath))) {
        throw Object.assign(new Error(`找不到可加载的模型: ${filename}`), { statusCode: 400 });
      }
    }

    // 若用户当前配置的是传统单模型模式，退化为切换单模型
    if (serverMode === 'single') {
      const firstFile = targetFilenames[0];
      const targetModelObj = allModels.find(m => m.filename === firstFile);
      if (!targetModelObj) {
        throw new Error(`找不到模型: ${firstFile}`);
      }
      if (this.status === 'RUNNING' || this.status === 'STARTING') {
        await this.stopServer();
      }
      return this.startServer({
        mode: 'single',
        executablePath,
        modelPath: targetModelObj.fullPath,
        modelFilename: firstFile,
        modelObj: targetModelObj,
        params: resolveEffectiveModelParams(globalParams, targetModelObj, perModelOverrides[firstFile]),
        host,
        port
      });
    }

    // 情况 1：服务未运行（或此前在 single 模式），直接拉起 Router 网关并加载目标模型组
    if (this.status === 'STOPPED' || this.status === 'ERROR' || this.mode !== 'router') {
      if (this.status === 'RUNNING' || this.status === 'STARTING') {
        await this.stopServer();
      }
      await this.startServer({
        mode: 'router',
        executablePath,
        models: allModels,
        initialLoadFilenames: targetFilenames,
        perModelOverrides,
        params: globalParams,
        routerConfig,
        host,
        port
      });
      return {
        success: true,
        action: 'started_router_and_loading',
        loading: targetAliases,
        status: this.getStatus()
      };
    }

    const currentProc = this.process;
    if (this.status === 'STARTING') {
      await this.waitUntilRunning(15000);
    }

    await this.syncRouterModels();
    if (this.status !== 'RUNNING' || this.process !== currentProc) throw new Error('服务已停止或正在停止');

    // 检查目标模型是否尚未登记在当前 INI 中，或参数/网关配置与当前运行态存在差异
    let needsIniRefresh = (
      host !== this.host ||
      (parseInt(port, 10) || 8080) !== this.port ||
      (routerConfig?.modelsMax !== undefined && Number(routerConfig.modelsMax) !== Number(this.routerConfig.modelsMax)) ||
      (routerConfig?.modelsAutoload !== undefined && Boolean(routerConfig.modelsAutoload) !== Boolean(this.routerConfig.modelsAutoload)) ||
      (routerConfig?.sleepIdleSeconds !== undefined && Number(routerConfig.sleepIdleSeconds) !== Number(this.routerConfig.sleepIdleSeconds))
    );
    // 保存别名不打断当前服务，直到重新生成路由配置前均使用实际注册的名称。
    const hasUnregisteredModel = targetFilenames.some(filename => !this.appliedAlias(filename));
    const appliedTargets = targetFilenames.map(file => this.appliedAlias(file));
    for (const filename of targetFilenames) {
      if (needsIniRefresh) break;
      const alias = this.appliedAlias(filename);
      if (!this.aliasToFilename.has(alias)) {
        needsIniRefresh = true;
        break;
      }
      const modelObj = allModels.find(m => m.filename === filename);
      const desiredNorm = resolveEffectiveModelParams(globalParams, modelObj || { filename }, perModelOverrides[filename]);
      const desiredSig = buildParamsSignature(desiredNorm);
      const currentSig = this.appliedPresetSignatures.get(alias);
      if (currentSig !== desiredSig || this.dirtyIniAliases.has(alias)) {
        needsIniRefresh = true;
        break;
      }
    }

    const activeOtherAliases = this.routerModels
      .filter(m => (m.status === 'loaded' || m.status === 'loading') && !appliedTargets.includes(m.id))
      .map(m => m.id);

    // 情况 2：需要刷新 INI（新下载的模型，或者用户改了启动参数）
    if (hasUnregisteredModel || (needsIniRefresh && (applyNewParams || activeOtherAliases.length === 0))) {
      const restoreFilenames = [
        ...activeOtherAliases.map(a => this.aliasToFilename.get(a)).filter(Boolean),
        ...targetFilenames
      ];
      const uniqueRestore = Array.from(new Set(restoreFilenames));

      if (activeOtherAliases.length > 0) {
        this.addLog(`🔄 检测到模型参数变更，正在热刷新路由配置并自动恢复运行模型 (${uniqueRestore.map(configuredAlias).join(', ')})...`, 'sys');
      } else {
        this.addLog(`🔄 正在同步最新模型参数至路由网关...`, 'sys');
      }

      await this.stopServer();
      await this.startServer({
        mode: 'router',
        executablePath,
        models: allModels,
        initialLoadFilenames: uniqueRestore,
        perModelOverrides,
        params: globalParams,
        routerConfig,
        host,
        port
      });

      return {
        success: true,
        action: 'reloaded_router_with_snapshot',
        restored: uniqueRestore.map(configuredAlias),
        status: this.getStatus()
      };
    }

    // 情况 3：参数与当前 INI 一致，100% 零中断直接向路由网关请求加载目标模型
    this.triggerRouterLoadsInBackground(appliedTargets);

    return {
      success: true,
      action: 'loaded_in_place',
      loading: appliedTargets,
      status: this.getStatus()
    };
  }

  /**
   * 卸载部分模型，或一键暂停全部已加载模型（保留网关在线待命）
   */
  async unloadModels({
    filenames = [],
    all = false,
    allModels = [],
    executablePath = '',
    globalParams = {},
    routerConfig = null
  }) {
    if (this.status === 'STARTING' && this.initialLoads?.proc === this.process) {
      const requested = new Set(filenames.map(file => this.appliedAlias(file)));
      this.initialLoads.aliases = this.initialLoads.aliases.filter(alias => !all && !requested.has(alias));
      this.emit('status_change', this.getStatus());
      return { success: true, message: '已取消对应的首次加载请求', status: this.getStatus() };
    }
    if (this.status !== 'RUNNING') {
      return { success: true, message: '服务未在运行', status: this.getStatus() };
    }

    if (this.mode === 'single') {
      return this.stopServer();
    }

    const unloadingProc = this.process;
    const checkGateway = () => {
      if (this.process !== unloadingProc || this.status !== 'RUNNING') {
        throw new Error('卸载期间路由网关已停止或重启');
      }
    };
    await this.syncRouterModels({ requireFresh: true });
    checkGateway();

    const activeAliases = this.routerModels
      .filter(m => m.status === 'loaded' || m.status === 'loading')
      .map(m => m.id);

    const targetAliases = all
      ? activeAliases
      : filenames.map(file => this.appliedAlias(file)).filter(Boolean);

    if (targetAliases.length === 0) {
      return { success: true, unloaded: [], message: '当前没有需要卸载的已加载模型', status: this.getStatus() };
    }

    for (const alias of targetAliases) {
      this.pendingLoadAliases.delete(alias);
    }

    this.addLog(
      all
        ? `⏸️ 正在暂停并卸载全部已运行模型 (${targetAliases.join(', ')})...`
        : `⏹️ 正在卸载模型 (${targetAliases.join(', ')})...`,
      'sys'
    );

    await Promise.all(
      targetAliases.map(async (alias) => {
        try {
          await this.httpJsonRequest('POST', '/models/unload', { model: alias }, 30000);
        } catch (err) {
          this.addLog(`⚠️ 卸载模型 ${alias} 返回提示: ${err.message}`, 'sys', alias);
        }
      })
    );

    // /models/unload 为异步触发，必须由后续网关状态确认。
    const beforeConfirmation = this.modelPollSequence;
    let remaining = targetAliases;
    for (let attempt = 0; attempt < 16; attempt++) {
      checkGateway();
      await this.syncRouterModels();
      checkGateway();
      if (this.appliedModelPoll > beforeConfirmation) {
        remaining = targetAliases.filter(alias => !this.routerModels.some(
          m => m.id === alias && (m.status === 'unloaded' || m.status === 'failed')
        ));
      }
      if (!remaining.length) break;
      if (attempt < 15) await new Promise(r => setTimeout(r, 250));
    }
    if (remaining.length) throw new Error(`未确认模型卸载完成：${remaining.join(', ')}，请刷新状态后重试`);

    // 若已清空全部驻留模型且存在尚未同步到 INI 的参数修改，趁空载瞬间静默刷新空网关 (~100ms)
    const remainingActive = this.routerModels.filter(m => m.status === 'loaded' || m.status === 'loading');
    if (remainingActive.length === 0 && this.dirtyIniAliases.size > 0 && allModels.length > 0 && (executablePath || this.executablePath)) {
      const exe = executablePath || this.executablePath;
      const rc = routerConfig || this.routerConfig;
      const host = this.host;
      const port = this.port;
      this.addLog(`🔄 所有模型已暂停，趁空载自动同步待生效的模型参数配置...`, 'sys');
      await this.stopServer();
      await this.startServer({
        mode: 'router',
        executablePath: exe,
        models: allModels,
        initialLoadFilenames: [],
        params: globalParams,
        routerConfig: rc,
        host,
        port
      });
      await this.waitUntilRunning(10000).catch(() => {});
    }

    return {
      success: true,
      unloaded: targetAliases,
      status: this.getStatus()
    };
  }

  cleanup() {
    if (this.routerIni) {
      fs.promises.unlink(this.routerIni).catch(() => {});
      this.routerIni = null;
    }
    this.initialLoads = null;
    if (this.healthCheckTimer) {
      clearInterval(this.healthCheckTimer);
      this.healthCheckTimer = null;
    }
    if (this.modelsPollTimer) {
      clearInterval(this.modelsPollTimer);
      this.modelsPollTimer = null;
    }
    this.pendingLoadAliases.clear();
    this.routerModels = this.routerModels.map(m => ({ ...m, status: 'unloaded' }));
    this.process = null;
    this.pid = null;
  }

  async stopServer() {
    if (this.stopPromise) return this.stopPromise;
    if (!this.process && this.status === 'STOPPED') {
      return { success: true, message: '服务未在运行' };
    }

    const child = this.process;
    this.status = 'STOPPING';
    this.resolveStartupWaiters(false, '服务已停止');
    this.stopPromise = Promise.resolve().then(() => this.stopProcess(child));
    this.emit('status_change', this.getStatus());
    this.addLog(`⏳ 正在停止 llama-server (PID: ${this.pid})...`, 'sys');

    try {
      return await this.stopPromise;
    } finally {
      this.stopPromise = null;
    }
  }

  async stopProcess(child) {
    if (child) {
      let timeout;
      let forceKill;
      const trackedClosed = this.processClosedMap.get(child);
      const closed = trackedClosed || ((child.exitCode !== null || child.signalCode !== null)
        ? Promise.resolve()
        : new Promise(resolve => child.once('close', resolve)));
      const deadline = new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error('llama-server 未退出，请重试')), 10000);
      });
      try {
        let treeStopped;
        if (process.platform === 'win32' && child.pid && child.exitCode === null) {
          treeStopped = new Promise(resolve => {
            execFile('taskkill.exe', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 8000 }, err => {
              if (err && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
              resolve();
            });
          });
        } else if (child.pid && child.exitCode === null && child.signalCode === null) {
          child.kill('SIGTERM');
          forceKill = setTimeout(() => {
            if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
          }, 1500);
        }
        await Promise.race([Promise.all([closed, treeStopped]), deadline]);
      } finally {
        clearTimeout(timeout);
        clearTimeout(forceKill);
      }
    }

    this.status = 'STOPPED';
    this.cleanup();
    this.addLog('✅ 服务及所有模型子进程已停止', 'sys');
    this.emit('status_change', this.getStatus());
    return { success: true, message: '服务已停止' };
  }
}

export const llamaManager = new LlamaManager();
