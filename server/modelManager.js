import fs from 'fs';
import path from 'path';
import os from 'os';
import { spawn } from 'child_process';
import { getAllModelMetadata } from './db.js';

/**
 * 格式化字节大小为人类可读字符串
 */
export function formatBytes(bytes, decimals = 2) {
  const count = Number(bytes);
  if (!Number.isFinite(count) || count <= 0) return '0 B';
  const k = 1024;
  const dm = Math.max(0, Math.min(100, Number(decimals) || 0));
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const i = Math.min(sizes.length - 1, Math.max(0, Math.floor(Math.log(count) / Math.log(k))));
  return parseFloat((count / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
}

/**
 * 从文件名解析模型特征（量化等级、参数量、模型家族）
 */
export function parseModelMetadata(filename) {
  // 量化级别正则
  const quantMatch = filename.match(/(?:[-_.])(Q[0-9]_[KMA0-9_]+|IQ[0-9]_[A-Z0-9_]+|BF16|F16|F32|Q4_0|Q4_1|Q5_0|Q5_1|Q8_0)(?:[-_.]|$)/i);
  const quant = quantMatch ? quantMatch[1].toUpperCase() : '未知量化';

  // 参数量正则
  const paramMatch = filename.match(/(?:[-_.])([0-9]+(?:\.[0-9]+)?B)(?:[-_.]|$)/i);
  const params = paramMatch ? paramMatch[1].toUpperCase() : '';

  // 模型系列识别
  let family = 'LLM';
  const lower = filename.toLowerCase();
  if (lower.includes('qwen')) family = 'Qwen';
  else if (lower.includes('deepseek')) family = 'DeepSeek';
  else if (lower.includes('llama')) family = 'Llama';
  else if (lower.includes('mistral') || lower.includes('mixtral')) family = 'Mistral';
  else if (lower.includes('gemma')) family = 'Gemma';
  else if (lower.includes('phi')) family = 'Phi';
  else if (lower.includes('minicpm')) family = 'MiniCPM';
  else if (lower.includes('glm') || lower.includes('chatglm')) family = 'GLM';

  return { quant, params, family };
}

const ggufMetaCache = new Map();
const GGUF_FIXED_SIZES = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 };
const ENCODER_ONLY_ARCHS = new Set(['bert', 'nomic-bert', 'jina-bert-v2', 'roberta', 'xlm-roberta', 'neo-bert', 'modern-bert']);

/**
 * 轻量读取 GGUF 文件头元数据（仅跳过词表数组，耗时 <1ms，按 mtime/size 缓存）
 */
export function readGgufMetadata(filePath, stats = null) {
  try {
    const fileStats = stats || fs.statSync(filePath);
    const cacheKey = `${filePath}|${fileStats.size}|${fileStats.mtimeMs}`;
    if (ggufMetaCache.has(cacheKey)) {
      return ggufMetaCache.get(cacheKey);
    }

    const fd = fs.openSync(filePath, 'r');
    try {
      const size = fileStats.size;
      let pos = 0;
      const readBuf = (n) => {
        if (n < 0 || pos + n > size) throw new Error('EOF');
        const b = Buffer.allocUnsafe(n);
        const r = fs.readSync(fd, b, 0, n, pos);
        if (r < n) throw new Error('EOF');
        pos += n;
        return b;
      };
      const readU32 = () => readBuf(4).readUInt32LE(0);
      const readI32 = () => readBuf(4).readInt32LE(0);
      const readF32 = () => readBuf(4).readFloatLE(0);
      const readU64 = () => {
        const val = readBuf(8).readBigUInt64LE(0);
        if (val > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('OVERFLOW');
        return Number(val);
      };
      const readStr = (maxLen = 512) => {
        const len = readU64();
        if (len > maxLen) {
          pos += len;
          return null;
        }
        return readBuf(len).toString('utf8');
      };
      const skipVal = (t, depth = 0) => {
        if (depth > 4) throw new Error('DEPTH');
        if (t in GGUF_FIXED_SIZES) { pos += GGUF_FIXED_SIZES[t]; return; }
        if (t === 8) { const len = readU64(); pos += len; return; }
        if (t === 9) {
          const et = readU32();
          const cnt = readU64();
          if (et in GGUF_FIXED_SIZES) { pos += cnt * GGUF_FIXED_SIZES[et]; return; }
          if (cnt > 2048) throw new Error('LARGE_ARRAY');
          for (let j = 0; j < cnt; j++) skipVal(et, depth + 1);
          return;
        }
        throw new Error('UNKNOWN_TYPE');
      };

      if (size < 24 || readBuf(4).toString('ascii') !== 'GGUF') return null;
      const version = readU32();
      if (version < 2 || version > 10) return null;
      readU64(); // tensorCount
      const kvCount = Math.min(readU64(), 4096);

      const raw = {};
      for (let i = 0; i < kvCount; i++) {
        const key = readStr(256);
        const type = readU32();
        if (!key) {
          skipVal(type);
          continue;
        }
        if (key === 'tokenizer.ggml.tokens' || key === 'tokenizer.ggml.merges') {
          break;
        }
        const want = /^(general\.(architecture|name|type)|.*\.(context_length|block_count|attention\.head_count|attention\.head_count_kv|attention\.key_length|attention\.value_length|pooling_type|ssm\.state_size|recurrent))$/.test(key);
        if (want) {
          if (type === 4) raw[key] = readU32();
          else if (type === 5) raw[key] = readI32();
          else if (type === 6) raw[key] = readF32();
          else if (type === 7) raw[key] = readBuf(1).readUInt8(0) !== 0;
          else if (type === 8) raw[key] = readStr(512);
          else if (type === 10) raw[key] = readU64();
          else skipVal(type);
        } else {
          try {
            skipVal(type);
          } catch {
            break;
          }
        }
      }

      const arch = typeof raw['general.architecture'] === 'string' ? raw['general.architecture'].toLowerCase() : '';
      const pickArchNum = (suffix) => {
        if (arch && Number.isFinite(raw[`${arch}.${suffix}`])) return raw[`${arch}.${suffix}`];
        const found = Object.entries(raw).find(([k, v]) => k.endsWith(`.${suffix}`) && Number.isFinite(v));
        return found ? found[1] : null;
      };

      const ggufMeta = {
        architecture: arch || null,
        contextLength: pickArchNum('context_length'),
        blockCount: pickArchNum('block_count'),
        headCount: pickArchNum('attention.head_count'),
        kvHeadCount: pickArchNum('attention.head_count_kv'),
        headDim: pickArchNum('attention.key_length') || pickArchNum('attention.value_length'),
        poolingType: pickArchNum('pooling_type'),
        hasSsm: Boolean(
          pickArchNum('ssm.state_size') ||
          Object.keys(raw).some(k => k.endsWith('.recurrent'))
        )
      };

      if (ggufMetaCache.size > 512) ggufMetaCache.clear();
      ggufMetaCache.set(cacheKey, ggufMeta);
      return ggufMeta;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

/**
 * 扫描指定目录下的所有 GGUF 模型文件
 */
export async function getLocalModels(modelsDir) {
  try {
    if (!fs.existsSync(modelsDir)) {
      return { success: true, models: [], totalSize: 0, totalSizeBytes: 0, modelsDir };
    }

    const models = [];
    let totalSizeBytes = 0;
    const metadataMap = getAllModelMetadata();
    const root = path.resolve(modelsDir);
    const directories = [''];

    while (directories.length) {
      const directory = directories.pop();
      let entries;
      try {
        entries = await fs.promises.readdir(path.join(root, directory), { withFileTypes: true });
      } catch (err) {
        if (!directory || !['EACCES', 'EPERM', 'ENOENT'].includes(err.code)) throw err;
        continue;
      }
      for (const entry of entries) {
        const filename = directory ? `${directory}/${entry.name}` : entry.name;
        if (entry.isDirectory() && entry.name !== '.cache') {
          directories.push(filename);
        }
        if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.gguf')) continue;
        const fullPath = path.join(root, filename);
        try {
          const stats = await fs.promises.stat(fullPath);
          totalSizeBytes += stats.size;
          const { quant, params, family } = parseModelMetadata(entry.name);
          const meta = metadataMap[filename] || {};
          const ggufMeta = readGgufMetadata(fullPath, stats);

          // 优先使用 GGUF 头部的 pooling_type / 架构判断模型类型，缺失时回退文件名识别
          const isRerankModel = ggufMeta?.poolingType === 4 || (ggufMeta?.poolingType == null && /rerank/i.test(entry.name));
          const isEmbeddingModel = !isRerankModel && (
            (ggufMeta?.poolingType >= 1 && ggufMeta?.poolingType <= 3) ||
            (ggufMeta?.architecture && ENCODER_ONLY_ARCHS.has(ggufMeta.architecture)) ||
            (ggufMeta?.poolingType == null && /embed|bge/i.test(entry.name))
          );

          models.push({
            filename,
            fullPath: fullPath,
            sizeBytes: stats.size,
            sizeFormatted: formatBytes(stats.size),
            modifiedTime: stats.mtime.toISOString(),
            quant,
            params,
            family,
            customName: meta.customName || '',
            description: meta.description || '',
            isHidden: meta.isHidden === true,
            isBroken: meta.isBroken === true,
            tags: meta.tags || [],
            launchParams: meta.launchParams || null,
            ggufMeta,
            isRerankModel,
            isEmbeddingModel
          });
        } catch (e) {
          console.error(`Error getting stats for ${filename}:`, e);
        }
      }
    }

    // 按修改时间倒序排列
    models.sort((a, b) => new Date(b.modifiedTime) - new Date(a.modifiedTime));

    return {
      success: true,
      models,
      count: models.length,
      totalSizeBytes,
      totalSizeFormatted: formatBytes(totalSizeBytes),
      modelsDir
    };
  } catch (error) {
    console.error('Error scanning models directory:', error);
    return {
      success: false,
      error: error.message,
      models: [],
      count: 0
    };
  }
}

export function localModelFilename(modelsDir, filename) {
  const root = path.resolve(modelsDir);
  const relative = path.relative(root, path.resolve(root, filename));
  if (!relative || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative) || !relative.toLowerCase().endsWith('.gguf')) {
    throw new Error('模型文件必须位于模型目录内');
  }
  return relative.split(path.sep).join('/');
}

/**
 * 删除模型文件
 */
export async function deleteModelFile(modelsDir, filename) {
  const safeFilename = localModelFilename(modelsDir, filename);
  const targetPath = path.join(modelsDir, safeFilename);

  if (!fs.existsSync(targetPath)) {
    throw new Error('模型文件不存在');
  }

  localModelFilename(await fs.promises.realpath(modelsDir), await fs.promises.realpath(targetPath));

  await fs.promises.unlink(targetPath);
  return { success: true, message: `模型 ${safeFilename} 已删除` };
}

/**
 * 在系统资源管理器中打开目录或高亮定位文件（若目录不存在自动递归创建）
 */
export function openInExplorer(rawPath) {
  return new Promise((resolve, reject) => {
    if (!rawPath || typeof rawPath !== 'string') {
      return reject(new Error('未指定有效路径'));
    }

    let target = rawPath.trim().replace(/^['"]+|['"]+$/g, '');
    if (!path.isAbsolute(target)) {
      target = path.resolve(process.cwd(), target);
    }
    target = path.normalize(target);

    // 如果路径不存在且不是显式文件扩展名，自动递归创建该目录
    if (!fs.existsSync(target)) {
      try {
        if (!path.extname(target)) {
          fs.mkdirSync(target, { recursive: true });
        } else {
          return reject(new Error(`指定的文件不存在: ${target}`));
        }
      } catch (e) {
        return reject(new Error(`路径不存在且创建失败: ${target}`));
      }
    }

    const stats = fs.statSync(target);
    let command;
    let args;
    if (process.platform === 'win32') {
      command = 'explorer.exe';
      args = stats.isDirectory() ? [target] : ['/select,', target];
    } else if (process.platform === 'darwin') {
      command = 'open';
      args = stats.isDirectory() ? [target] : ['-R', target];
    } else {
      command = 'xdg-open';
      args = [target];
    }

    const opener = spawn(command, args, { windowsHide: false, stdio: 'ignore' });
    opener.once('error', reject);
    opener.once('spawn', () => {
      opener.unref();
      resolve({ success: true, path: target });
    });
  });
}

function runPowerShellPicker(script, variables) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      return resolve({ success: false, error: '非 Windows 环境' });
    }
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    const ps = spawn('powershell.exe', ['-NoProfile', '-STA', '-EncodedCommand', encoded], {
      windowsHide: false,
      env: { ...process.env, ...variables }
    });
    let stdout = '';
    let stderr = '';
    ps.stdout.on('data', (d) => stdout += d.toString('utf8'));
    ps.stderr.on('data', (d) => stderr += d.toString('utf8'));
    ps.on('close', (code) => {
      const selected = stdout ? stdout.trim().split(/\r?\n/).pop().trim() : '';
      if (code === 0 && selected) {
        resolve({ success: true, path: selected });
      } else if (code !== 0 && stderr.trim()) {
        resolve({ success: false, error: stderr.trim() });
      } else {
        resolve({ success: false, cancelled: true });
      }
    });
    ps.on('error', (err) => {
      resolve({ success: false, error: err.message });
    });
  });
}

/**
 * 解析有效的基础目录（如果传入的路径有效且存在，则取该目录或文件所在目录；否则默认返回系统“我的文档”目录）
 */
export function resolveInitialDir(rawPath) {
  try {
    if (rawPath && typeof rawPath === 'string') {
      const cleanPath = rawPath.trim().replace(/^['"]+|['"]+$/g, '');
      if (cleanPath && fs.existsSync(cleanPath)) {
        const stat = fs.statSync(cleanPath);
        if (stat.isDirectory()) {
          return cleanPath;
        } else {
          return path.dirname(cleanPath);
        }
      }
    }
  } catch (e) {}

  // 默认回退到系统“我的文档”目录
  const docDir = path.join(os.homedir(), 'Documents');
  if (fs.existsSync(docDir)) {
    return docDir;
  }
  return os.homedir();
}

/**
 * 调用 Windows 原生文件选择对话框
 */
export function openNativeFilePicker(
  title = '请选择 llama-server.exe 文件', 
  filter = '可执行文件 (*.exe)|*.exe|所有文件 (*.*)|*.*',
  initialPath = ''
) {
  const initialDir = resolveInitialDir(initialPath);
  let initialFile = '';
  if (initialPath && typeof initialPath === 'string' && fs.existsSync(initialPath)) {
    try {
      const stat = fs.statSync(initialPath);
      if (stat.isFile()) {
        initialFile = path.basename(initialPath);
      }
    } catch (e) {}
  }

  const script = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
$d = New-Object System.Windows.Forms.OpenFileDialog
$d.Title = $env:LLAMA_PICKER_TITLE
$d.Filter = $env:LLAMA_PICKER_FILTER
$d.CheckFileExists = $true
$d.RestoreDirectory = $true
$initDir = $env:LLAMA_PICKER_DIRECTORY
if (Test-Path -LiteralPath $initDir) {
  $d.InitialDirectory = $initDir
} else {
  $d.InitialDirectory = [System.Environment]::GetFolderPath([System.Environment+SpecialFolder]::MyDocuments)
}
if ($env:LLAMA_PICKER_FILE) { $d.FileName = $env:LLAMA_PICKER_FILE }
$f = New-Object System.Windows.Forms.Form
$f.TopMost = $true
if ($d.ShowDialog($f) -eq [System.Windows.Forms.DialogResult]::OK) {
  [Console]::WriteLine($d.FileName)
}
$f.Dispose()
$d.Dispose()
`;
  return runPowerShellPicker(script, {
    LLAMA_PICKER_TITLE: title,
    LLAMA_PICKER_FILTER: filter,
    LLAMA_PICKER_DIRECTORY: initialDir,
    LLAMA_PICKER_FILE: initialFile
  });
}

/**
 * 调用 Windows 原生文件夹选择对话框（采用与文件选择相同的新版 Windows 资源管理器风格对话框）
 */
export function openNativeFolderPicker(
  title = '请选择本地 GGUF 模型存储目录',
  initialPath = ''
) {
  const initialDir = resolveInitialDir(initialPath);

  const script = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$code = @"
using System;
using System.Runtime.InteropServices;
using System.IO;

namespace ModernDialog {
    public class FolderPicker {
        [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
        public static extern void SHCreateItemFromParsingName(
            [In, MarshalAs(UnmanagedType.LPWStr)] string pszPath,
            [In] IntPtr pbc,
            [In, MarshalAs(UnmanagedType.LPStruct)] Guid riid,
            [Out, MarshalAs(UnmanagedType.Interface)] out IShellItem ppv);

        [ComImport]
        [Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE")]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        public interface IShellItem {
            void BindToHandler([In] IntPtr pbc, [In, MarshalAs(UnmanagedType.LPStruct)] Guid bhid, [In, MarshalAs(UnmanagedType.LPStruct)] Guid riid, out IntPtr ppv);
            void GetParent([MarshalAs(UnmanagedType.Interface)] out IShellItem ppsi);
            void GetDisplayName([In] uint sigdnName, [MarshalAs(UnmanagedType.LPWStr)] out string ppszName);
            void GetAttributes([In] uint sfgaoMask, out uint psfgaoAttribs);
            void Compare([In, MarshalAs(UnmanagedType.Interface)] IShellItem psi, [In] uint hint, out int piOrder);
        }

        [ComImport]
        [Guid("42f85136-db7e-439c-85f1-e4075d135fc8")]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        public interface IFileOpenDialog {
            [PreserveSig] int Show([In] IntPtr parent);
            void SetFileTypes([In] uint cFileTypes, [In] IntPtr rgFilterSpec);
            void SetFileTypeIndex([In] uint iFileType);
            void GetFileTypeIndex(out uint piFileType);
            void Advise([In, MarshalAs(UnmanagedType.Interface)] IntPtr pfde, out uint pdwCookie);
            void Unadvise([In] uint dwCookie);
            void SetOptions([In] uint fos);
            void GetOptions(out uint pfos);
            void SetDefaultFolder([In, MarshalAs(UnmanagedType.Interface)] IShellItem psi);
            void SetFolder([In, MarshalAs(UnmanagedType.Interface)] IShellItem psi);
            void GetFolder([MarshalAs(UnmanagedType.Interface)] out IShellItem ppsi);
            void GetCurrentSelection([MarshalAs(UnmanagedType.Interface)] out IShellItem ppsi);
            void SetFileName([In, MarshalAs(UnmanagedType.LPWStr)] string pszName);
            void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string pszName);
            void SetTitle([In, MarshalAs(UnmanagedType.LPWStr)] string pszTitle);
            void SetOkButtonLabel([In, MarshalAs(UnmanagedType.LPWStr)] string pszText);
            void SetFileNameLabel([In, MarshalAs(UnmanagedType.LPWStr)] string pszLabel);
            void GetResult([MarshalAs(UnmanagedType.Interface)] out IShellItem ppsi);
            void AddPlace([In, MarshalAs(UnmanagedType.Interface)] IShellItem psi, int fdap);
            void SetDefaultExtension([In, MarshalAs(UnmanagedType.LPWStr)] string pszDefaultExtension);
            void Close([MarshalAs(UnmanagedType.Error)] int hr);
            void SetClientGuid([In, MarshalAs(UnmanagedType.LPStruct)] Guid guid);
            void ClearClientData();
            void SetFilter([MarshalAs(UnmanagedType.Interface)] IntPtr pFilter);
            void GetResults([MarshalAs(UnmanagedType.Interface)] out IntPtr ppenum);
            void GetSelectedItems([MarshalAs(UnmanagedType.Interface)] out IntPtr ppsai);
        }

        [ComImport]
        [Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")]
        [ClassInterface(ClassInterfaceType.None)]
        public class FileOpenDialogRCW {}

        public static string ShowDialog(string title, string initialDir) {
            var dialog = (IFileOpenDialog)new FileOpenDialogRCW();
            try {
                uint options;
                dialog.GetOptions(out options);
                // FOS_PICKFOLDERS = 0x20, FOS_FORCEFILESYSTEM = 0x40, FOS_PATHMUSTEXIST = 0x800
                dialog.SetOptions(options | 0x00000020 | 0x00000040 | 0x00000800);
                
                if (!string.IsNullOrEmpty(title)) {
                    dialog.SetTitle(title);
                }

                string targetDir = initialDir;
                if (string.IsNullOrEmpty(targetDir) || !Directory.Exists(targetDir)) {
                    targetDir = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
                }

                if (!string.IsNullOrEmpty(targetDir) && Directory.Exists(targetDir)) {
                    Guid riid = new Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE");
                    IShellItem folderItem;
                    SHCreateItemFromParsingName(targetDir, IntPtr.Zero, riid, out folderItem);
                    if (folderItem != null) {
                        dialog.SetFolder(folderItem);
                        dialog.SetDefaultFolder(folderItem);
                    }
                }

                int hr = dialog.Show(IntPtr.Zero);
                if (hr == 0) {
                    IShellItem item;
                    dialog.GetResult(out item);
                    if (item != null) {
                        string path;
                        item.GetDisplayName(0x80058000, out path); // SIGDN_FILESYSPATH
                        return path;
                    }
                }
                return null;
            } catch {
                return null;
            } finally {
                try {
                    Marshal.ReleaseComObject(dialog);
                } catch {}
            }
        }
    }
}
"@

try {
    Add-Type -TypeDefinition $code -ErrorAction Stop
    $result = [ModernDialog.FolderPicker]::ShowDialog($env:LLAMA_PICKER_TITLE, $env:LLAMA_PICKER_DIRECTORY)
    if ($result) {
        [Console]::WriteLine($result)
    }
} catch {
    # 兼容性降级
    Add-Type -AssemblyName System.Windows.Forms
    $d = New-Object System.Windows.Forms.FolderBrowserDialog
    $d.Description = $env:LLAMA_PICKER_TITLE
    $d.ShowNewFolderButton = $true
    $initDir = $env:LLAMA_PICKER_DIRECTORY
    if (Test-Path -LiteralPath $initDir) {
        $d.SelectedPath = $initDir
    } else {
        $d.SelectedPath = [System.Environment]::GetFolderPath([System.Environment+SpecialFolder]::MyDocuments)
    }
    $f = New-Object System.Windows.Forms.Form
    $f.TopMost = $true
    if ($d.ShowDialog($f) -eq [System.Windows.Forms.DialogResult]::OK) {
        [Console]::WriteLine($d.SelectedPath)
    }
    $f.Dispose()
    $d.Dispose()
}
`;
  return runPowerShellPicker(script, {
    LLAMA_PICKER_TITLE: title,
    LLAMA_PICKER_DIRECTORY: initialDir
  });
}

/**
 * 获取本地磁盘与目录树节点信息（供前端在网页内部可视化浏览与选择）
 */
export async function browseFilesystem(targetPath = '') {
  try {
    if (!targetPath && process.platform === 'win32') {
      const drives = Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ', letter => `${letter}:\\`);
      return {
        success: true,
        isRoot: true,
        currentPath: '',
        parentPath: '',
        items: drives.filter(drive => fs.existsSync(drive))
          .map(drive => ({ name: drive, path: drive, isDir: true, isDrive: true }))
      };
    }

    let current = path.resolve(resolveInitialDir(targetPath === '__DOCUMENTS__' ? '' : targetPath));

    const stat = await fs.promises.stat(current);
    if (!stat.isDirectory()) {
      current = path.dirname(current);
    }

    const parentPath = path.dirname(current) !== current ? path.dirname(current) : '';
    const entries = await fs.promises.readdir(current, { withFileTypes: true });

    const items = [];
    for (const entry of entries) {
      if (entry.name.startsWith('$') || entry.name.startsWith('System Volume') || entry.name === 'node_modules') continue;
      const full = path.join(current, entry.name);
      const isDir = entry.isDirectory();
      items.push({
        name: entry.name,
        path: full,
        isDir,
        isExe: entry.name.toLowerCase().endsWith('.exe'),
        isGguf: entry.name.toLowerCase().endsWith('.gguf')
      });
    }

    // 目录排在前，文件排在后
    items.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    return {
      success: true,
      currentPath: current,
      parentPath,
      items
    };
  } catch (error) {
    return {
      success: false,
      error: error.message,
      currentPath: targetPath,
      items: []
    };
  }
}
