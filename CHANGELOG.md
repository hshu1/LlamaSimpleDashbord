# 更新日志

## v2.0.0（未发布）

- 产品统一命名为 `winLlamaCppDeck`，npm 包名为 `winllamacppdeck`。
- v2.0.0 只支持全新安装。请解压到新的空目录并重新配置。新数据库文件为 `winllamacppdeck.db`。

- 新增 ESLint、6 个模块的渐进式类型检查及 `npm run check`。
- 新增可选的 Windows 启动器签名与验签。默认包和 CI 包仍未签名。

新增[测试手册](TESTING.md)、覆盖率统计、Windows CI 报告和便携包验收流程。

| 提交 | 变更 |
|---|---|
| `8ac12e1` | 保留保存失败或请求中更新的参数草稿，修复中文分块与对话结束处理 |
| `2355982` | 拆分首页与下载窗口，修复镜像保存失败时的状态丢失 |
| `eaf1a2c` | 引擎参数检测、HTTP 集成测试、配置保存失败回滚 |
| `0211e15` | SQLite 迁移前备份、离线恢复、官方 Node.js 校验清单、进程及 GPU 验收 |

启动前请退出旧版托盘程序。无法访问 nodejs.org 时请预装 Node.js 24 x64。

### 依赖安全修复

- Express 更新至 `4.22.3`，运行时依赖更新至 `body-parser@1.20.9`、`proxy-addr@2.0.8` 和 `qs@6.16.3`。
- 构建依赖更新至 `vite@6.4.6`、`semver@6.3.2` 和 `source-map-js@1.3.0`。锁文件全新安装后，`npm audit` 和 `npm audit --omit=dev` 均报告 0 项漏洞。

### 本地验收

- Windows x64、Node.js `24.18.0`。ESLint、TypeScript、JavaScript 语法检查和前端构建通过。Node 测试 74/74 通过（含真实引擎 HTTP 集成），Python 签名流程测试 6/6 通过。
- llama.cpp b13740（CUDA 12.4）通过进程启停与路由子进程清理测试。RTX 5060 Laptop GPU 通过冷启动、异常退出、生成和卸载测试。单驻留压力测试完成 31,749 token 输入和 4 次对话／向量模型切换，峰值整卡显存 6,635 MiB，退出后从峰值降至 528 MiB（基线 527 MiB）。
- 本地未签名便携包 `winLlamaCppDeck-v2.0.0-Lite-win-x64.zip` 通过启动器编译、解压冒烟和包内运行时依赖版本核对。SHA-256 为 `E5764945E9C756512F7C910D31B27FAB8980AD9D469E98E7224423076ED60048`。

## v1.2.0-muti · 2026-12-28

- 轻量便携包、运行时按需下载、纯 Node.js 下载器。
- 环境检测、引擎更新、视觉投影及推荐参数。

## v1.1.0-muti · 2026-12-13

- 修复后端边界问题，按 GGUF 能力限制启动参数。
