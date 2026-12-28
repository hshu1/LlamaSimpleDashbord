# Llama.cpp 调度控制台

> 面向本地 GGUF 模型管理、llama.cpp 进程调度与 HuggingFace 多源下载的轻量桌面控制台（Windows）。

[![License](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/Platform-Windows-0078D4.svg)](https://github.com/hshu1/LlamaSimpleDashbord)
[![Node.js](https://img.shields.io/badge/Node.js-24-339933.svg)](https://nodejs.org/)
[![React](https://img.shields.io/badge/React-18-61DAFB.svg)](https://react.dev/)

## 底层推理引擎

本控制台用于可视化管理与调度开源推理引擎 [llama.cpp](https://github.com/ggml-org/llama.cpp)。发布包不包含推理引擎和模型文件，首次使用时可通过内置的「环境检测」自动下载官方发行包，或直接前往其 Releases 页面手动准备：

- <https://github.com/ggml-org/llama.cpp/releases>

## 目录

- [项目简介](#项目简介)
- [核心特性](#核心特性)
- [界面预览](#界面预览)
- [快速开始](#快速开始)
- [常用操作](#常用操作)
- [OpenAI API 接入](#openai-api-接入)
- [常见问题](#常见问题)
- [参与贡献](#参与贡献)
- [License](#license)

## 项目简介

Llama.cpp 调度控制台适合以下场景：

- 本地部署和切换多个 GGUF 大模型
- 按显存预算快速选择或微调启动参数
- 需要通过镜像源高速下载并断点续传 HuggingFace 模型
- 需要为 Cherry Studio、Chatbox 或自研脚本提供稳定的本地 OpenAI 兼容接口

核心价值：

- 单页三列流水线看板，无需在多级后台菜单中来回切换
- 自动识别硬件与 CUDA 版本，降低配置 `llama-server` 的门槛
- 支持单模型与多模型路由模式，所有配置和记录均保存在本地

## 核心特性

- 本地模型管理：自动扫描本地 GGUF 模型目录，支持重命名与快速切换
- 预设与显存估算：内置 8K / 32K / 64K 及混合卸载等多种预设，实时估算显存占用并按模型能力自动置灰不支持的参数
- 多模型并行路由：支持 Router 路由模式，可按需自动加载多个模型并配置空闲休眠
- 环境检测与自动安装：本地检测显卡型号、NVIDIA 驱动 CUDA 版本与设备识别结果，支持从官方 GitHub 拉取对应发行包并执行 SHA-256 校验（无可用 GPU 时回退纯 CPU 版）
- 多源下载与断点续传：支持 HuggingFace 命令行、网页直链与 `Repo/File` 格式解析，支持自定义镜像源、模型收藏与暂停续传
- 内置测试与日志：提供网页 Playground 流式对话、原生 WebUI 快捷入口和实时终端日志流
- OpenAI 协议兼容：默认暴露 `http://127.0.0.1:8080/v1`，可直接接入主流第三方客户端
- 便携运行与本地存储：提供 Windows x64 便携包与托盘启动器；数据基于 Node.js 原生 `node:sqlite` 本地持久化，离线可用

## 界面预览

### 1. 主控制台与多模型路由

<img src="./doc/images/dashboard_preview.jpg" alt="主控制台与多模型路由" width="100%" />

对应功能点：

- 顶部展示多模型路由网关运行状态、端口、显存占用与快捷控制（收起终端、复制端点、WebUI、重启/停止）
- 中部支持网关日志与单模型日志分栏实时查看，并可切换至快速推断对话
- 下方三列流水线分别管理已有模型、预设模板套用以及本次启动参数与显存预估

### 2. 系统设置与环境检测

<img src="./doc/images/settings_env.png" alt="系统设置与环境检测" width="100%" />

对应功能点：

- 一键检测本机显卡型号、NVIDIA 驱动支持的 CUDA 版本及匹配的推理引擎版本
- 支持自动扫描路径、手动选择 `llama-server.exe` 与本地 GGUF 模型目录
- 配置持久化至本地 SQLite，支持一键恢复出厂默认配置

### 3. 模型快捷解析与下载

<img src="./doc/images/download_parse.png" alt="模型快捷解析与下载" width="100%" />

对应功能点：

- 粘贴 `hf download` 命令或 HuggingFace 链接自动解析仓库与 GGUF 文件名
- 支持切换下载源/镜像端点与配置 HF Access Token
- 支持自定义模型名称、备注，一键仅加入收藏或收藏并立即下载

### 4. 实时下载任务管理

<img src="./doc/images/download_tasks.png" alt="实时下载任务管理" width="100%" />

对应功能点：

- 实时展示全局下行速率、单任务进度、已下载体积与预计剩余时间
- 按下载中、已暂停、已完成与异常状态分类筛选，支持单任务或全部暂停与续传

### 5. 本地已有模型管理

<img src="./doc/images/local_models.png" alt="本地已有模型管理" width="100%" />

对应功能点：

- 按名称、API 别名、量化类型或显示状态检索本地 GGUF 模型
- 支持重命名、复制 API 别名、隐藏/标记失效、打开所在目录与直接启动

## 快速开始

### Windows 便携版（推荐）

便携包为超轻量包（约 1 MB），**不内置** Node.js、Python、推理引擎与模型。启动器依赖 Windows .NET Framework 4.x，启动时会自动检测本机 Node.js 24 (x64)，若缺失则自动从国内镜像（失败回退官方源）下载并校验解压至 `runtime/node.exe`；模型下载由纯 Node.js 实现，无需 Python。

1. 将便携版 ZIP 解压到任意可写目录，双击 `LlamaSimpleDashboard.exe`（若本机未安装 Node.js 24，首次启动会自动下载运行时）。
2. 首次启动会自动打开浏览器设置页，点击「环境检测」按提示下载安装 `llama.cpp`，或手动选择已有的 `llama-server.exe`。
3. 将 GGUF 模型放入 `models` 目录，或在设置中选择已有模型目录并保存。
4. 回到主页选择模型与预设方案，点击启动服务即可使用。

运行与升级说明：

- 再次双击 `LlamaSimpleDashboard.exe` 会停止旧实例（含推理服务与下载任务）并重新启动。
- 关闭浏览器不会停止推理；关闭启动器窗口会最小化到系统托盘，右键托盘图标可重启、查看日志或退出。
- 升级前请先从托盘退出并备份 `config`，仅替换 `LlamaSimpleDashboard.exe` 与 `app`，保留 `config`、`models`、`logs`、`llamacpp_cuda` 与 `runtime`。

### 准备推理引擎与模型

- 在「系统设置 -> 运行环境与目录」点击「环境检测」，仅在本地校验现有 `llama-server.exe --version` 与硬件环境。
- 缺少引擎时点击「安装 llama.cpp」，控制台将按驱动支持的最高 CUDA 版本下载官方包、校验 SHA-256 并解压至 `bin/llama-runtime/`；若无可用 NVIDIA 驱动或为 ARM64 设备，则安装纯 CPU 版。
- 如无法访问 GitHub，可在其他设备下载并解压官方发行包及配套 CUDA 运行库，复制到本机后手动选择 `llama-server.exe` 保存即可。
- 支持通过命令行脚本独立初始化环境：`npm run setup -- --cuda cpu`（或 `node scripts/setup_env.mjs`）。

### 从源码运行

环境要求：

- Windows 10 / 11（64 位）
- Node.js 24 x64（需支持内置 `node:sqlite`）

克隆并安装依赖：

```bash
git clone -b muti https://github.com/hshu1/LlamaSimpleDashbord.git
cd LlamaSimpleDashbord
npm ci
```

日常使用（Windows 一键启动，按需构建前端并打开 `http://127.0.0.1:5175`）：

```bat
start.bat
```

命令行开发与生产模式：

```bash
# 开发模式（前端 Vite: 5173，后端 API: 5175）
npm run dev

# 生产模式（按需构建前端并由后端单端口托管: 5175）
npm start

# 仅强制重新构建前端
npm run build
```

### 构建便携包

构建环境需要 Windows x64、.NET Framework 4.x (`csc.exe`)、Node.js 24 x64 及 Python 3（仅用标准库运行打包脚本）。在仓库根目录执行：

```bat
npm ci
scripts\release.bat
```

打包脚本会构建前端、编译启动器并执行自动化冒烟校验，通过后输出轻量便携版 ZIP 至 `release/` 目录（不含 Node/Python 运行时，用户首次启动时自动检测或按需下载 Node.js）。

## 常用操作

| 目标 | 入口 | 说明 |
| --- | --- | --- |
| 选择并启动模型 | 首页三列看板 | 选中本地 GGUF 与预设方案，确认显存后启动 |
| 网页对话测试 | 顶部状态栏 -> `Playground` | 直接在控制台内验证流式输出 |
| 打开原生界面 | 顶部状态栏 -> `打开 WebUI` | 跳转到 `llama-server` 原生 Web 界面 |
| 下载与收藏模型 | `添加模型` / 下载中心 | 粘贴 HF 链接或命令，支持镜像测速与断点续传 |
| 继续中断的下载 | `添加模型 -> 实时下载任务 -> 已暂停` | 点击「继续下载」复用同目录临时文件 |
| 环境检测与安装 | `系统设置 -> 运行环境与目录` | 检测 GPU/CUDA 状态，安装或切换 `llama-server.exe` |
| 配置端口与路由 | `系统设置 -> 服务监听与网络` | 调整监听地址、端口以及多模型路由参数 |
| 查看运行日志 | 控制台日志面板 / 托盘右键 | 实时查看推理引擎与服务状态输出 |

## OpenAI API 接入

推理服务启动后默认监听 `http://127.0.0.1:8080`，提供标准 OpenAI 兼容端点。

### 第三方客户端（Cherry Studio / NextChat / Chatbox）

- API 类型：OpenAI 兼容
- Base URL：`http://127.0.0.1:8080/v1`
- API Key：任意非空字符串（例如 `not-needed`）
- 模型名称：当前运行的模型名或 `default`

### Python 调用示例

```python
from openai import OpenAI

client = OpenAI(base_url="http://127.0.0.1:8080/v1", api_key="not-needed")

response = client.chat.completions.create(
    model="default",
    messages=[{"role": "user", "content": "请简述量子计算的基本原理。"}],
    stream=True,
)

for chunk in response:
    print(chunk.choices[0].delta.content or "", end="", flush=True)
```

### cURL 验证

```bash
curl http://127.0.0.1:8080/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{"model":"default","messages":[{"role":"user","content":"你好"}]}'
```

## 常见问题

### 推荐模型初始化参数与路由配置保存在哪里？

内置推荐模型的初始参数与推荐收藏统一保存在只读模板 `server/defaultConfig/bookmarks.default.json` 中，用户通过控制台保存的专属模型参数统一持久化在 SQLite（源码版位于 `server/config/lamma.db`，便携版位于安装目录 `config/lamma.db`）。

单模型与多模型路由模式共享同一套参数优先级（从高到低）：**本次启动参数 > 控制台记忆的模型参数（SQLite） > 推荐模型初始化参数 > 全局默认值**。路由模式运行所需的 INI 文件仅在启动时动态生成于系统临时目录，服务停止后自动清理。

### 1. 下载中心支持哪些格式的模型地址？

支持以下三种格式，直接粘贴到下载框即可自动解析：

- 命令行：`hf download hf://org/repo/model.gguf`
- 网页链接：`https://huggingface.co/org/repo/blob/main/model.gguf`
- 简写路径：`org/repo/model.gguf`

### 2. 下载中途重启程序后如何续传？

进入「添加模型 -> 实时下载任务 -> 已暂停」点击「继续下载」。使用相同下载源且远端支持断点续传时，会自动复用原模型目录中的临时文件。若更换了安装目录或无历史记录，向原目录重新添加同一任务即可。

### 3. 环境变量与敏感凭据如何处理？

- 可通过环境变量 `LLAMA_SERVER_EXECUTABLE` 指定 `llama-server.exe` 的绝对路径。
- 控制台默认仅监听本机回环地址 `127.0.0.1:5175`，无需登录；准备引擎与模型后可完全离线使用。
- 升级前保存的 HF Token 需在下载面板针对所用 HTTPS 镜像重新保存一次。

### 4. 便携版与源码版可以共存吗？

两者的配置目录相互独立，但默认控制台端口均为 `5175`。重复启动时会替换同一用户的旧实例；若端口被其他软件占用，不会强制结束外部进程。

## 参与贡献

欢迎通过 Issue 或 Pull Request 参与改进：

- Bug 反馈请附带运行方式（便携版/源码版）、系统环境、复现步骤与关键日志
- 功能建议请说明使用场景与预期行为

## License

本项目基于 [MIT License](LICENSE) 开源。
