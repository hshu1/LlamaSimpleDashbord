import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const options = { windowsHide: true, timeout: 6000 };

export function parseNvidia(xml) {
  const value = tag => xml.match(new RegExp('<' + tag + '>([\\d.]+)</' + tag + '>'))?.[1];
  const cards = [];
  for (const [gpu] of xml.matchAll(/<gpu\b[^>]*>[\s\S]*?<\/gpu>/g)) {
    const name = gpu.match(/<product_name>([^<]+)<\/product_name>/)?.[1];
    const memory = gpu.match(/<fb_memory_usage>\s*<total>([\d]+ MiB)<\/total>/)?.[1];
    if (name) cards.push({ name, memory });
  }
  return {
    cards, driver: value('driver_version'),
    cuda: cards.length ? value('cuda_umd_version') || value('cuda_version') : undefined
  };
}

export async function inspectCudaDriver(signal) {
  const smi = await run(
    process.platform === 'win32' ? 'nvidia-smi.exe' : 'nvidia-smi',
    ['-q', '-x'],
    { ...options, signal }
  ).catch(() => null);
  return parseNvidia(smi?.stdout || '');
}

export async function inspectHardware(signal) {
  const cpu = os.cpus()[0]?.model?.trim() || process.arch;
  const [smi, adapters] = await Promise.all([
    run(process.platform === 'win32' ? 'nvidia-smi.exe' : 'nvidia-smi', ['-q', '-x'], { ...options, signal }).catch(() => null),
    process.platform === 'win32' && run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      '[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); Get-CimInstance Win32_VideoController | Select-Object -ExpandProperty Name'
    ], { ...options, signal }).catch(() => null)
  ]);
  const result = parseNvidia(smi?.stdout || '');
  for (const name of adapters?.stdout?.split(/\r?\n/).map(s => s.trim()).filter(Boolean) || []) {
    if (!result.cards.some(c => c.name.toLowerCase() === name.toLowerCase())) result.cards.push({ name });
  }
  return { ...result, cpu };
}

export async function cudaRuntime(directory, signal) {
  const names = await fs.readdir(directory).catch(() => []);
  if (!names.some(n => /^ggml-cuda\.dll$/i.test(n))) return '';
  const file = names.find(n => /^cudart64_\d+\.dll$/i.test(n));
  if (!file) return 'CUDA';
  // Windows cudart 的版本资源可能采用 6,14,11,12040 或 12.4.x 的格式。
  const result = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    '[Diagnostics.FileVersionInfo]::GetVersionInfo($env:LLAMA_RUNTIME_DLL).FileVersion'
  ], { ...options, signal, env: { ...process.env, LLAMA_RUNTIME_DLL: path.join(directory, file) } }).catch(() => null);
  const version = result?.stdout.trim() || '';
  const encoded = Number(version.match(/^6[,.]\s*14[,.]\s*\d+[,.]\s*(\d{5})$/)?.[1]);
  if (encoded) return 'CUDA ' + Math.floor(encoded / 1000) + '.' + Math.floor(encoded % 1000 / 10);
  return 'CUDA ' + (version.match(/^(\d{2}\.\d+)\./)?.[1] || file.match(/\d+(?=\.dll)/i)[0] + '.x');
}

export async function inspectBackend(file, signal, runtime) {
  const cwd = path.dirname(file);
  let warning;
  const result = await run(file, ['--list-devices'], { ...options, signal, cwd, timeout: 15000 }).catch(err => {
    if (err.killed) warning = '计算设备检测超时（15 秒），请重试';
    return null;
  });
  const output = result ? result.stdout + '\n' + result.stderr : '';
  return { runtime, warning, ...parseDevices(output) };
}

export function parseDevices(output) {
  const devices = [...output.matchAll(/^\s*([\w.-]+\d+):\s+(.+?)\s*$/gm)]
    .filter(m => /^(CUDA|Vulkan|HIP|ROCm|SYCL|OpenCL|Metal)/i.test(m[1]))
    .map(m => m[1] + ' · ' + m[2].replace(/\s*\(\d+ MiB.*$/, ''));
  return { devices, verified: !!devices.length || /(?:^|\n)\s*Available devices:\s*$/i.test(output) };
}
