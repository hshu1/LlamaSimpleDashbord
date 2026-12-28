export const DEFAULT_PRESETS = [
  {
    id: 'daily_8k',
    name: '日常8196 (8K 基础版)',
    desc: '全层 GPU 加速，8K 上下文，启动迅速，适合日常极速对话与常规问答。',
    tags: ['日常对话', '8K', '纯GPU', '默认精度'],
    rawCommand: './llama-b9994-bin-win-cuda-13.3-x64/llama-server.exe -m ../models/Qwen3.5-9B-DeepSeek-V4-Flash-Q4_K_M.gguf --n-gpu-layers 99 --ctx-size 8000 --port 8080',
    priority: 30.0,
    isCustom: false,
    modelFilename: null,
    params: {
      nGpuLayers: 99,
      ctxSize: 8000,
      batchSize: 2048,
      threads: 8,
      parallel: 1,
      flashAttn: false,
      cacheTypeK: 'f16',
      cacheTypeV: 'f16',
      mcpProxy: false,
      extraArgs: ''
    }
  },
  {
    id: 'scheme_a_32k',
    name: '方案A: 高频长对话 / 代码重构 (32K)',
    desc: '适合高频长对话、大型代码重构与中长篇文档总结，开启 Flash Attention 与 Q4 KV 缓存，平衡显存与速度。',
    tags: ['代码重构', '32K', 'FlashAttn', 'Q4缓存', '中长文档', '纯GPU'],
    rawCommand: './llama-b9994-bin-win-cuda-13.3-x64/llama-server.exe -m ../models/Qwen3.5-9B-DeepSeek-V4-Flash-Q4_K_M.gguf --n-gpu-layers 99 --ctx-size 32768 -np 1 -fa on --cache-type-k q4_0 --cache-type-v q4_0 --port 8080',
    priority: 30.0,
    isCustom: false,
    modelFilename: null,
    params: {
      nGpuLayers: 99,
      ctxSize: 32768,
      batchSize: 2048,
      threads: 8,
      parallel: 1,
      flashAttn: true,
      cacheTypeK: 'q4_0',
      cacheTypeV: 'q4_0',
      mcpProxy: false,
      extraArgs: ''
    }
  },
  {
    id: 'scheme_b_hybrid_64k',
    name: '方案B: CPU+GPU 混合卸载 (极限 64K~128K)',
    desc: '显存有限但需极限超长上下文，卸载 28 层至 GPU，剩余由 CPU 内存分担，彻底防爆显存。',
    tags: ['混合卸载', '64K', '超长文本', '低显存占用', 'CPU辅助'],
    rawCommand: './llama-b9994-bin-win-cuda-13.3-x64/llama-server.exe -m ../models/Qwen3.5-9B-DeepSeek-V4-Flash-Q4_K_M.gguf --n-gpu-layers 28 --ctx-size 65536 -np 1 -fa on --cache-type-k q4_0 --cache-type-v q4_0 -t 8 --port 8080',
    priority: 30.0,
    isCustom: false,
    modelFilename: null,
    params: {
      nGpuLayers: 28,
      ctxSize: 65536,
      batchSize: 2048,
      threads: 8,
      parallel: 1,
      flashAttn: true,
      cacheTypeK: 'q4_0',
      cacheTypeV: 'q4_0',
      mcpProxy: false,
      extraArgs: ''
    }
  },
  {
    id: 'scheme_c_gpu_64k',
    name: '方案C: 纯 GPU 满血加速 (64K 顶配)',
    desc: '大显存显卡专享，全层 GPU 加速 + 64K 超长上下文 + Q4 KV 缓存，极速超长文本推理。',
    tags: ['纯GPU', '64K', '超长文本', '高性能', 'FlashAttn', 'Q4缓存'],
    rawCommand: './llama-b9994-bin-win-cuda-13.3-x64/llama-server.exe -m ../models/Qwen3.5-9B-DeepSeek-V4-Flash-Q4_K_M.gguf --n-gpu-layers 99 --ctx-size 65536 -np 1 -fa on --cache-type-k q4_0 --cache-type-v q4_0 --port 8080',
    priority: 30.0,
    isCustom: false,
    modelFilename: null,
    params: {
      nGpuLayers: 99,
      ctxSize: 65536,
      batchSize: 2048,
      threads: 8,
      parallel: 1,
      flashAttn: true,
      cacheTypeK: 'q4_0',
      cacheTypeV: 'q4_0',
      mcpProxy: false,
      extraArgs: ''
    }
  },
  {
    id: 'scheme_d_high_precision_32k',
    name: '方案D: 极高精度方案 (32K Q8 Cache)',
    desc: '32K 上下文并启用 Q8_0 高精度量化缓存与 Flash Attention，追求更高注意力精度。',
    tags: ['高精度', '32K', 'Q8缓存', '代码重构', 'FlashAttn', '纯GPU'],
    rawCommand: './llama-b9994-bin-win-cuda-13.3-x64/llama-server.exe -m ../models/Qwen3.5-9B-DeepSeek-V4-Flash-Q4_K_M.gguf --n-gpu-layers 99 --ctx-size 32768 -np 1 -fa on --cache-type-k q8_0 --cache-type-v q8_0 --port 8080',
    priority: 30.0,
    isCustom: false,
    modelFilename: null,
    params: {
      nGpuLayers: 99,
      ctxSize: 32768,
      batchSize: 2048,
      threads: 8,
      parallel: 1,
      flashAttn: true,
      cacheTypeK: 'q8_0',
      cacheTypeV: 'q8_0',
      mcpProxy: false,
      extraArgs: ''
    }
  },
  {
    id: 'scheme_d_plus_mcp_32k',
    name: '方案D+: 极高精度 + MCP 智能体 (32K)',
    desc: '极高精度方案（32k 上下文追求更高注意力精度 + WebUI MCP 代理支持），完美适配智能体工具链。',
    tags: ['高精度', '32K', 'MCP智能体', 'WebUI扩展', 'Q8缓存', 'FlashAttn', '纯GPU'],
    rawCommand: './llama-b9994-bin-win-cuda-13.3-x64/llama-server.exe -m ../models/Qwen3.5-9B-DeepSeek-V4-Flash-Q4_K_M.gguf --n-gpu-layers 99 --ctx-size 32768 -np 1 -fa on --cache-type-k q8_0 --cache-type-v q8_0 --webui-mcp-proxy --port 8080',
    priority: 30.0,
    isCustom: false,
    modelFilename: null,
    params: {
      nGpuLayers: 99,
      ctxSize: 32768,
      batchSize: 2048,
      threads: 8,
      parallel: 1,
      flashAttn: true,
      cacheTypeK: 'q8_0',
      cacheTypeV: 'q8_0',
      mcpProxy: true,
      extraArgs: ''
    }
  }
];
