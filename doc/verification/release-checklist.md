# Windows x64 发布流程

版本 ______　提交 ______　日期 ______　验收人 ______

每次发版从 GitHub 默认分支 `main` 选择一个明确的提交。把验收结果标为通过、失败、未执行或不适用，并附 Actions 链接或脱敏结果。适用的必检项失败时暂停发布，修复后重新验收。

## 1. 选定候选提交

- [ ] `package.json` 和 `package-lock.json` 的版本一致，[变更记录](../../CHANGELOG.md)写明安装或升级要求、安全修复及未验证范围。
- [ ] [Windows CI](https://github.com/hshu1/winLlamaCppDeck/actions/workflows/windows.yml) 的成功记录对应候选提交，覆盖检查、测试、前端构建和启动器编译。
- [ ] 在 Windows x64、Node.js 24 下运行 `npm ci`、`npm audit` 和 `npm audit --omit=dev`，处理告警并记录审计结果。继续发布前记录任何剩余告警的影响及发布决定。

## 2. 验收便携包

- [ ] 执行 `npm run release`，确认包名版本与候选版本一致，并看到 `Lite smoke test passed`。
- [ ] 在新目录解压，检查 ZIP 未夹带数据库、下载队列、日志、令牌、模型或本地运行时。
- [ ] 按[实机验证](../../TESTING.md#实机验证)复测有改动的功能，记录引擎版本、服务退出和端口释放。GPU 或路由改动需复测长上下文、模型切换及显存回落。
- [ ] 启动器或运行时引导有改动时，在新目录双击 EXE 验证首次启动、重启与退出。Node 自动下载有改动时，使用未安装 Node.js 24 的测试环境验证。发布说明记录未覆盖的路径。
- [ ] 声明支持覆盖升级时，用旧库副本验证迁移、失败回滚和[离线恢复](../../README.md#数据库升级与离线恢复)。仅支持全新安装的版本验证独立目录和新库，并在发布说明标明。
- [ ] 标明签名状态。签名包解压后[复核发布者和时间戳](../../SECURITY.md#windows-签名与验签)。

## 3. 打 tag 并发布

- [ ] 为候选提交创建 `vX.Y.Z` tag 并推送。确认 tag 对应的 Windows CI 和便携包任务均成功。
- [ ] 新建 GitHub Release 草稿，上传实际验收的 ZIP 及同批 `SHA256SUMS.txt`。可使用 tag 工作流产物，也可使用已验收的同一提交本地包。校验值以实际上传的文件为准。
- [ ] 确认 tag 指向候选提交、附件齐全、校验值一致，发布说明包含安装要求、签名状态和验证范围，再发布。
- [ ] 从公开 Release 页面重新下载附件，核对 ZIP 的 SHA-256，确认版本和下载链接可用。

## v2.0.0 验收记录

发布日为 2026-12-29，tag 对应提交为 `ce11348`。[公开 Release](https://github.com/hshu1/winLlamaCppDeck/releases/tag/v2.0.0)

| 项目 | 结果 |
| --- | --- |
| Windows x64 CI | [main](https://github.com/hshu1/winLlamaCppDeck/actions/runs/52438299095) 通过。[tag](https://github.com/hshu1/winLlamaCppDeck/actions/runs/52438447987) 的 `test` 和 `portable` 任务均通过。 |
| 本地 ZIP | Node.js `24.18.0` 下启动器编译与解压冒烟通过，启动器未签名。 |
| 全新安装 | 解压到新目录并启动包内服务。首次加载与恢复出厂推荐均为 8 条，其中对话 3 条、向量 2 条、重排 2 条、视觉投影 1 条。覆盖升级不适用。 |
| 运行时引导 | 未执行无 Node.js 24 环境下双击 EXE 并自动下载运行时的实机验收。 |
| 公开附件 | 重新下载 ZIP 和 `SHA256SUMS.txt`，实算哈希与校验文件一致。 |

公开 ZIP 的 SHA-256

```text
f749ad17037868c9f873820c9e87bf6d6a7348c5e5ce794775e79de62b629016  winLlamaCppDeck-v2.0.0-Lite-win-x64.zip
```
