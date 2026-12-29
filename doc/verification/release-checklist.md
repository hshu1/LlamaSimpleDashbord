# Windows x64 发布流程

版本 ______　提交 ______　日期 ______　验收人 ______

每次发版从 GitHub 默认分支 `main` 选择一个明确的提交。把验收结果标为通过、失败、未执行或不适用，并附 Actions 链接或脱敏结果。适用的必检项失败时暂停发布，修复后重新验收。

## 1. 选定候选提交

- [ ] `package.json` 和 `package-lock.json` 的版本一致，[变更记录](../../CHANGELOG.md)写明安装或升级要求、安全修复及未验证范围。
- [ ] [Windows CI](https://github.com/hshu1/winLlamaCppDeck/actions/workflows/windows.yml) 的成功记录对应候选提交，覆盖检查、测试、前端构建和启动器编译。
- [ ] 在 Windows x64、Node.js 24 下运行 `npm ci`、`npm audit` 和 `npm audit --omit=dev`，处理告警并记录审计结果。继续发布前记录任何剩余告警的影响及发布决定。

## 2. 验收便携包

- [ ] 执行 `npm run release`，确认包名版本与候选版本一致，并看到 `Lite smoke test passed`。
- [ ] 发布 Full 时执行 `npm run release:full` 并看到 `Full smoke test passed`。从新解压目录启动 EXE，跳过系统 Node 并禁止运行时下载，核对它使用包内的 `runtime/node.exe`。
- [ ] 在新目录解压，检查 ZIP 未夹带数据库、下载队列、日志、令牌、模型或本地运行时。
- [ ] 按[实机验证](../../TESTING.md#实机验证)复测有改动的功能，记录引擎版本、服务退出和端口释放。GPU 或路由改动需复测长上下文、模型切换及显存回落。
- [ ] 启动器或运行时引导有改动时，在新目录双击 EXE 验证首次启动、重启与退出。Node 自动下载有改动时，使用未安装 Node.js 24 的测试环境验证。发布说明记录未覆盖的路径。
- [ ] 声明支持覆盖升级时，用旧库副本验证迁移、失败回滚和[离线恢复](../../README.md#数据库升级与离线恢复)。仅支持全新安装的版本验证独立目录和新库，并在发布说明标明。
- [ ] 标明签名状态。签名包解压后[复核发布者和时间戳](../../SECURITY.md#windows-签名与验签)。

## 3. 打 tag 并发布

- [ ] 为候选提交创建 `vX.Y.Z` tag 并推送。确认 tag 对应的 Windows CI 和便携包任务均成功。
- [ ] 新建 GitHub Release 草稿，上传实际验收的 ZIP 及同批 `SHA256SUMS.txt`。可使用 tag 工作流产物，也可使用已验收的同一提交本地包。若同时上传 Lite 和 Full，两份 ZIP 的校验值分别记录，以实际上传的文件为准。
- [ ] 确认 tag 指向候选提交、附件齐全、校验值一致，发布说明包含安装要求、签名状态和验证范围，再发布。
- [ ] 从公开 Release 页面重新下载附件，核对 ZIP 的 SHA-256，确认版本和下载链接可用。

## v2.0.1 验收记录

发布日为 2026-12-29。[公开 Release](https://github.com/hshu1/winLlamaCppDeck/releases/tag/v2.0.1)

| 项目 | 结果 |
| --- | --- |
| Windows x64 CI | [仓库的 Windows 工作流](https://github.com/hshu1/winLlamaCppDeck/actions/workflows/windows.yml)记录 `v2.0.1` 的测试和打包结果。 |
| 本地检查与测试 | `npm run check`（ESLint 0 警告、TypeScript 类型检查、Node 测试 74/74、前端构建）通过；连续 5 次全量 `npm test` 零偶发失败。 |
| 本地 ZIP | Lite 和 Full 均以 Node.js `24.18.0` 构建，启动器编译与 `Lite smoke test passed` / `Full smoke test passed` 解压冒烟通过。两版启动器均未签名。 |
| Full 运行时 | 全新解压后跳过系统 Node 并禁止运行时下载，确认内置 `runtime/node.exe` 启动控制台、建库并正常退出。 |
| 升级兼容 | 兼容 `v2.0.0` 的 `winllamacppdeck.db` 数据库。未执行无 Node.js 24 环境下 Lite 版双击 EXE 自动下载运行时的实机验收。 |

公开 ZIP 的 SHA-256

```text
47233401d42318214dba3a2d03237d279fd0c126d55b4fd2cc05a6cb657836d6  winLlamaCppDeck-v2.0.1-Lite-win-x64.zip
35e3375814c788df0c6b9c1085e07d0074c0d22606a0d81b7ebd4a013df7bc45  winLlamaCppDeck-v2.0.1-Full-win-x64.zip
```

## v2.0.0 验收记录

发布日为 2026-12-29。[公开 Release](https://github.com/hshu1/winLlamaCppDeck/releases/tag/v2.0.0)

| 项目 | 结果 |
| --- | --- |
| Windows x64 CI | [仓库的 Windows 工作流](https://github.com/hshu1/winLlamaCppDeck/actions/workflows/windows.yml)记录 `v2.0.0` 的测试和打包结果。 |
| 本地 ZIP | Lite 和 Full 均以 Node.js `24.18.0` 构建，启动器编译与解压冒烟通过。两版启动器均未签名。 |
| 全新安装 | 解压到新目录并启动包内服务。首次加载与恢复出厂推荐均为 8 条，其中对话 3 条、向量 2 条、重排 2 条、视觉投影 1 条。覆盖升级不适用。 |
| Full 运行时 | 全新解压后运行 EXE，跳过系统 Node 并禁止下载运行时。验收确认包内 Node 启动了本地控制台，配置库可创建，服务可退出。 |
| Lite 运行时引导 | 未执行无 Node.js 24 环境下双击 EXE 并自动下载运行时的实机验收。 |

公开 ZIP 的 SHA-256

```text
990218820e0637bec3fdddeaafa73b6cc0091b888a89dbda844da9754056515c  winLlamaCppDeck-v2.0.0-Lite-win-x64.zip
aae174416e874cefcec1d0dcd263bf0a850094001dfb7d1a14ed990d015831ed  winLlamaCppDeck-v2.0.0-Full-win-x64.zip
```
