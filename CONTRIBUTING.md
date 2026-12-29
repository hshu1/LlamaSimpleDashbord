# 参与贡献

1. 从 `muti` 创建分支，使用 Windows x64 和 Node.js 24。
2. 运行 `npm ci`、`npm run check` 和 `git diff --check`。修改打包流程时另跑[签名测试](TESTING.md#签名流程)。
3. PR 附复现步骤、测试结果和未测范围。按改动补充[专项验证](TESTING.md)。

| 改动 | 补充证据 |
|---|---|
| 存储 | 旧库副本、回滚和恢复 |
| 引擎与路由 | 构建号、启动与卸载结果 |
| UI | 改动前后截图或交互记录 |
| 打包 | [发布清单](doc/verification/release-checklist.md) |

不要提交个人配置、令牌、模型、运行日志或便携包。敏感问题见[安全反馈](SECURITY.md)。

渐进式类型检查沿用 JavaScript。为新模块添加 JSDoc，逐个加入 [tsconfig.json](tsconfig.json) 的 `include`，运行 `npm run typecheck`。
