import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';

const run = promisify(execFile);
const required = ['--models-preset', '--models-max'];
const optional = ['--no-models-autoload', '--sleep-idle-seconds', '--webui-mcp-proxy',
  '--flash-attn', '--cache-type-k', '--cache-type-v', '--mmproj', '--embeddings', '--reranking'];
/**
 * @typedef {{router: 'supported' | 'unsupported' | 'unknown', missing: string[], unavailable: string[]}} Compatibility
 */
/** @returns {Compatibility} */
const unknown = () => ({ router: 'unknown', missing: [], unavailable: [] });

/**
 * @param {string} text
 * @returns {Compatibility}
 */
export function parseServerHelp(text) {
  const flags = new Set();
  // eslint-disable-next-line no-control-regex -- ANSI escape sequences
  for (const line of text.replace(/\x1b\[[0-9;]*m/g, '').split(/\r?\n/)) {
    // Read only option declarations, including comma-separated aliases.
    const declaration = line.trimStart().match(/^-{1,2}[\w-]+(?:,\s*-{1,2}[\w-]+)*/)?.[0];
    for (const flag of declaration?.split(/,\s*/) ?? []) flags.add(flag);
  }
  if (!['--host', '--port', '--model', '--ctx-size'].every(f => flags.has(f))) return unknown();
  const missing = required.filter(f => !flags.has(f));
  return { router: missing.length ? 'unsupported' : 'supported', missing,
    unavailable: optional.filter(f => !flags.has(f)) };
}

// One entry, invalidated on executable replacement. Never persist probe data in user settings.
/** @type {{key: string, result: Compatibility} | undefined} */
let cached;

/**
 * @param {string} file
 * @param {AbortSignal} [signal]
 * @param {boolean} [refresh]
 * @returns {Promise<Compatibility>}
 */
export async function inspectCompatibility(file, signal, refresh = false) {
  try {
    signal?.throwIfAborted();
    const stat = fs.statSync(file, { bigint: true });
    const key = [file, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join('|');
    if (!refresh && cached?.key === key) return cached.result;
    if (refresh) cached = undefined;
    const { stdout, stderr } = await run(file, ['--help'], {
      cwd: path.dirname(file), windowsHide: true, timeout: 10000, signal, maxBuffer: 2 ** 21
    });
    const result = parseServerHelp(stdout + '\n' + stderr);
    if (result.router !== 'unknown') cached = { key, result };
    return result;
  } catch {
    signal?.throwIfAborted();
    return unknown();
  }
}

/**
 * @param {Compatibility} report
 * @param {{modelsAutoload?: boolean, sleepIdleSeconds?: number} | null} [options]
 */
export function checkRouterOptions(report, options = {}) {
  if (report.router === 'unknown') return;
  const missing = [...report.missing];
  if (options?.modelsAutoload === false && report.unavailable.includes('--no-models-autoload')) missing.push('--no-models-autoload');
  if (Number(options?.sleepIdleSeconds) > 0 && report.unavailable.includes('--sleep-idle-seconds')) missing.push('--sleep-idle-seconds');
  if (missing.length) {
    throw Object.assign(new Error('当前 llama-server 未列出所需路由参数 ' + missing.join('、') +
      '，请切换兼容版本或使用单模型模式。'), { statusCode: 400 });
  }
}
