# 更新日志

## [v2.0.1](https://github.com/hshu1/winLlamaCppDeck/releases/tag/v2.0.1) · 2026-12-29

- 修复路由 INI 与单模型默认别名未校验问题：默认别名自动清洗方括号、空格、等号等非法字符（空值或保留名 `default` 回退为确定性哈希别名），并在路由 INI 生成及单模型启动时统一校验别名合法性。
- 收紧 `/api/models/open-folder`：路径限制在已配置的模型存储目录及其子路径内（含符号链接 `realpath` 校验及正反斜杠 UNC/驱动器相对路径拦截），仅对模型根目录允许首次自动创建，其余不存在路径直接返回 404 且不再自动建目录。
- 修复 `server/dbBackup.test.js` 子进程输出偶发干扰 `node --test` 通信通道的问题（显式隔离 `stdio` 并剥离 `NODE_TEST_CONTEXT`）。
- 修正 `doc/当前存储设计方案.md` 中的旧标题残留。
- 本版本为 `v2.0.0` 的补丁修复，兼容 `v2.0.0` 的 `winllamacppdeck.db` 数据库。Lite 和 Full 启动器仍未签名，校验值见[验收记录](doc/verification/release-checklist.md#v201-验收记录)及发布附件 `SHA256SUMS.txt`。

## [v2.0.0](https://github.com/hshu1/winLlamaCppDeck/releases/tag/v2.0.0) · 2026-12-29

- 产品统一命名为 `winLlamaCppDeck`，npm 包名为 `winllamacppdeck`。
- v2.0.0 只支持全新安装。请解压到新的空目录并重新配置。新数据库文件为 `winllamacppdeck.db`。
- 出厂推荐移除 `empero-ai/Qwen3.8-9B-GGUF`，其余 8 条保留。导入示例改用 `unsloth/Qwen3.5-9B-GGUF`。
- Windows x64 便携包提供 Lite 和 Full。Full 内置官方 Node.js `24.18.0` x64 及许可证，在跳过系统 Node、禁止运行时下载的条件下通过全新解压启动验证。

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

### 框架与依赖修复验收

- Windows x64、Node.js `24.18.0`。ESLint、TypeScript、JavaScript 语法检查和前端构建通过。Node 测试 74/74 通过（含真实引擎 HTTP 集成），Python 签名流程测试 6/6 通过。
- llama.cpp b13740（CUDA 12.4）通过进程启停与路由子进程清理测试。RTX 5060 Laptop GPU 通过冷启动、异常退出、生成和卸载测试。单驻留压力测试完成 31,749 token 输入和 4 次对话／向量模型切换，峰值整卡显存 6,635 MiB，退出后从峰值降至 528 MiB（基线 527 MiB）。

### 此前 Lite 发布验收

- 此前的 Lite 包构建自 `ce11348`。[该提交的 Windows CI](https://github.com/hshu1/winLlamaCppDeck/actions/runs/52438299095)与[该次 tag 构建](https://github.com/hshu1/winLlamaCppDeck/actions/runs/52438447987)均通过。
- 本地用 Node.js `24.18.0` 编译启动器并通过解压冒烟。全新目录启动包内服务后，首次加载及恢复出厂推荐都得到同样的 8 条。未验收在未安装 Node.js 24 的环境中双击启动器并自动下载运行时的流程。
- 本次重打的 Lite 和 Full 校验值见[验收记录](doc/verification/release-checklist.md#v200-验收记录)及发布附件 `SHA256SUMS.txt`。

## v1.2.0-muti · 2026-12-28

- 轻量便携包、运行时按需下载、纯 Node.js 下载器。
- 环境检测、引擎更新、视觉投影及推荐参数。

## v1.1.0-muti · 2026-12-13

- 修复后端边界问题，按 GGUF 能力限制启动参数。
