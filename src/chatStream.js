export async function readChatStream(body, onProgress) {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  let content = '';
  let reasoningChars = 0;
  let finishReason;

  while (true) {
    const { done, value } = await reader.read();
    buffer += value || '';
    const lines = buffer.split('\n');
    buffer = done ? '' : lines.pop();
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (!data || data === '[DONE]') continue;
      const event = JSON.parse(data);
      if (event.error) throw new Error(event.error.message || event.error);
      const choice = event.choices?.[0];
      if (!choice) continue;
      finishReason = choice.finish_reason ?? finishReason;
      const delta = choice.delta;
      if (!delta?.content && !delta?.reasoning_content) continue;
      content += delta.content || '';
      reasoningChars += delta.reasoning_content?.length || 0;
      onProgress({ content, reasoningChars });
    }
    if (done) break;
  }

  let notice = '';
  if (finishReason === 'length') {
    notice = content.trim() ? '回复已达到生成上限，正文被截断。' : '已达到生成上限，尚未生成正文。请关闭思考或简化问题后重试。';
  } else if (!content.trim()) {
    notice = reasoningChars ? '模型只返回了推理内容，请尝试关闭思考。' : '模型未返回正文，请检查所选模型是否支持对话。';
  }
  return { content, notice };
}
