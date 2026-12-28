#!/usr/bin/env node
/**
 * llama.cpp 引擎检查更新与交互式升级脚本
 * - 查询 GitHub 官方最近 5 个适配当前 Windows 环境的 llama.cpp 版本（默认第 1 个最新版）
 * - 支持下载到当前已配置 llama-server.exe 所在版本的同级目录（目录名附带版本号）
 * - 若未配置或原目录不存在，则自动回退到项目默认运行目录
 *
 * 用法：
 *   node scripts/update_llama.mjs                      # 交互式选择最近 5 个版本之一（回车默认第 1 个）
 *   node scripts/update_llama.mjs --list               # 仅列出最近 5 个可用版本与目标目录
 *   node scripts/update_llama.mjs --yes                # 非交互模式，直接安装第 1 个（最新版）
 *   node scripts/update_llama.mjs --tag b13739         # 直接安装指定版本
 *   node scripts/update_llama.mjs --current-exe <路径> # 指定参考的当前 llama-server.exe 路径
 */

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { fileURLToPath } from 'node:url';
import { inspectCudaDriver } from '../server/hardware.js';
import { getEffectiveConfig, saveUserConfig } from '../server/configManager.js';
import {
  compareBuildTags,
  extractBuildTag,
  installWindows,
  listRecentWindowsBuilds,
  resolveInstallBaseDir,
  verifyServer
} from '../server/environment.js';

const __filename = fileURLToPath(import.meta.url);

function parseArgs(argv) {
  const opts = { list: false, yes: false, tag: null, cuda: 'auto', currentExe: null, noSave: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') opts.help = true;
    else if (arg === '--list') opts.list = true;
    else if (arg === '-y' || arg === '--yes') opts.yes = true;
    else if (arg === '--no-save') opts.noSave = true;
    else if (arg === '--tag' && argv[i + 1]) opts.tag = argv[++i];
    else if (arg === '--cuda' && argv[i + 1]) opts.cuda = argv[++i];
    else if (arg === '--current-exe' && argv[i + 1]) opts.currentExe = argv[++i];
  }
  return opts;
}

function printHelp() {
  console.log(`
llama.cpp 引擎检查更新与升级脚本

用法:
  node scripts/update_llama.mjs [选项]

选项:
  --list                仅检查并列出最近 5 个可用版本，不下载
  --yes, -y             跳过交互提示，默认安装第 1 个（最新版本）
  --tag <bXXXX>         直接下载安装指定 Release Tag（如 b13739）
  --current-exe <路径>  指定当前 llama-server.exe 路径，用于确定原目录
  --no-save             下载完成后不自动写入项目配置
  -h, --help            显示此帮助信息
`.trim());
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  if (process.platform !== 'win32' || !['x64', 'arm64'].includes(process.arch)) {
    throw new Error('当前脚本仅支持 Windows x64 和 ARM64 平台');
  }

  const effective = getEffectiveConfig();
  const currentExe = opts.currentExe || effective.config.executablePath || '';
  const targetBaseDir = resolveInstallBaseDir(currentExe);

  console.log('============================================================');
  console.log('  🦙 llama.cpp 引擎检查更新工具');
  console.log('============================================================');

  let currentVersion = null;
  if (currentExe && fs.existsSync(currentExe)) {
    try {
      currentVersion = await verifyServer(currentExe);
    } catch {}
  }
  const currentTag = extractBuildTag(currentVersion, currentExe);

  console.log(`当前配置路径: ${currentExe || '（未配置）'}`);
  console.log(`当前引擎版本: ${currentVersion ? `${currentVersion}${currentTag ? ` [${currentTag}]` : ''}` : (currentTag || '未检测到')}`);
  console.log(`安装基础目录: ${targetBaseDir}`);

  const hardware = await inspectCudaDriver();
  console.log(`驱动支持 CUDA: ${hardware.cuda || '未检测到（将匹配 CPU 版）'}`);
  console.log('正在查询最近 5 个官方可用版本...');

  const releases = await listRecentWindowsBuilds(process.arch, hardware.cuda, 5, msg => console.log('  ' + msg));
  const latestTag = releases[0]?.tag || null;
  const hasUpdate = Boolean(latestTag && (!currentTag || compareBuildTags(latestTag, currentTag) > 0));

  console.log('');
  console.log(hasUpdate
    ? `✨ 发现新版本: ${latestTag}（当前: ${currentTag || '未安装'}）`
    : `✅ 当前已是最新版本 (${currentTag || latestTag || '未知'})`);
  console.log('');
  console.log('最近 5 个可安装版本（默认第 1 项）:');
  releases.forEach((item, idx) => {
    const marks = [];
    if (idx === 0) marks.push('默认/最新');
    if (currentTag && item.tag?.toLowerCase() === currentTag.toLowerCase()) marks.push('当前版本');
    const datePart = item.publishedAt ? ` · ${item.publishedAt.slice(0, 10)}` : '';
    const markPart = marks.length ? ` [${marks.join(', ')}]` : '';
    console.log(`  ${idx + 1}. ${item.tag} (${item.label}${datePart})${markPart}`);
    console.log(`     -> ${path.join(targetBaseDir, item.dirName)}`);
  });

  if (opts.list) return;

  let chosenTag = opts.tag;
  if (!chosenTag) {
    if (opts.yes || !input.isTTY) {
      chosenTag = releases[0].tag;
    } else {
      const rl = readline.createInterface({ input, output });
      try {
        const answer = (await rl.question(`\n请选择要下载的版本编号 [1-${releases.length}]（直接回车默认 1，输入 q 取消）: `)).trim();
        if (answer.toLowerCase() === 'q') {
          console.log('已取消更新。');
          return;
        }
        const index = answer === '' ? 0 : Number.parseInt(answer, 10) - 1;
        if (!Number.isInteger(index) || index < 0 || index >= releases.length) {
          throw new Error(`无效的选择: ${answer}`);
        }
        chosenTag = releases[index].tag;
      } finally {
        rl.close();
      }
    }
  }

  console.log(`\n开始下载并安装 ${chosenTag} 到 ${targetBaseDir} ...`);
  let lastLine = '';
  const result = await installWindows(
    (msg, percent) => {
      const text = percent != null ? `${msg} (${percent}%)` : msg;
      if (text !== lastLine) {
        console.log('  ' + text);
        lastLine = text;
      }
    },
    hardware,
    undefined,
    { tag: chosenTag, cuda: opts.cuda, baseDir: targetBaseDir }
  );

  if (!opts.noSave) {
    saveUserConfig({ executablePath: result.executablePath });
  }

  console.log('');
  console.log('============================================================');
  console.log('  🎉 llama.cpp 升级完成！');
  console.log(`  • 版本号:   ${result.version}`);
  console.log(`  • 运行类型: ${result.label}`);
  console.log(`  • 引擎路径: ${result.executablePath}`);
  if (!opts.noSave) {
    console.log('  • 配置状态: 已自动更新项目配置中的 executablePath');
  }
  console.log('============================================================');
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch(err => {
    console.error(`\n❌ 更新失败: ${err.message}`);
    process.exitCode = 1;
  });
}
