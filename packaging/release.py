"""Build Windows x64 portable Lite package from the installed production dependencies.

当前脚本仅打包 Lite 版本（已移除 Full 版本打包逻辑）。

==================== Lite 版本说明 ====================
一、打包时本机环境需要准备的内容：
  1. Node.js (Windows x64，需支持内置 node:sqlite 模块，且 node / npm.cmd 在 PATH 中)
  2. 已安装且与 package-lock.json 版本一致的生产依赖 node_modules（若版本不匹配请先执行 npm ci）
  3. Python (Windows x64)，且当前环境已安装 packaging 与 huggingface-hub（及其依赖）
  4. .NET Framework 4.x 编译器 (%WINDIR%/Microsoft.NET/Framework64/v4.0.30319/csc.exe)，用于编译 Launcher.cs

二、Lite 版本压缩包内会自动包含的内容：
  1. LlamaSimpleDashboard.exe : 由 packaging/Launcher.cs 编译的桌面启动器（系统托盘）
  2. runtime/node.exe         : 便携式 Node.js 运行时
  3. runtime/python/          : 裁剪后的便携式 Python 运行时 + huggingface-hub（供下载器使用）
  4. app/                     : 前端构建产物 dist/、后端 server/*.js 及辅助脚本、默认配置、生产依赖 node_modules
  5. LICENSE 与 使用说明.txt

三、Lite 版本【不包含】、用户解压运行后仍需自行准备的内容：
  1. llama.cpp 推理引擎（llama-server.exe 及对应 CUDA/Vulkan DLL）：
     首次启动后在“设置 -> 环境检测”中在线下载，或手动指定本地已有的 llama-server.exe（需匹配显卡驱动）。
  2. GGUF 模型文件：
     需将模型放入 models/ 目录、在设置中指定已有模型目录，或通过界面在线下载。
  3. 运行时数据目录（config/、logs/、models/）：首次启动时自动创建，不随包分发。
=======================================================
"""
from importlib.metadata import distribution
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
from zipfile import ZipFile, ZIP_DEFLATED
from packaging.requirements import Requirement

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'release'
APP = 'LlamaSimpleDashboard'


def copy(src, dest):
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(src, dest)


def bundle_python(dest):
    base = Path(sys.base_prefix)
    version = f'python{sys.version_info.major}{sys.version_info.minor}'
    for name in ['python.exe', version + '.dll', 'python3.dll', 'LICENSE.txt']:
        copy(base/name, dest/name)
    for dll in base.glob('vcruntime*.dll'):
        copy(dll, dest/dll.name)
    for dll in (base/'DLLs').iterdir():
        if dll.is_file() and dll.suffix.lower() in ('.pyd', '.dll') and not dll.name.lower().startswith(('_test', '_tk', 'tk', 'tcl')):
            copy(dll, dest/'DLLs'/dll.name)
    with ZipFile(dest/(version + '.zip'), 'w', ZIP_DEFLATED) as lib:
        for source in (base/'Lib').rglob('*.py'):
            rel = source.relative_to(base/'Lib')
            if rel.parts[0] not in ('site-packages', 'test', 'idlelib', 'tkinter', 'ensurepip', 'venv'):
                lib.write(source, rel.as_posix())
    (dest/(version + '._pth')).write_text(version + '.zip\nDLLs\npackages\n', encoding='ascii')
    # Only installed wheel contents needed by the fallback downloader.
    pending = [Requirement('huggingface-hub')]
    seen = set()
    while pending:
        req = pending.pop()
        if req.marker and not req.marker.evaluate({'extra': ''}):
            continue
        dist = distribution(req.name)
        if dist.version not in req.specifier:
            raise ValueError(f'{req} required, found {dist.version}')
        if dist.name in seen:
            continue
        seen.add(dist.name)
        pending.extend(Requirement(spec) for spec in dist.requires or [])
        for item in dist.files or []:
            if item.is_absolute() or '..' in item.parts or item.suffix == '.pyc' or item.name == 'direct_url.json':
                continue
            src = item.locate()
            if not src.is_file():
                continue
            copy(src, dest/'packages'/item)


def assemble(base):
    app = base/'app'
    compiler = Path(os.environ['WINDIR'])/'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    subprocess.run([compiler, '/nologo', '/target:winexe', '/platform:x64', '/codepage:65001',
                    '/out:' + str(base/(APP + '.exe')), ROOT/'packaging/Launcher.cs'], check=True)
    copy(Path(shutil.which('node')), base/'runtime/node.exe')
    bundle_python(base/'runtime/python')
    for name in ['package.json', 'src/utils/launchArgs.js', 'src/utils/modelNames.js',
                 'server/download_worker.py', 'server/windowsPicker.ps1',
                 'server/defaultConfig/config.default.json', 'server/defaultConfig/bookmarks.default.json']:
        copy(ROOT/name, app/name)
    for file in Path('server').glob('*.js'):
        if not file.name.endswith('.test.js'):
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
    with ZipFile(temp, 'w', ZIP_DEFLATED, compresslevel=3) as out:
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
        # 仅打包 Lite 版本（不含 llamacpp_cuda 推理引擎与模型文件）
        archive(base, 'Lite', version)


if __name__ == '__main__':
    main()

