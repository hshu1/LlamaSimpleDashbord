import React, { useState, useRef, useEffect, useMemo } from 'react';
import { Send, Bot, User, Trash2, Sparkles, Zap, RefreshCw, AlertCircle, Square } from 'lucide-react';

export default function ChatPlayground({ serverStatus, models = [], selectedModel = '', addToast }) {
  const isRunning = serverStatus?.status === 'RUNNING';
  const isRouterMode = serverStatus?.mode !== 'single';
  const [targetModelId, setTargetModelId] = useState('');

  // 构建可选对话模型列表（已加载优先，过滤或置后纯 Embedding 模型）
  const modelOptions = useMemo(() => {
    if (!isRouterMode) {
      const singleId = (serverStatus?.activeModel || selectedModel || '').replace(/\.gguf$/i, '');
      return singleId ? [{ id: singleId, label: singleId, status: isRunning ? 'loaded' : 'unloaded', isEmbed: false }] : [];
    }

    const routerList = Array.isArray(serverStatus?.routerModels) && serverStatus.routerModels.length > 0
      ? serverStatus.routerModels
      : models.filter(m => !m.isBroken).map(m => ({
          id: m.filename.replace(/\.gguf$/i, ''),
          filename: m.filename,
          status: 'unloaded',
          params: m.launchParams
        }));

    const mapped = routerList.map(rm => {
      const isRerank = Boolean(rm.params?.reranking) || /rerank/i.test(rm.filename || rm.id);
      const isEmbed = !isRerank && (Boolean(rm.params?.embeddings) || /embed|bge/i.test(rm.filename || rm.id));
      return {
        id: rm.id,
        filename: rm.filename,
        status: rm.status || 'unloaded',
        isEmbed,
        isRerank,
        isNonChat: isEmbed || isRerank
      };
    });

    const rank = (item) => {
      if (item.isNonChat) return 10;
      if (item.status === 'loaded') return 0;
      if (item.status === 'loading') return 1;
      return 2;
    };

    return mapped.sort((a, b) => rank(a) - rank(b));
  }, [isRouterMode, serverStatus?.routerModels, serverStatus?.activeModel, models, selectedModel, isRunning]);

  // 自动选择最合适的已加载对话模型
  useEffect(() => {
    if (modelOptions.length === 0) return;
    const currentExists = modelOptions.some(o => o.id === targetModelId);
    const currentObj = modelOptions.find(o => o.id === targetModelId);

    // 若尚未选择，或当前选中的未加载而此时已有其他已加载的非 Embedding 模型，则自动对齐至已加载对话模型
    if (!currentExists || (!currentObj || (currentObj.status !== 'loaded' && modelOptions.some(o => o.status === 'loaded' && !o.isNonChat)))) {
      const preferredLoaded = modelOptions.find(o => o.status === 'loaded' && !o.isNonChat);
      const selectedAlias = (selectedModel || '').replace(/\.gguf$/i, '');
      const matchSelected = modelOptions.find(o => o.id === selectedAlias && !o.isNonChat);
      const firstChat = modelOptions.find(o => !o.isNonChat) || modelOptions[0];
      const next = preferredLoaded?.id || matchSelected?.id || firstChat?.id || '';
      if (next && next !== targetModelId) {
        setTargetModelId(next);
      }
    }
  }, [modelOptions, selectedModel]);
  const [messages, setMessages] = useState([
    {
      role: 'assistant',
      content: '你好！我是当前已加载的本地大模型。Llama 服务就绪后，你可以随时在这里向我提问进行推断测试。'
    }
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [temperature, setTemperature] = useState(0.7);
  const [stats, setStats] = useState(null); // { ttft: '120 ms', totalTime: '2.5 s' }
  const chatContainerRef = useRef(null);
  const abortControllerRef = useRef(null);

  useEffect(() => () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
  }, []);

  // 仅在对话消息内部平滑滚动，绝不调用 scrollIntoView 导致整个网页视口跳动
  useEffect(() => {
    if (chatContainerRef.current) {
      chatContainerRef.current.scrollTop = chatContainerRef.current.scrollHeight;
    }
  }, [messages, loading]);

  const quickPrompts = [
    '介绍一下你自己和你的能力',
    '写一个 Python 异步高并发请求的示例',
    '用通俗易懂的语言解释什么是 KV Cache 压缩？',
    '写一首关于 GPU 算力与人工智能的现代诗'
  ];

  const handleStopGenerating = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
      setLoading(false);
      addToast?.({ type: 'info', title: '已停止生成', message: '已手动停止模型后续输出' });
    }
  };

  const handleSend = async (customPrompt) => {
    const textToSend = customPrompt || input;
    if (!textToSend.trim() || abortControllerRef.current) return;

    if (!isRunning) {
      addToast?.({ type: 'warning', title: '服务未启动', message: '请先在服务控制台启动 Llama 服务后再进行测试对话' });
      return;
    }

    const userMsg = { role: 'user', content: textToSend.trim() };
    const newMessages = [...messages, userMsg];
    setMessages(newMessages);
    setInput('');
    setLoading(true);
    setStats(null);

    const startTime = Date.now();
    const abortController = new AbortController();
    abortControllerRef.current = abortController;

    try {
      // 创建一个空的 assistant 消息
      const assistantMsg = { role: 'assistant', content: '' };
      setMessages([...newMessages, assistantMsg]);

      const reqPayload = {
        ...(targetModelId ? { model: targetModelId } : {}),
        messages: newMessages.map(m => ({ role: m.role, content: m.content })),
        temperature,
        stream: true
      };

      const response = await fetch('/api/test-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: abortController.signal,
        body: JSON.stringify(reqPayload)
      });

      if (!response.ok) {
        let errMsg = '请求失败';
        try {
          const errData = await response.json();
          errMsg = typeof errData.error === 'string' ? errData.error : (errData.error?.message || errMsg);
        } catch (_) {}
        throw new Error(errMsg);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let fullText = '';
      let firstTokenTime = null;
      let sseBuffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (abortControllerRef.current !== abortController) return;
        if (done) break;

        if (!firstTokenTime) {
          firstTokenTime = Date.now();
        }

        // 持续累加至 buffer，避免 TCP 切片导致 JSON 不完整而漏字断流
        sseBuffer += decoder.decode(value, { stream: true });
        const lines = sseBuffer.split('\n');
        // 将未换行的末尾部分保留至下一次循环组装
        sseBuffer = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith(':')) continue;
          if (trimmed.startsWith('data: ')) {
            const dataStr = trimmed.slice(6).trim();
            if (dataStr === '[DONE]') continue;
            try {
              const parsed = JSON.parse(dataStr);
              const token = parsed.choices?.[0]?.delta?.content || '';
              if (token) {
                fullText += token;
                setMessages([...newMessages, { role: 'assistant', content: fullText }]);
              }
            } catch (e) {
              // 忽略偶尔的异常片段
            }
          }
        }
      }

      // 如果缓冲区还有残留数据，最后尝试处理一次
      if (sseBuffer.trim().startsWith('data: ')) {
        const dataStr = sseBuffer.trim().slice(6).trim();
        if (dataStr && dataStr !== '[DONE]') {
          try {
            const parsed = JSON.parse(dataStr);
            const token = parsed.choices?.[0]?.delta?.content || '';
            if (token) {
              fullText += token;
              setMessages([...newMessages, { role: 'assistant', content: fullText }]);
            }
          } catch (e) {}
        }
      }

      const totalTime = (Date.now() - startTime) / 1000;
      const ttft = firstTokenTime ? firstTokenTime - startTime : 0;
      setStats({
        ttft: `${ttft} ms`,
        totalTime: `${totalTime.toFixed(2)} s`
      });

    } catch (err) {
      if (abortControllerRef.current === abortController && err.name !== 'AbortError') {
        console.error(err);
        setMessages([...newMessages, { role: 'assistant', content: `❌ 推断中断: ${err.message}` }]);
        addToast?.({ type: 'error', title: '推断中断', message: err.message });
      }
    } finally {
      if (abortControllerRef.current === abortController) {
        abortControllerRef.current = null;
        setLoading(false);
      }
    }
  };

  const handleClear = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setLoading(false);
    setMessages([
      {
        role: 'assistant',
        content: '对话已清空，请输入新的测试指令。'
      }
    ]);
    setStats(null);
  };

  return (
    <div className="glass-panel" style={{ display: 'flex', flexDirection: 'column', height: '420px', maxHeight: '420px' }}>
      {/* 顶部工具栏 */}
      <div style={{
        padding: '12px 16px',
        borderBottom: '1px solid var(--border-color)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: '10px'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <Sparkles size={18} style={{ color: 'var(--c-llama-sky)' }} />
          <span style={{ fontWeight: 700, fontSize: '14px', color: 'var(--text-main)' }}>
            快速推断对话 Playground
          </span>
          {isRunning ? (
            <span className="badge badge-emerald">已连线</span>
          ) : (
            <span className="badge badge-rose">服务离线</span>
          )}

          {isRouterMode && modelOptions.length > 0 && (
            <select
              value={targetModelId}
              onChange={(e) => setTargetModelId(e.target.value)}
              disabled={loading}
              className="input-select"
              style={{
                fontSize: '11.5px',
                padding: '3px 8px',
                height: '26px',
                width: 'auto',
                maxWidth: '280px',
                fontWeight: 600
              }}
              title="选择对话测试的目标模型（已加载模型可直接秒回，未加载模型在开启按需加载时将自动唤醒）"
            >
              {modelOptions.map((opt) => {
                const prefix = opt.status === 'loaded' ? '🟢 ' : opt.status === 'loading' ? '🟡 ' : '⚪ ';
                const suffix = opt.isRerank
                  ? ' [重排模型]'
                  : opt.isEmbed
                  ? ' [向量模型]'
                  : opt.status === 'loaded'
                  ? ' (运行中)'
                  : ' (按需唤醒)';
                return (
                  <option key={opt.id} value={opt.id}>
                    {prefix}{opt.id}{suffix}
                  </option>
                );
              })}
            </select>
          )}
        </div>

        {/* 性能与参数 */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          {stats && (
            <div style={{ display: 'flex', gap: '6px', fontSize: '11px', color: 'var(--text-muted)' }}>
              <span className="badge badge-primary">TTFT: {stats.ttft}</span>
              <span className="badge badge-emerald">耗时: {stats.totalTime}</span>
            </div>
          )}

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: 'var(--text-muted)' }}>
            <span>Temp:</span>
            <input
              type="number"
              min="0"
              max="2"
              step="0.1"
              value={temperature}
              onChange={(e) => {
                const value = parseFloat(e.target.value);
                setTemperature(Number.isNaN(value) ? 0.7 : value);
              }}
              className="input-text"
              style={{ width: '54px', padding: '2px 6px', height: '24px', fontSize: '11px' }}
            />
          </div>

          <button
            onClick={handleClear}
            className="btn btn-ghost"
            style={{ padding: '4px 8px', height: '26px', fontSize: '11px' }}
            title="清空对话"
          >
            <Trash2 size={13} />
            清空
          </button>
        </div>
      </div>

      {/* 消息滚动区 */}
      <div 
        ref={chatContainerRef}
        style={{
          flex: 1,
          padding: '16px',
          overflowY: 'auto',
          minHeight: 0,
          display: 'flex',
          flexDirection: 'column',
          gap: '14px'
        }}
      >
        {messages.map((msg, idx) => {
          const isUser = msg.role === 'user';
          return (
            <div
              key={idx}
              style={{
                display: 'flex',
                gap: '10px',
                alignItems: 'flex-start',
                flexDirection: isUser ? 'row-reverse' : 'row'
              }}
            >
              <div style={{
                width: '32px',
                height: '32px',
                borderRadius: '8px',
                background: isUser 
                  ? 'linear-gradient(135deg, var(--c-llama-sky) 0%, var(--c-emerald) 100%)' 
                  : 'linear-gradient(135deg, var(--c-surface-dark) 0%, var(--c-border-slate) 100%)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
                color: '#ffffff'
              }}>
                {isUser ? <User size={16} /> : <Bot size={16} />}
              </div>

              <div style={{
                maxWidth: '82%',
                padding: '10px 14px',
                borderRadius: '12px',
                background: isUser ? 'rgba(14, 165, 233, 0.12)' : 'var(--bg-input)',
                border: isUser ? '1px solid rgba(14, 165, 233, 0.3)' : '1px solid var(--border-color)',
                color: 'var(--text-main)',
                fontSize: '13.5px',
                lineHeight: '1.6',
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word'
              }}>
                {msg.content || (loading && idx === messages.length - 1 ? '正在思考生成中...' : '')}
              </div>
            </div>
          );
        })}
      </div>

      {/* 快捷 Prompt 推荐 */}
      <div style={{
        padding: '6px 16px',
        display: 'flex',
        gap: '8px',
        overflowX: 'auto',
        background: 'var(--bg-subtle)',
        borderTop: '1px solid var(--border-color)'
      }}>
        {quickPrompts.map((p, i) => (
          <button
            key={i}
            onClick={() => handleSend(p)}
            disabled={!isRunning || loading}
            className="btn btn-ghost"
            style={{
              padding: '2px 8px',
              fontSize: '11px',
              borderRadius: '999px',
              background: 'var(--bg-card)',
              border: '1px solid var(--border-color)'
            }}
          >
            {p}
          </button>
        ))}
      </div>

      {/* 输入发送栏 */}
      <div style={{
        padding: '12px 16px',
        borderTop: '1px solid var(--border-color)',
        display: 'flex',
        gap: '10px',
        background: 'var(--bg-card)'
      }}>
        <textarea
          rows={2}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              handleSend();
            }
          }}
          placeholder={isRunning ? "输入测试消息，按 Enter 发送，Shift+Enter 换行..." : "Llama 服务启动后即可开始对话测试..."}
          disabled={!isRunning || loading}
          className="input-text"
          style={{ resize: 'none', fontSize: '13px', lineHeight: '1.4' }}
        />

        {loading ? (
          <button
            onClick={handleStopGenerating}
            className="btn btn-danger"
            style={{ padding: '0 20px', borderRadius: '10px' }}
            title="停止本次生成"
          >
            <Square size={16} />
            停止
          </button>
        ) : (
          <button
            onClick={() => handleSend()}
            disabled={!isRunning || !input.trim()}
            className="btn btn-primary"
            style={{ padding: '0 20px', borderRadius: '10px' }}
          >
            <Send size={16} />
            发送
          </button>
        )}
      </div>
    </div>
  );
}
