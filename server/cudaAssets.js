/**
 * @param {string} a
 * @param {string} b
 */
export function compareVersions(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * @template {{name: string}} Asset
 * @param {{assets?: Asset[]}} release
 * @returns {{mainAssets: Map<string, Asset>, cudartAssets: Map<string, Asset>}}
 */
export function extractWinCudaAssets(release) {
  const assets = Array.isArray(release?.assets) ? release.assets : [];
  const mainAssets = new Map();
  const cudartAssets = new Map();

  for (const asset of assets) {
    const mainMatch = asset.name.match(/^llama-.+-bin-win-cuda-(\d+\.\d+)-x64\.zip$/i);
    if (mainMatch) {
      mainAssets.set(mainMatch[1], asset);
      continue;
    }
    const rtMatch = asset.name.match(/^cudart-llama-bin-win-cuda-(\d+\.\d+)-x64\.zip$/i);
    if (rtMatch) {
      cudartAssets.set(rtMatch[1], asset);
    }
  }

  return { mainAssets, cudartAssets };
}

/**
 * @param {ReadonlyMap<string, unknown>} mainAssets
 * @param {string} requestedCuda
 * @param {string | null | undefined} driverCuda
 */
export function selectCudaVersion(mainAssets, requestedCuda, driverCuda) {
  const available = [...mainAssets.keys()].sort((a, b) => compareVersions(b, a)); // 降序

  if (requestedCuda === 'cpu') return { selected: null, available, reason: '手动选择纯 CPU 版' };
  if (requestedCuda !== 'auto') {
    const normalized = requestedCuda.replace(/^cuda[-_]?/i, '');
    if (!mainAssets.has(normalized)) {
      throw new Error(`当前 Release 未提供 CUDA ${normalized}，可用版本: ${available.join(', ')}`);
    }
    return { selected: normalized, available, reason: '用户手动指定' };
  }

  if (driverCuda) {
    const compatible = available.find(v => compareVersions(v, driverCuda) <= 0);
    if (compatible) {
      return {
        selected: compatible,
        available,
        reason: `驱动报告 CUDA ${driverCuda}，选择不高于该版本的最高可用包 ${compatible}`
      };
    }
    return { selected: null, available, reason: '没有不高于驱动报告版本的 CUDA 包，自动选择纯 CPU 版' };
  }
  return { selected: null, available, reason: '未检测到可用的 NVIDIA CUDA 驱动，自动选择纯 CPU 版' };
}
