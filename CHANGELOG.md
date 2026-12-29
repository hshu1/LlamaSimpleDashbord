# 更新日志

## 未发布

- 新增 ESLint、6 个模块的渐进式类型检查及 `npm run check`。
- 新增可选的 Windows 启动器签名与验签。默认包和 CI 包仍未签名。

新增[测试手册](TESTING.md)、覆盖率统计、Windows CI 报告和便携包验收流程。

| 提交 | 变更 |
|---|---|
| `8ac12e1` | 保留保存失败或请求中更新的参数草稿，修复中文分块与对话结束处理 |
| `2355982` | 拆分首页与下载窗口，修复镜像保存失败时的状态丢失 |
| `eaf1a2c` | 引擎参数检测、HTTP 集成测试、配置保存失败回滚 |
| `0211e15` | SQLite 迁移前备份、离线恢复、官方 Node.js 校验清单、进程及 GPU 验收 |

升级前退出托盘程序并备份配置目录。无法访问 nodejs.org 时请预装 Node.js 24 x64。

## [v1.2.0-muti](https://github.com/hshu1/LlamaSimpleDashbord/releases/tag/v1.2.0-muti) · 2026-12-28

- 轻量便携包、运行时按需下载、纯 Node.js 下载器。
- 环境检测、引擎更新、视觉投影及推荐参数。

## [v1.1.0-muti](https://github.com/hshu1/LlamaSimpleDashbord/tree/v1.1.0-muti) · 2026-12-13

- 修复后端边界问题，按 GGUF 能力限制启动参数。
