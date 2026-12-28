import React from 'react';
import { Image as ImageIcon } from 'lucide-react';

export default function AdvancedOptions({
  params, setParams, isParamLocked, modelCapabilities, localMmprojModels
}) {
  return (
    <div style={{
      display: 'flex',
      flexDirection: 'column',
      gap: '9px',
      paddingTop: '4px'
    }}>
      {/* CPU 线程数 & 并发插槽 (并排双列) */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
        <div>
          <label className="input-label" style={{ marginBottom: '3px', fontSize: '11px' }}>CPU 线程 (-t):</label>
          <input
            type="number"
            min="1"
            max="64"
            value={params.threads}
            onChange={(e) => setParams({ ...params, threads: parseInt(e.target.value, 10) || 8 })}
            disabled={isParamLocked}
            className="input-text"
            style={{ fontSize: '11.5px', padding: '4px 6px' }}
          />
        </div>

        <div>
          <label className="input-label" style={{ marginBottom: '3px', fontSize: '11px' }}>并发插槽 (-np):</label>
          <input
            type="number"
            min="1"
            max="8"
            value={params.parallel}
            onChange={(e) => setParams({ ...params, parallel: parseInt(e.target.value, 10) || 1 })}
            disabled={isParamLocked}
            className="input-text"
            style={{ fontSize: '11.5px', padding: '4px 6px' }}
          />
        </div>
      </div>

      {/* Prompt 批处理大小 (-b / --batch-size) */}
      <div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '3px' }}>
          <label className="input-label" style={{ margin: 0, fontSize: '11px' }}>Prompt 批处理 (-b):</label>
          <span style={{ fontSize: '9.5px', color: 'var(--text-dim)' }}>长输入吞吐与工作显存</span>
        </div>
        <select
          value={params.batchSize ?? 2048}
          onChange={(e) => setParams({ ...params, batchSize: parseInt(e.target.value, 10) })}
          disabled={isParamLocked}
          className="input-select"
          style={{ fontSize: '11px', padding: '4px 6px' }}
        >
          <option value={512}>512 (省显存 / 轻量)</option>
          <option value={1024}>1,024 (均衡模式)</option>
          <option value={2048}>2,048 (标准推荐)</option>
          <option value={4096}>4,096 (极速 / 长文本加速)</option>
          <option value={8192}>8,192 (极限吞吐 / 大显存)</option>
        </select>
      </div>

      {/* KV Cache K & V 量化 (并排双列，不支持或未开启 FlashAttn 时置灰) */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
        <div
          style={{ opacity: modelCapabilities.cacheTypeK.supported ? 1 : 0.48 }}
          title={modelCapabilities.cacheTypeK.reason || '设置 KV Cache K 量化格式以节省显存'}
        >
          <label className="input-label" style={{ marginBottom: '3px', fontSize: '11px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '4px' }}>
            <span>KV Cache K:</span>
            {!modelCapabilities.cacheTypeK.supported && (
              <span style={{ fontSize: '9.5px', color: 'var(--text-dim)', fontWeight: 500 }}>不适用</span>
            )}
          </label>
          <select
            value={modelCapabilities.cacheTypeK.supported ? params.cacheTypeK : 'f16'}
            onChange={(e) => setParams({ ...params, cacheTypeK: e.target.value })}
            disabled={isParamLocked || !modelCapabilities.cacheTypeK.supported}
            className="input-select"
            style={{
              fontSize: '11px',
              padding: '4px 5px',
              cursor: (isParamLocked || !modelCapabilities.cacheTypeK.supported) ? 'not-allowed' : 'pointer'
            }}
          >
            <option value="f16">f16 (标准)</option>
            <option value="q8_0">q8_0 (8-bit)</option>
            <option value="q4_0">q4_0 (4-bit省)</option>
            <option value="q4_1">q4_1 (4-bit平)</option>
          </select>
        </div>

        <div
          style={{ opacity: modelCapabilities.cacheTypeV.supported ? 1 : 0.48 }}
          title={modelCapabilities.cacheTypeV.reason || '设置 KV Cache V 量化格式以节省显存'}
        >
          <label className="input-label" style={{ marginBottom: '3px', fontSize: '11px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '4px' }}>
            <span>KV Cache V:</span>
            {!modelCapabilities.cacheTypeV.supported && (
              <span style={{ fontSize: '9.5px', color: 'var(--text-dim)', fontWeight: 500 }}>
                {modelCapabilities.cacheTypeV.requiresFlashAttn ? '需先开 -fa' : '不适用'}
              </span>
            )}
          </label>
          <select
            value={modelCapabilities.cacheTypeV.supported ? params.cacheTypeV : 'f16'}
            onChange={(e) => setParams({ ...params, cacheTypeV: e.target.value })}
            disabled={isParamLocked || !modelCapabilities.cacheTypeV.supported}
            className="input-select"
            style={{
              fontSize: '11px',
              padding: '4px 5px',
              cursor: (isParamLocked || !modelCapabilities.cacheTypeV.supported) ? 'not-allowed' : 'pointer'
            }}
          >
            <option value="f16">f16 (标准)</option>
            <option value="q8_0">q8_0 (8-bit)</option>
            <option value="q4_0">q4_0 (4-bit省)</option>
            <option value="q4_1">q4_1 (4-bit平)</option>
          </select>
        </div>
      </div>

      {/* MCP 代理 & RAG 向量嵌入 & Rerank 精排 (按模型类型能力自动置灰或锁定) */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            cursor: (isParamLocked || !modelCapabilities.mcpProxy.supported) ? 'not-allowed' : 'pointer',
            fontSize: '11.5px',
            color: modelCapabilities.mcpProxy.supported ? 'var(--text-main)' : 'var(--text-dim)',
            opacity: modelCapabilities.mcpProxy.supported ? 1 : 0.48
          }}
          title={modelCapabilities.mcpProxy.reason || '开启 WebUI MCP CORS 代理以支持对话智能体工具调用'}
        >
          <input
            type="checkbox"
            checked={modelCapabilities.mcpProxy.supported ? Boolean(params.mcpProxy) : false}
            onChange={(e) => setParams({ ...params, mcpProxy: e.target.checked })}
            disabled={isParamLocked || !modelCapabilities.mcpProxy.supported}
            style={{ width: '14px', height: '14px', accentColor: 'var(--primary)' }}
          />
          <span>WebUI MCP 代理支持 (--webui-mcp-proxy)</span>
          {!modelCapabilities.mcpProxy.supported && (
            <span style={{ fontSize: '9.5px', color: 'var(--text-dim)' }}>(不支持)</span>
          )}
        </label>

        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            cursor: (isParamLocked || !modelCapabilities.embeddings.supported || modelCapabilities.embeddings.forced) ? 'not-allowed' : 'pointer',
            fontSize: '11.5px',
            color: modelCapabilities.embeddings.supported ? 'var(--text-main)' : 'var(--text-dim)',
            opacity: modelCapabilities.embeddings.forced ? 0.78 : modelCapabilities.embeddings.supported ? 1 : 0.48
          }}
          title={modelCapabilities.embeddings.reason}
        >
          <input
            type="checkbox"
            checked={modelCapabilities.embeddings.forced ? true : (modelCapabilities.embeddings.supported && Boolean(params.embeddings))}
            onChange={(e) => setParams({
              ...params,
              embeddings: e.target.checked,
              reranking: e.target.checked ? false : params.reranking
            })}
            disabled={isParamLocked || !modelCapabilities.embeddings.supported || modelCapabilities.embeddings.forced}
            style={{ width: '14px', height: '14px', accentColor: 'var(--primary)' }}
          />
          <span>启用 RAG 向量嵌入接口 (--embeddings)</span>
          {modelCapabilities.embeddings.forced ? (
            <span style={{ fontSize: '9.5px', color: 'var(--c-purple, var(--primary))', fontWeight: 600 }}>(已自动锁定)</span>
          ) : !modelCapabilities.embeddings.supported && (
            <span style={{ fontSize: '9.5px', color: 'var(--text-dim)' }}>(仅向量模型支持)</span>
          )}
        </label>

        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            cursor: (isParamLocked || !modelCapabilities.reranking.supported || modelCapabilities.reranking.forced) ? 'not-allowed' : 'pointer',
            fontSize: '11.5px',
            color: modelCapabilities.reranking.supported ? 'var(--text-main)' : 'var(--text-dim)',
            opacity: modelCapabilities.reranking.forced ? 0.78 : modelCapabilities.reranking.supported ? 1 : 0.48
          }}
          title={modelCapabilities.reranking.reason}
        >
          <input
            type="checkbox"
            checked={modelCapabilities.reranking.forced ? true : (modelCapabilities.reranking.supported && Boolean(params.reranking))}
            onChange={(e) => setParams({
              ...params,
              reranking: e.target.checked,
              embeddings: e.target.checked ? false : params.embeddings
            })}
            disabled={isParamLocked || !modelCapabilities.reranking.supported || modelCapabilities.reranking.forced}
            style={{ width: '14px', height: '14px', accentColor: 'var(--c-amber)' }}
          />
          <span>启用 Rerank 精排重排接口 (--reranking)</span>
          {modelCapabilities.reranking.forced ? (
            <span style={{ fontSize: '9.5px', color: 'var(--c-amber)', fontWeight: 600 }}>(已自动锁定)</span>
          ) : !modelCapabilities.reranking.supported && (
            <span style={{ fontSize: '9.5px', color: 'var(--text-dim)' }}>(仅重排模型支持)</span>
          )}
        </label>
      </div>

      {/* 视觉投影模型 (--mmproj) 挂载选择 */}
      <div
        style={{ opacity: modelCapabilities.mmproj?.supported ? 1 : 0.48 }}
        title={modelCapabilities.mmproj?.reason || '为多模态主力模型挂载本地 mmproj 视觉投影文件，开启图像理解能力'}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '3px' }}>
          <label className="input-label" style={{ margin: 0, fontSize: '11px', display: 'flex', alignItems: 'center', gap: '4px' }}>
            <ImageIcon size={11} style={{ color: 'var(--c-llama-sky)' }} />
            <span>视觉投影模型 (--mmproj):</span>
          </label>
          <span style={{ fontSize: '9.5px', color: 'var(--text-dim)' }}>
            {!modelCapabilities.mmproj?.supported
              ? '不适用'
              : localMmprojModels.length > 0
              ? `本地 ${localMmprojModels.length} 个可用`
              : '可在收藏库下载'}
          </span>
        </div>
        <select
          value={modelCapabilities.mmproj?.supported ? (params.mmproj || '') : ''}
          onChange={(e) => setParams({ ...params, mmproj: e.target.value })}
          disabled={isParamLocked || !modelCapabilities.mmproj?.supported}
          className="input-select"
          style={{
            fontSize: '11px',
            padding: '4px 6px',
            cursor: (isParamLocked || !modelCapabilities.mmproj?.supported) ? 'not-allowed' : 'pointer'
          }}
        >
          <option value="">不使用（纯文本模式）</option>
          {localMmprojModels.map((mm) => (
            <option key={mm.filename} value={mm.filename}>
              {mm.filename} ({mm.sizeFormatted})
            </option>
          ))}
          {params.mmproj && !localMmprojModels.some(mm => mm.filename === params.mmproj) && (
            <option value={params.mmproj}>
              {params.mmproj} (本地未找到)
            </option>
          )}
        </select>
      </div>

      {/* 附加参数 */}
      <div>
        <label className="input-label" style={{ marginBottom: '3px', fontSize: '11px' }}>附加参数 (Extra Flags):</label>
        <input
          type="text"
          value={params.extraArgs}
          onChange={(e) => setParams({ ...params, extraArgs: e.target.value })}
          disabled={isParamLocked}
          placeholder="例如: --api-key sk-123456 或 -ts 16,16"
          className="input-text"
          style={{ fontFamily: 'var(--font-mono)', fontSize: '11px', padding: '4px 6px' }}
        />
      </div>
    </div>
  );
}
