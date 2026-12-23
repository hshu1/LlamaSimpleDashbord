"""Build Windows x64 portable Lite package without bundling Node.js or Python runtimes.

当前脚本仅打包轻量 Lite 版本（不包含 Node.js / Python / llama.cpp 运行时与模型文件）。

==================== Lite 版本说明 ====================
一、打包时本机环境需要准备的内容：
  1. Node.js (Windows x64，需支持内置 node:sqlite 模块，且 node / npm.cmd 在 PATH 中)
  2. 已安装且与 package-lock.json 版本一致的生产依赖 node_modules（若版本不匹配请先执行 npm ci）
  3. Python 3（仅用于执行本打包脚本，仅使用标准库，无需额外 pip 依赖）
  4. .NET Framework 4.x 编译器 (%WINDIR%/Microsoft.NET/Framework64/v4.0.30319/csc.exe)，用于编译 Launcher.cs

二、Lite 版本压缩包内会自动包含的内容：
  1. LlamaSimpleDashboard.exe : 由 packaging/Launcher.cs 编译的桌面启动器（系统托盘 + 自动检测/下载 Node.js 24 运行时）
  2. app/                     : 前端构建产物 dist/、后端 server/*.js|*.mjs（含原生 Node 下载器）及辅助脚本、默认配置、生产依赖 node_modules
  3. LICENSE 与 使用说明.txt

三、Lite 版本【不包含】、用户解压运行后自动准备或自行配置的内容：
  1. Node.js 24 (x64) 运行时：
     启动器会自动检测本机已安装的 Node.js 24 (x64)；若缺失则自动从国内镜像（失败回退官方源）下载并校验解压至 runtime/node.exe。
  2. llama.cpp 推理引擎（llama-server.exe 及对应 CUDA/Vulkan DLL）：
     首次启动后在“设置 -> 环境检测”中在线下载，或手动指定本地已有的 llama-server.exe（需匹配显卡驱动）。
  3. GGUF 模型文件：
     需将模型放入 models/ 目录、在设置中指定已有模型目录，或通过界面在线下载（纯 Node.js 断点续传，无需 Python）。
  4. 运行时数据目录（config/、logs/、models/）：首次启动时自动创建，不随包分发。
=======================================================
"""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import time
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'release'
APP = 'LlamaSimpleDashboard'


def copy(src, dest):
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(src, dest)


def assemble(base):
    app = base/'app'
    framework = Path(os.environ['WINDIR'])/'Microsoft.NET/Framework64/v4.0.30319'
    compiler = framework/'csc.exe'
    subprocess.run([
        compiler, '/nologo', '/target:winexe', '/platform:x64', '/codepage:65001',
        '/r:System.IO.Compression.dll',
        '/r:System.IO.Compression.FileSystem.dll',
        '/out:' + str(base/(APP + '.exe')),
        ROOT/'packaging/Launcher.cs'
    ], check=True)
    for name in ['package.json', 'src/utils/launchArgs.js', 'src/utils/modelNames.js',
                 'server/windowsPicker.ps1',
                 'server/defaultConfig/config.default.json', 'server/defaultConfig/bookmarks.default.json']:
        copy(ROOT/name, app/name)
    for pattern in ('*.js', '*.mjs'):
        for file in Path('server').glob(pattern):
            if not file.name.endswith(('.test.js', '.test.mjs')):
                copy(file, app/file)
    shutil.copytree('dist', app/'dist')
    packages = json.loads(Path('package-lock.json').read_text(encoding='utf-8'))['packages']
    for name, meta in packages.items():
        if not name or meta.get('dev') or meta.get('optional'):
            continue
        if name in ('node_modules/lucide-react', 'node_modules/react-dom', 'node_modules/react', 'node_modules/scheduler'):
            continue  # Compiled into dist by Vite.
        folder = Path(name)
        if not folder.resolve().is_relative_to(ROOT/'node_modules'):
            raise ValueError(name)
        if json.loads((folder/'package.json').read_text(encoding='utf-8'))['version'] != meta['version']:
            raise ValueError('Run npm ci before packaging: ' + name)
        shutil.copytree(folder, app/folder, ignore=shutil.ignore_patterns('node_modules', '.git', '*.log', '.env*'), dirs_exist_ok=True)
    copy('LICENSE', base/'LICENSE')
    copy('packaging/使用说明.txt', base/'使用说明.txt')


def move_replace(src, dest, retries=5, delay=0.5):
    for attempt in range(retries):
        try:
            src.replace(dest)
            return
        except PermissionError:
            if attempt == retries - 1:
                raise PermissionError(
                    f'无法替换目标文件 {dest}，请关闭占用该压缩包的程序（如解压软件、资源管理器预览或杀毒软件扫描）后重试。'
                ) from None
            time.sleep(delay)


def archive(base, edition, version):
    name = f'{APP}-v{version}-{edition}-win-x64.zip'
    temp = base.parent/name
    with ZipFile(temp, 'w', ZIP_DEFLATED, compresslevel=6) as out:
        for file in sorted(base.rglob('*')):
            if file.is_file():
                out.write(file, APP + '/' + file.relative_to(base).as_posix())
    with ZipFile(temp) as out:
        with tempfile.TemporaryDirectory(prefix='verify dashboard ') as check:
            out.extractall(check)
            extracted = Path(check)/APP
            subprocess.run(['node', 'packaging/smoke.mjs', extracted, edition], check=True, timeout=160)
    move_replace(temp, OUT/name)
    print(OUT/name, flush=True)


def main():
    os.chdir(ROOT)
    subprocess.run(['node', '-e', "require('node:sqlite'); if(process.arch !== 'x64') process.exit(1)"], check=True)
    subprocess.run(['npm.cmd', 'run', 'build'], check=True, env={**os.environ, 'NODE_ENV': 'production'})
    OUT.mkdir(exist_ok=True)
    version = json.loads(Path('package.json').read_text())['version']
    with tempfile.TemporaryDirectory(dir=OUT) as staging:
        base = Path(staging)/APP
        base.mkdir()
        assemble(base)
        archive(base, 'Lite', version)


if __name__ == '__main__':
    main()
