# 测试与验证

[实测数据](doc/verification/README.md) · [兼容性矩阵](doc/verification/README.md#引擎兼容性) · [GPU 记录](doc/verification/gpu.md) · [发布清单](doc/verification/release-checklist.md)

## 常规验证

Windows x64，Node.js 24，在仓库根目录打开 PowerShell。使用新会话，避免继承实机测试变量。

```powershell
npm ci
npm run check
npm run test:coverage
```

| 检查 | 通过条件 | 证据 |
|---|---|---|
| `npm run lint` | ESLint 零错误、零警告 | [规则](eslint.config.js) |
| `npm run typecheck` | 6 个 JS 模块严格检查，无编译输出 | [范围](tsconfig.json) |
| 常规测试 | 失败数为 0，无需 GPU 和模型 | [Windows CI](.github/workflows/windows.yml) |
| 前端构建 | 退出码 0，生成 `dist/` | [构建脚本](packaging/frontend.mjs) |
| 覆盖率 | 输出行、分支、函数统计，不设门槛 | [统计范围](doc/verification/README.md#覆盖率) |

推送或 PR 运行 Windows 检查，报告 `windows-test-results` 含文本和 JUnit XML。手动触发或推送 `v*` 标签时额外生成 `verified-portable`（ZIP 与 SHA-256）。两类产物保留 14 天。

`npm run check` 依次执行 lint、类型检查、常规测试和生产构建。

## 签名流程

```powershell
python -P -m unittest discover -s packaging -p "test_*.py"
npm run release:signed -- --dry-run
```

[6 项离线测试](packaging/test_signing.py)使用模拟签名工具，覆盖参数、证书库、时间戳、签名失败、验签警告与旧包保护。预览只显示目标文件名。正式签署后按[验签步骤](SECURITY.md#windows-签名与验签)复核。

## 实机验证

选用可信的本机引擎。示例路径需按实际安装位置替换，每组命令可独立运行。

### 进程与 HTTP

```powershell
$env:LLAMA_TEST_EXE = 'D:\llama.cpp\llama-server.exe'
$env:LLAMA_TEST_MODEL = 'D:\models\bge-m3-Q8_0.gguf'
npm run test:llama

$env:LLAMA_HTTP_TEST_EXE = $env:LLAMA_TEST_EXE
$env:LLAMA_HTTP_TEST_MODEL = $env:LLAMA_TEST_MODEL
node --test server/httpApi.test.js
```

- [进程](scripts/verifyLlama.mjs) 验证异常退出、同端口重启、子进程清理。需允许 PowerShell 查询进程。
- [HTTP](server/httpApi.test.js) 使用临时数据库和模型副本。仅设置引擎变量可跳过模型加载。关闭该会话后再跑常规测试。

### GPU 与压力测试

单张 NVIDIA GPU、CUDA 引擎和 `nvidia-smi`。关闭其他高显存负载。

```powershell
$env:LLAMA_TEST_EXE = 'D:\llama.cpp\llama-server.exe'
$env:LLAMA_TEST_MODEL = 'D:\models\Qwen3.5-9B-distill-r036-Q4_K_M.gguf'
npm run test:gpu

$env:LLAMA_TEST_EMBED = 'D:\models\bge-m3-Q8_0.gguf'
$env:LLAMA_TEST_DUAL = '1'  # 省略此行可跳过双驻留
npm run test:stress
```

| 验证 | 启动前空闲显存 | 通过条件 |
|---|---|---|
| [冷启动](scripts/verifyGpu.mjs) | 大于模型大小 + 1024 MiB | 全层加载、生成文本、退出后连续 3 次采样不超过基线 + 128 MiB |
| [32K 切换](scripts/verifyStress.mjs) | 大于较大模型 + 1536 MiB | 不同前缀长输入、4 次切换、网关 PID 不变 |
| 双驻留 | 另需大于两模型之和 + 1024 MiB | 并发生成与向量请求成功，单独卸载向量后可继续生成 |

压力脚本按 Qwen 分词设计，采样低于 512 MiB 空闲时中止。采样无法保证捕获瞬时峰值。失败时先检查驱动、模型类别、剩余显存及引擎帮助信息。

## 记录结果

附 `git rev-parse --short HEAD`、`node -v`、引擎构建号、测试命令、通过与失败数。实机测试另附显卡、驱动、模型量化及上下文。分享前移除凭据和个人路径。
