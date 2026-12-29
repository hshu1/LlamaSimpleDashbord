# 安全与隐私

- 控制台默认监听 `127.0.0.1:5175`。推理服务有独立监听设置，请勿直接暴露管理接口。
- SQLite、备份及原始日志可能包含私密信息。反馈前删除令牌、请求头、个人路径和对话内容。
- 便携版缺少 Node.js 时，下载的 ZIP 按 nodejs.org 官方 SHA-256 清单校验。仅使用可信来源的引擎。

## Windows 签名与验签

安装 Windows SDK 的 x64 [SignTool](https://learn.microsoft.com/en-us/windows-hardware/drivers/devtest/signtool)。在项目根目录用 PowerShell 操作。

**验签**无需私钥。解压后替换实际路径，核对输出的发布者与时间戳。未签名、证书不受信任或缺少时间戳均返回非零退出码。

```powershell
npm run verify:signature -- "D:\Apps\LlamaSimpleDashboard.exe"
```

**签署**需要 Windows 个人证书库内的代码签名证书及私钥访问权限。以证书提供方的 HTTPS RFC 3161 地址替换示例值。

```powershell
Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert | Select-Object Subject,Thumbprint,NotAfter,HasPrivateKey
$env:LLAMA_SIGN_THUMBPRINT = '<40 位证书指纹>'
$env:LLAMA_TIMESTAMP_URL = 'https://tsa.example.invalid'
# 使用计算机证书库时另设 $env:LLAMA_SIGN_STORE = 'LocalMachine'
npm run release:signed
```

仅签署启动器。文件与时间戳摘要均为 SHA-256。打包后重新解压验签，再执行冒烟测试；全部通过才输出 `*-Lite-Signed-win-x64.zip`。普通包继续使用 `*-Lite-win-x64.zip`。请另行核对整个 ZIP 的 SHA-256，不要提交私钥或证书密码。

## 报告敏感问题

若仓库 Security 页提供 **Report a vulnerability**，请私下提交版本、影响和最小复现步骤。若入口未开放，请先通过普通 Issue 请求私密联系渠道，不公开敏感细节。已泄露的令牌请立即撤销。
