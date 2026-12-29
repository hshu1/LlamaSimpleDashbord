# Windows x64 发布验收

版本 ______　提交 ______　日期 ______　验收人 ______

记录通过、失败、未执行或不适用，附 Actions 链接或脱敏结果。未执行的项目保留为空。

- [ ] [Windows CI](https://github.com/hshu1/LlamaSimpleDashbord/actions/workflows/windows.yml) 对应本次提交，测试、前端构建、启动器编译均通过
- [ ] 旧库副本升级、迁移失败回滚、[离线恢复](../../README.md#数据库升级与离线恢复)通过，别名、参数和收藏保留
- [ ] [实机验证](../../TESTING.md#实机验证)通过，记录引擎版本、进程退出和端口释放
- [ ] GPU 或路由改动已复测长上下文、切换及显存回落
- [ ] 干净目录执行 `npm run release -- --version <版本号>`，输出 `Lite smoke test passed`
- [ ] ZIP 内无个人数据库、队列、日志、令牌、模型或本地运行时
- [ ] 新目录双击 EXE，验证首次启动、重启与退出，旧配置用副本验证
- [ ] 用 `Get-FileHash <发布包路径> -Algorithm SHA256` 核对最终 ZIP，发布校验值
- [ ] 标注签名状态。签名包解压后[复核发布者和时间戳](../../SECURITY.md#windows-签名与验签)，记录验签结果
- [ ] [变更记录](../../CHANGELOG.md)列出升级注意事项与未验证范围
