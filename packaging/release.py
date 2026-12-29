"""Build Windows x64 portable Lite or Full packages.

默认打包 Lite。使用 --full 时附带官方 Node.js 24 x64 可执行文件及许可证。

==================== Lite 版本说明 ====================
一、打包时本机环境需要准备的内容：
  1. Node.js (Windows x64，需支持内置 node:sqlite 模块，且 node / npm.cmd 在 PATH 中)
  2. 已安装且与 package-lock.json 版本一致的生产依赖 node_modules（若版本不匹配请先执行 npm ci）
  3. Python 3（仅用于执行本打包脚本，仅使用标准库，无需额外 pip 依赖）
  4. .NET Framework 4.x 编译器 (%WINDIR%/Microsoft.NET/Framework64/v4.0.30319/csc.exe)，用于编译 Launcher.cs

二、Lite 版本压缩包内会自动包含的内容：
  1. winLlamaCppDeck.exe : 由 packaging/Launcher.cs 编译的桌面启动器（系统托盘 + 自动检测/下载 Node.js 24 运行时）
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
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time
from urllib.parse import urlsplit
from urllib.request import urlopen
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'release'
APP = 'winLlamaCppDeck'
NODE_VERSION = '24.18.0'
# https://nodejs.org/dist/v24.18.0/SHASUMS256.txt (Windows x64 ZIP).
NODE_ZIP_SHA256 = '0ae68406b42d7725661da979b1403ec9926da205c6770827f33aac9d8f26e821'
VERSION_RE = re.compile(r'^v?(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$')


def normalize_version(raw):
    text = (raw or '').strip()
    match = VERSION_RE.match(text)
    if not match:
        raise ValueError(f'无效版本号: {raw}（期望格式如 2.0.0 或 2.1.0-rc.1）')
    return f'{match.group(1)}.{match.group(2)}.{match.group(3)}{match.group(4) or ""}'


def bump_version(base, part):
    match = VERSION_RE.match((base or '').strip())
    if not match:
        raise ValueError(f'无法基于版本号 {base} 递增')
    major, minor, patch = int(match.group(1)), int(match.group(2)), int(match.group(3))
    suffix = match.group(4) or ''
    if part == 'major':
        major, minor, patch = major + 1, 0, 0
    elif part == 'minor':
        minor, patch = minor + 1, 0
    elif part == 'patch':
        patch += 1
    else:
        raise ValueError(f'不支持的递增类型: {part}')
    return f'{major}.{minor}.{patch}{suffix}'


def read_pkg_version():
    return json.loads((ROOT / 'package.json').read_text(encoding='utf-8'))['version']


def resolve_version(args):
    package_version = normalize_version(read_pkg_version())
    if os.environ.get('GITHUB_REF_TYPE') == 'tag':
        tag = os.environ['GITHUB_REF_NAME']
        if normalize_version(tag) != package_version or args.version or args.bump:
            raise ValueError(f'发布标签 {tag} 与 package.json 版本 {package_version} 不一致')
    if args.version:
        return normalize_version(args.version), 'cli'
    if args.bump:
        return bump_version(package_version, args.bump), f'bump({args.bump}) from package.json'
    return package_version, 'package.json'


def update_json_version(path, version, update_lock_root=False):
    raw = path.read_text(encoding='utf-8')
    updated, count = re.subn(
        r'("version"\s*:\s*")[^"]*(")',
        rf'\g<1>{version}\g<2>',
        raw,
        count=1
    )
    if count != 1:
        raise ValueError(f'无法在 {path} 中更新 version 字段')
    if update_lock_root:
        updated, lock_count = re.subn(
            r'(""\s*:\s*\{[^{}]*?"version"\s*:\s*")[^"]*(")',
            rf'\g<1>{version}\g<2>',
            updated,
            count=1,
            flags=re.DOTALL
        )
        if lock_count != 1:
            raise ValueError(f'无法在 {path} 的 packages[""] 中更新 version 字段')
    if updated != raw:
        path.write_text(updated, encoding='utf-8')


def sync_package_versions(version):
    update_json_version(ROOT / 'package.json', version)
    lock_path = ROOT / 'package-lock.json'
    if lock_path.exists():
        update_json_version(lock_path, version, update_lock_root=True)


def copy(src, dest):
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(src, dest)


def bundle_node(base):
    distribution = f'node-v{NODE_VERSION}-win-x64'
    url = f'https://nodejs.org/dist/v{NODE_VERSION}/{distribution}.zip'
    archive_path = base.parent / f'{distribution}.zip'
    print(f'Downloading official Node.js {NODE_VERSION} x64', flush=True)
    with urlopen(url, timeout=60) as response, archive_path.open('wb') as output:
        shutil.copyfileobj(response, output)
    with archive_path.open('rb') as archive_file:
        if hashlib.file_digest(archive_file, 'sha256').hexdigest() != NODE_ZIP_SHA256:
            raise ValueError(f'Node.js ZIP SHA-256 mismatch: {distribution}')

    runtime = base / 'runtime'
    runtime.mkdir()
    with ZipFile(archive_path) as node_zip:
        for name in ('node.exe', 'LICENSE'):
            with node_zip.open(f'{distribution}/{name}') as source, (runtime / name).open('wb') as output:
                shutil.copyfileobj(source, output)


def assemble(base, version):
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
    update_json_version(app/'package.json', version)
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


def signing_config():
    thumbprint = os.environ.get('LLAMA_SIGN_THUMBPRINT', '').replace(' ', '').upper()
    if not re.fullmatch('[0-9A-F]{40}', thumbprint):
        raise ValueError('请设置 LLAMA_SIGN_THUMBPRINT（Windows 证书指纹，40 位十六进制）')
    timestamp = os.environ.get('LLAMA_TIMESTAMP_URL', '').strip()
    url = urlsplit(timestamp)
    if url.scheme != 'https' or not url.hostname or url.username is not None or url.fragment:
        raise ValueError('请设置 LLAMA_TIMESTAMP_URL（HTTPS RFC 3161 时间戳服务）')
    store = os.environ.get('LLAMA_SIGN_STORE', 'CurrentUser')
    if store not in ('CurrentUser', 'LocalMachine'):
        raise ValueError('LLAMA_SIGN_STORE 仅支持 CurrentUser 或 LocalMachine')
    return find_signtool(), thumbprint, timestamp, store


def find_signtool():
    sdk = Path(os.environ['ProgramFiles(x86)']) / 'Windows Kits/10/bin'
    versions = [p for p in sdk.glob('*/x64/signtool.exe')
                if re.fullmatch(r'\d+(?:\.\d+)+', p.parents[1].name)]
    if not versions:
        raise FileNotFoundError('未找到 Windows SDK x64 SignTool，请安装 Windows SDK 签名工具')
    return max(versions, key=lambda p: tuple(map(int, p.parents[1].name.split('.'))))


def sign_launcher(exe, config):
    tool, thumbprint, timestamp, store = config
    # /sha1 selects a certificate in the Windows store. Both digests use SHA-256.
    subprocess.run([
        tool, 'sign', '/s', 'My', *(['/sm'] if store == 'LocalMachine' else []),
        '/sha1', thumbprint, '/fd', 'SHA256', '/tr', timestamp, '/td', 'SHA256', exe
    ], check=True, timeout=180)


def verify_launcher(exe, tool):
    # /tw makes a missing timestamp a warning. Any nonzero exit blocks publication.
    subprocess.run([tool, 'verify', '/pa', '/all', '/tw', '/v', exe],
                   check=True, timeout=90)


def archive(base, edition, version, signing=None):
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
            if signing:
                verify_launcher(extracted/(APP + '.exe'), signing[0])
            subprocess.run(['node', 'packaging/smoke.mjs', extracted, edition], check=True, timeout=160)
    move_replace(temp, OUT/name)
    print(OUT/name, flush=True)


def parse_args():
    parser = argparse.ArgumentParser(description='Build Windows x64 portable Lite or Full package.')
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--sign', action='store_true', help='使用 Windows 证书库签署启动器，验签失败时中止')
    mode.add_argument('--verify-exe', type=Path, help='仅验证指定 EXE 的签名和时间戳，无需私钥')
    parser.add_argument('--full', action='store_true', help='内置官方 Node.js 24 x64')
    parser.add_argument('--version', help='显式指定版本号（如 2.0.0 或 2.1.0-rc.1，可带 v 前缀）')
    parser.add_argument('--bump', choices=('patch', 'minor', 'major'),
                        help='基于 package.json 自动递增版本号')
    parser.add_argument('--sync-pkg', action='store_true',
                        help='将解析后的版本号同步写回 package.json 和 package-lock.json')
    parser.add_argument('--dry-run', action='store_true',
                        help='仅预览版本号和输出文件名，不修改文件或打包')
    args = parser.parse_args()
    if args.verify_exe and (args.version or args.bump or args.sync_pkg or args.dry_run or args.full):
        parser.error('--verify-exe 不能与打包参数一起使用')
    return args


def main():
    args = parse_args()
    if args.verify_exe:
        exe = args.verify_exe.resolve(strict=True)
        if not exe.is_file() or exe.suffix.lower() != '.exe':
            raise ValueError('请选择 EXE 文件')
        verify_launcher(exe, find_signtool())
        return
    os.chdir(ROOT)
    version, source = resolve_version(args)
    edition = 'Full' if args.full else 'Lite'
    if args.sign:
        edition += '-Signed'
    archive_name = f'{APP}-v{version}-{edition}-win-x64.zip'
    print(f'Release version: {version} (source: {source})', flush=True)
    print(f'Target archive:  {OUT / archive_name}', flush=True)
    print('Launcher signing: ' + ('required' if args.sign else 'unsigned'), flush=True)
    if args.dry_run:
        return
    signing = signing_config() if args.sign else None
    if args.sync_pkg:
        sync_package_versions(version)
        print('Synced version to package.json and package-lock.json', flush=True)
    subprocess.run(['node', '-e', "require('node:sqlite'); if(process.arch !== 'x64') process.exit(1)"], check=True)
    subprocess.run(['npm.cmd', 'run', 'build'], check=True, env={**os.environ, 'NODE_ENV': 'production'})
    OUT.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=OUT) as staging:
        base = Path(staging)/APP
        base.mkdir()
        assemble(base, version)
        if args.full:
            bundle_node(base)
        if signing:
            sign_launcher(base/(APP + '.exe'), signing)
        archive(base, edition, version, signing)


if __name__ == '__main__':
    try:
        main()
    except (ValueError, OSError, KeyError) as error:
        raise SystemExit(str(error)) from None
    except subprocess.CalledProcessError as error:
        raise SystemExit(f'{Path(error.cmd[0]).name} failed (exit {error.returncode})') from None
    except subprocess.TimeoutExpired as error:
        raise SystemExit(f'{Path(error.cmd[0]).name} timed out') from None
