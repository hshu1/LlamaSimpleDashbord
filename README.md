# 🦙 Llama.cpp 调度控制台

<p align="center">
  <img src="https://img.shields.io/badge/license-MIT-blue.svg?style=flat-square" alt="License MIT" />
  <img src="https://img.shields.io/badge/Node.js-%3E%3D18.0.0-339933.svg?style=flat-square&logo=node.js" alt="Node.js Version" />
  <img src="https://img.shields.io/badge/React-18.3.1-61DAFB.svg?style=flat-square&logo=react" alt="React 18" />
  <img src="https://img.shields.io/badge/Vite-6.2.0-646CFF.svg?style=flat-square&logo=vite" alt="Vite 6" />
  <img src="https://img.shields.io/badge/Platform-Windows-0078D4.svg?style=flat-square&logo=windows" alt="Platform Support" />
  <img src="https://img.shields.io/badge/PRs-欢迎贡献-brightgreen.svg?style=flat-square" alt="PRs Welcome" />
</p>

<p align="center">
  一款适配 <strong>Llama.cpp</strong> 调度控制台与 <strong>HuggingFace GGUF</strong> 模型管理中枢。可以便捷管理配置启动以及模型下载。
</p>

<p align="center">
  <img src="./doc/images/dashboard_preview.png" alt="Llama.cpp 控制台极简三列流水线看板" width="100%" />
</p>

---

## 📑 目录

- [✨ 核心亮点](#-核心亮点)
- [🏃 快速开始](#-快速开始)
  - [方式 1: Windows 一键启动（推荐）](#方式-1-windows-一键启动推荐)
  - [方式 2: 命令行开发与生产模式](#方式-2-命令行开发与生产模式)
- [📖 极简操作流水线](#-极简操作流水线)
- [🌐 多源 HuggingFace 下载中心](#-多源-huggingface-下载中心)
- [🔌 第三方客户端与 OpenAI API 接入](#-第三方客户端与-openai-api-接入)
- [📂 目录结构说明](#-目录结构说明)
- [🛠️ 技术栈清单](#️-技术栈清单)
- [🤝 参与贡献](#-参与贡献)
- [📄 开源协议 (MIT License)](#-开源协议-mit-license)

---

## ✨ 核心亮点

- 🎨 **扁平极简的 UI 风格**：采用现代化扁平与去后台化设计，告别繁琐侧边栏与复杂多级跳转，提供沉浸清爽的三态主题与一站式直观看板。
- ⚡ **简单易用的管理**：本地 GGUF 模型秒级载入与一键点火启动、灵活预设方案调优、多源 HuggingFace 高速断点续传下载及 OpenAI 标准接口无缝兼容。

---

## 🏃 快速开始

### 环境依赖

- **Node.js**: `>= 18.0.0` (推荐 LTS 版本，支持内置 `node:sqlite`)
- **Python**: `>= 3.8` (用于 HuggingFace 多线程下载模块，需预装 `pip install huggingface_hub`)
- **llama.cpp** 可在控制台的「系统设置 → 运行环境与目录」中点击「环境检测」。已有安装会执行 `llama-server.exe --version` 检查。检测仅在本地进行。缺少程序时，点击「安装 llama.cpp」后，控制台才从官方 GitHub 下载 Windows 发行包，校验 SHA-256 并解压到项目的 `bin/llama-runtime/`，验证成功后自动保存程序路径。
  - GitHub API 返回 403、429 或不可用时，控制台会从[官方发布页](https://github.com/ggml-org/llama.cpp/releases)读取安装包信息。每个压缩包都要通过对应的 SHA-256 校验。如果发布页也无法访问，可在其他设备上下载并解压主程序及配套 CUDA 运行库，将完整目录复制到本机，再选择其中的 `llama-server.exe` 并保存。
  - 检测结果分别显示显卡型号、NVIDIA 驱动支持的 CUDA 版本、程序目录中的运行库和 llama.cpp 实际识别的设备。Windows x64 按驱动报告的版本选择不高于它的最高可用 CUDA 包。没有可用的 NVIDIA 驱动、没有匹配包或使用 Windows ARM64 时，点击安装后使用纯 CPU 版。已安装且可用的程序会保留。
  - 独立安装脚本也支持纯 CPU 安装，可运行 `node setup_env.mjs --cuda cpu`。
  - 「自动扫描路径」只查找本地路径。手动选择模型目录后需保存配置。监听地址、端口和多模型路由在「服务监听与网络」中设置。

---

### 方式 1: Windows 一键启动（推荐）

在项目根目录下，直接双击运行：

```bat
start.bat
```

再次双击 `start.bat` 会先停止本项目上一实例管理的模型服务和下载任务，再启动新控制台。旧窗口正常退出时自动关闭，启动失败时保留错误提示。其他软件占用端口时不会强制结束其进程。

启动成功后，默认浏览器会打开控制台界面。
```
👉 控制台界面: http://127.0.0.1:5175
```

控制台仅监听本机回环地址，无需登录。安装依赖并完成前端构建后，使用本地 llama-server 和已下载的 GGUF 模型即可离线聊天。

可在主机上通过 `LLAMA_SERVER_EXECUTABLE` 指定该文件的绝对路径。升级前存储的 HF Token 需要在下载面板针对所用的 HTTPS 镜像重新保存一次。

---

### 方式 2: 命令行开发与生产模式

#### 1. 克隆仓库并安装依赖
```bash
git clone https://github.com/hshu1/lammaManage.git
cd lammaManage
npm install
```

#### 2. 开发模式 (前端 Vite HMR + 后端热重载)
```bash
npm run dev
```
* **前端开发服务 (Vite)**: `http://localhost:5173`
* **后端 API 接口**: `http://localhost:5175`

#### 3. 生产模式 (前端构建并由 Express 单端口托管)
```bash
# 自动构建前端并启动服务。Windows 下双击 start.bat 也会自动构建源码。
npm start
# 浏览器访问: http://127.0.0.1:5175
```

---

## 📖 极简操作流水线

```mermaid
graph LR
    A[1. 导入/下载 GGUF 模型] --> B[2. 选择模型与预设方案]
    B --> C[3. 实时显存预估与微调]
    C --> D[4. 一键点火启动推理]
    D --> E[5. 网页 Playground 测试 / 第三方客户端接入]
```

1. **选择模型**：在左侧「本地模型库」选中目标模型（或在右上角「下载中心」粘贴 HuggingFace 地址极速下载）。
2. **选择预设方案**：在中间列直接点击推荐方案（例如 **方案 A 32K**、**日常轻量 8K** 或 **纯 GPU 64K**），右侧参数面板将毫秒级自动填充最佳参数组合。
3. **确认显存与启动**：观察右侧底部的「显存估算面板」，确认符合硬件预算后，点击 **「🚀 确认参数并启动服务」**。
4. **测试与接入**：
   - 点击状态岛的 **「Playground」** 直接在网页内测试流式输出；
   - 或点击 **「打开 WebUI」** 进入 Llama.cpp 原生交互界面；
   - 或将 `http://127.0.0.1:8080/v1` 填入 Cherry Studio 等客户端畅享推理！

---

## 🌐 多源 HuggingFace 下载中心

支持在下载中心顶部直接粘贴各种形式的模型地址或命令：

```text
# 格式 1: 命令行格式
hf download hf://empero-ai/Qwen3.8-9B-GGUF/Qwen3.8-9B-Q4_K_M.gguf

# 格式 2: HuggingFace 网页直链
https://huggingface.co/Qwen/Qwen2.5-7B-Instruct-GGUF/blob/main/qwen2.5-7b-instruct-q4_k_m.gguf

# 格式 3: 极简 Repo/Filename 形式
Qwen/Qwen2.5-7B-Instruct-GGUF/qwen2.5-7b-instruct-q4_k_m.gguf
```

- 支持一键 **收藏模型** 与 **断点续传**；
- 多镜像源自动测速与选择，保障国内无障碍高速下载。

---

## 🔌 第三方客户端与 OpenAI API 接入

Llama.cpp 服务启动后将默认监听 `http://127.0.0.1:8080`，提供完整的 OpenAI 协议端点。

### 1. Cherry Studio / NextChat / Chatbox 客户端配置
- **API 类型**: `OpenAI API 兼容`
- **Base URL**: `http://127.0.0.1:8080/v1`
- **API Key**: 随意填写（例如 `123456`）
- **模型名称**: 填写当前运行的模型名称或 `default`

### 2. Python (OpenAI SDK) 调用示例
```python
from openai import OpenAI

client = OpenAI(
    base_url="http://127.0.0.1:8080/v1",
    api_key="not-needed"
)

response = client.chat.completions.create(
    model="default",
    messages=[
        {"role": "system", "content": "你是一个严谨且乐于助人的 AI 助手。"},
        {"role": "user", "content": "请用一段话简述量子计算的基本原理。"}
    ],
    stream=True
)

for chunk in response:
    content = chunk.choices[0].delta.content or ""
    print(content, end="", flush=True)
```

### 3. cURL 命令行验证
```bash
curl http://127.0.0.1:8080/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "default",
    "messages": [{"role": "user", "content": "你好！"}]
  }'
```

---

## 📂 目录结构说明

```
lammaManage/
├── package.json                    # 项目依赖、构建指令与开源元数据
├── vite.config.js                  # Vite 编译配置与后端 API 代理
├── dev.js                          # 一键前后端热更新调试启动器
├── start.bat                       # Windows 一键生产运行脚本
├── index.html                      # 前端 HTML 入口
├── LICENSE                         # MIT 开源许可证文件
├── README.md                       # 详细中英文项目文档
├── doc/                            # 设计规范、架构文档与演示预览图
│   ├── images/                     # UI 界面高清截图
│   ├── 当前存储设计方案.md          # JSON + SQLite 分层存储规范
│   └── 界面布局与交互设计规范.md    # 极简单页流水线看板规范
│
├── server/                         # 后端服务层 (Node.js + Express + SQLite)
│   ├── index.js                    # Express 主入口 (路由、静态托管、SSE 事件总线)
│   ├── db.js                       # SQLite 数据持久化与数据库迁移
│   ├── configManager.js            # 混合配置分层合并引擎
│   ├── llamaManager.js             # llama-server 进程生命周期调度与日志分流
│   ├── modelManager.js             # 本地 GGUF 智能扫描与文件系统交互
│   ├── hfDownloader.js             # HuggingFace 任务队列与下载状态机
│   ├── download_worker.py          # Python 多线程高速下载 Worker
│   ├── defaultConfig/              # 📦 初始出厂基准数据 (只读 JSON)
│   │   ├── config.default.json
│   │   └── bookmarks.default.json
│   └── config/                     # 💾 运行时数据库目录 (自动生成)
│       └── lamma.db
│
└── src/                            # 前端核心源码 (React 18 + Vite)
    ├── main.jsx                    # React 根节点挂载
    ├── App.jsx                     # 全局状态管理、主题控制与 SSE 实时同步
    ├── index.css                   # 极简 Slate 色系与 Glassmorphism 设计系统
    ├── api/
    │   └── client.js               # RESTful API 请求库与 SSE 订阅器
    ├── theme/
    │   └── themeConfig.js          # 色彩规范令牌与三态主题转换器
    ├── utils/
    │   ├── vramCalculator.js       # 核心显存精细估算引擎
    │   ├── hfParser.js             # HuggingFace 命令行智能正则解析器
    │   └── formatters.js           # 数据单位与时间格式化工具
    └── components/                 # 现代化组件库
        ├── Header.jsx              # 顶部导航栏与快捷操作入口
        ├── HomeView.jsx            # 🎛️ 核心三列流水线看板与灵动状态岛
        ├── DownloadTab.jsx         # 🌐 HuggingFace 极速下载与收藏中心
        ├── SettingsTab.jsx         # ⚙️ 系统设置与 OpenAI 接口接入指南
        ├── PresetModal.jsx         # ⚡ 方案创建与微调弹窗
        ├── ResetPresetsModal.jsx   # 🔄 方案重置与恢复管理弹窗
        ├── FileBrowserModal.jsx    # 📁 原生文件/目录选择与浏览模态框
        ├── LogViewer.jsx           # 终端实时日志监视器 (ANSI 色彩高亮)
        ├── ChatPlayground.jsx      # 简易对话测试 Playground
        └── Toast.jsx               # 全局浮动状态通知系统
```

---

## 🛠️ 技术栈清单

| 维度 | 技术选型 | 说明 |
| :--- | :--- | :--- |
| **前端框架** | React 18.3.1 + Vite 6.2.0 | 高性能单页应用，毫秒级 HMR 热更新 |
| **UI 图标库** | Lucide React | 现代化矢量图标体系 |
| **设计系统** | Vanilla CSS + CSS Variables | 响应式布局、毛玻璃特效与 Slate 调色盘 |
| **后端运行环境** | Node.js (ES Modules) | 原生 ESM 模块系统支持 |
| **Web 框架** | Express 4.21.2 | 轻量可靠的 REST API 与静态资源托管 |
| **实时通信** | Server-Sent Events (SSE) | 毫秒级单向事件流推送（日志/进度/状态） |
| **数据持久化** | `node:sqlite` (Node 原生) | 零外部二进制依赖的轻量嵌入式数据库 |
| **下载引擎** | Python 3 + `huggingface_hub` | 稳定高效的多线程断点续传加速下载 |

---

## 🤝 参与贡献

欢迎提交 Issue 或 Pull Request 来共同完善这个项目！

---

## 📄 开源协议 (MIT License)

本项目基于 [MIT License](file:///d:/99_lamma/lammaManage/LICENSE) 协议开源。

```
MIT License

Copyright (c) 2026 hshu1

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.
```
