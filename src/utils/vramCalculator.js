/**
 * LLM 满上下文 (Full Context) 运行期显存与系统内存精确预算分析器 (llama.cpp 修正版)
 * 
 * 修正说明：
 * 1. Flash Attention 缩减的是 Attention 中间矩阵（Compute Buffer），不缩减 KV Cache。
 * 2. 只要 nGpuLayers > 0，KV Cache 整体位于 VRAM 中（llama.cpp 实际行为）。
 * 3. 支持传入实际模型参数，避免靠文件大小猜测。
 * 
 * @param {Object} options
 * @param {number} options.modelSizeBytes 模型文件大小 (字节数)
 * @param {number} options.nGpuLayers GPU 卸载层数 (0~99, 99 全量卸载)
 * @param {number} options.ctxSize 上下文窗口 Token 数
 * @param {number} options.batchSize Prompt 批处理大小
 * @param {number} options.parallel 并发推理序列数 (llama.cpp 中的 -np)
 * @param {string} options.cacheTypeK KV 缓存 K 量化格式 ('f16' | 'q8_0' | 'q4_0' | 'q4_1')
 * @param {string} options.cacheTypeV KV 缓存 V 量化格式 ('f16' | 'q8_0' | 'q4_0' | 'q4_1')
 * @param {boolean} options.flashAttn 是否开启 Flash Attention
 * @param {boolean} options.mcpProxy 是否开启额外代理开销
 * @param {string} options.mmproj 挂载的视觉投影文件名 (--mmproj)
 * @param {number} options.mmprojSizeBytes 视觉投影文件大小 (字节数)
 * 
 * // === 新增显式模型参数 (强烈建议传入，避免猜测) ===
 * @param {number} options.numLayers 模型总层数 (如 Llama 8B 为 32, Qwen 14B 为 48)
 * @param {number} options.numKvHeads KV 头数 (GQA 分组数，如 Llama 8B 为 8, Qwen 72B 为 8)
 * @param {number} options.headDim 单头维度 (通常为 128, 部分模型如 DeepSeek 为 192)
 * @returns {Object} 显存与内存详细分析结果
 */
export function estimateFullContextVram({
  modelSizeBytes = 0,
  modelFilename = '',
  nGpuLayers = 99,
  ctxSize = 8000,
  batchSize = 2048,
  parallel = 1,
  cacheTypeK = 'f16',
  cacheTypeV = 'f16',
  flashAttn = true,
  mcpProxy = false,
  mmproj = '',
  mmprojSizeBytes = 0,
  // 显式模型参数 (若未传则根据模型文件大小或名称自动推导)
  numLayers = null,
  numKvHeads = null,
  headDim = 128
}) {
  // --- 1. 参数安全处理 ---
  const safeCtx = Math.max(512, parseInt(ctxSize, 10) || 8000);
  const safeBatch = Math.max(128, parseInt(batchSize, 10) || 2048);
  const safeParallel = Math.max(1, parseInt(parallel, 10) || 1);
  const gpuLayers = nGpuLayers == null || String(nGpuLayers).trim() === '' ? NaN : Number(nGpuLayers);
  const safeNgl = Number.isFinite(gpuLayers) ? Math.max(0, Math.min(99, gpuLayers)) : 99;
  const isGpuOffload = safeNgl > 0;

  // --- 2. 模型权重大小 (GB) ---
  // 模型文件的物理大小直接决定了加载至显存或内存的基础权重开销
  const defaultModelSizeGB = 4.5;
  const actualModelSizeGB = typeof modelSizeBytes === 'number' && modelSizeBytes > 0 
    ? (modelSizeBytes / (1024 * 1024 * 1024)) 
    : defaultModelSizeGB;

  // --- 3. 模型架构参数 (优先使用显式传入，否则根据实际文件大小智能分级推导) ---
  const [inferredLayers, inferredKvHeads] = [
    [2.5, 24, 4], [6.5, 32, 8], [13, 48, 8], [25, 64, 8], [Infinity, 80, 8]
  ].find(([maxSize], index) => index === 0 ? actualModelSizeGB < maxSize : actualModelSizeGB <= maxSize).slice(1);
  const estimatedLayers = numLayers ?? inferredLayers;
  const estimatedKvHeads = numKvHeads ?? inferredKvHeads;

  // --- 4. GPU 卸载比例与权重拆分 ---
  const totalLayers = estimatedLayers;
  const offloadRatio = safeNgl >= 99 ? 1.0 : Math.min(1.0, safeNgl / totalLayers);
  const modelVramGB = actualModelSizeGB * offloadRatio;
  const modelRamGB = actualModelSizeGB * (1.0 - offloadRatio);

  // --- 5. KV Cache 大小计算 (修正点1: 不受 Flash Attention 影响) ---
  const getBytesPerElement = (type) => {
    switch (type) {
      case 'q4_0':
      case 'q4_1': 
        return 0.5625; // 4.5 bits (含 block scale)
      case 'q8_0': 
        return 1.0625; // 8.5 bits (含 block scale)
      case 'f16':
      default: 
        return 2.0;    // 16 bits = 2 bytes
    }
  };
  const avgKvBytes = (getBytesPerElement(cacheTypeK) + getBytesPerElement(cacheTypeV)) / 2.0;
  
  // 单 Token 全层 KV 字节数
  const singleTokenKvBytes = 2 * estimatedLayers * estimatedKvHeads * headDim * avgKvBytes;
  // 总 KV Cache 大小 (GB)
  const kvCacheGB = (singleTokenKvBytes * safeCtx * safeParallel) / (1024 * 1024 * 1024);

  // --- 6. 计算缓冲区 (Compute Buffer) 估算 (修正点2: Flash Attention 作用在这里) ---
  // 基础计算缓冲区：与 Batch Size 正相关，llama.cpp 中用于临时矩阵乘法
  let computeBufferGB = (safeBatch / 2048) * 0.45;
  if (computeBufferGB < 0.15) computeBufferGB = 0.15;
  
  // Flash Attention 大幅减少 Attention Score 矩阵 (O(n^2))，约节省 45%
  if (flashAttn) {
    computeBufferGB = computeBufferGB * 0.55; 
  }
  // 长上下文时计算缓冲区膨胀系数 (llama.cpp 中 softmax 等额外开销)
  if (safeCtx > 32768) {
    computeBufferGB = computeBufferGB * 1.2;
  }

  // --- 7. CUDA 运行时与驱动底噪 ---
  let cudaOverheadGB = 0.40;
  if (safeCtx > 32768) cudaOverheadGB += 0.25;
  if (mcpProxy) cudaOverheadGB += 0.15;
  if (safeParallel > 1) cudaOverheadGB += 0.10; // 多序列额外上下文管理

  // --- 7.5 视觉投影模型 (--mmproj) 权重与编码缓冲开销 ---
  // llama.cpp 默认在 GPU 模式下将整个 mmproj 视觉编码器权重与图像 patch 推理缓冲区卸载到显存
  const hasMmproj = (typeof mmprojSizeBytes === 'number' && mmprojSizeBytes > 0) || Boolean(typeof mmproj === 'string' && mmproj.trim());
  const mmprojWeightGB = hasMmproj
    ? (typeof mmprojSizeBytes === 'number' && mmprojSizeBytes > 0 ? mmprojSizeBytes / (1024 * 1024 * 1024) : 0.85)
    : 0;
  const mmprojComputeGB = hasMmproj
    ? Math.max(0.25, Math.min(0.6, mmprojWeightGB * 0.35))
    : 0;
  const mmprojTotalGB = mmprojWeightGB + mmprojComputeGB;

  // --- 8. 总显存与总内存分配 (修正点3: KV Cache 整体归属) ---
  let totalVramGB = 0;
  let totalRamGB = 0;

  if (!isGpuOffload) {
    // 纯 CPU 模式 (nGpuLayers = 0)
    totalVramGB = 0.1; // 仅显示驱动
    totalRamGB = actualModelSizeGB + kvCacheGB + computeBufferGB + mmprojTotalGB + 1.5;
  } else {
    // GPU 混合或全量模式 (只要 nGpuLayers > 0, KV Cache、Compute Buffer 与 mmproj 均在 GPU)
    totalVramGB = modelVramGB + kvCacheGB + computeBufferGB + cudaOverheadGB + mmprojTotalGB;
    // RAM 仅存未卸载的模型权重 + 通信/进程基础内存
    totalRamGB = modelRamGB + 0.6;
  }

  // --- 9. 返回结果 ---
  return {
    totalVram: totalVramGB.toFixed(1),
    totalVramNumber: Number(totalVramGB.toFixed(1)),
    totalRam: totalRamGB.toFixed(1),
    totalRamNumber: Number(totalRamGB.toFixed(1)),
    modelWeightVram: modelVramGB.toFixed(1),
    kvCacheVram: kvCacheGB.toFixed(1),
    computeBufferVram: computeBufferGB.toFixed(1),
    overheadVram: cudaOverheadGB.toFixed(1),
    mmprojVram: (isGpuOffload ? mmprojTotalGB : 0).toFixed(1),
    mmprojWeightVram: (isGpuOffload ? mmprojWeightGB : 0).toFixed(1),
    mmprojComputeVram: (isGpuOffload ? mmprojComputeGB : 0).toFixed(1),
    hasMmproj,
    systemRam: totalRamGB.toFixed(1),
    isPartialOffload: isGpuOffload && offloadRatio < 1.0,
    isPureCpu: !isGpuOffload,
    offloadPercentage: Math.round(offloadRatio * 100),
    estimatedLayers,
    estimatedKvHeads,
    headDim
  };
}
