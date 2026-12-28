import test from 'node:test';
import assert from 'node:assert/strict';
import { readChatStream } from '../src/chatStream.js';

function streamOf(text, close = true) {
  let cancelled = false;
  const body = new ReadableStream({
    start(controller) {
      for (const byte of new TextEncoder().encode(text)) controller.enqueue(Uint8Array.of(byte));
      if (close) controller.close();
    },
    cancel() { cancelled = true; }
  });
  return { body, cancelled: () => cancelled };
}

const chunk = (delta, finish_reason = null) =>
  'data: ' + JSON.stringify({ choices: [{ delta, finish_reason }] }) + '\r\n\r\n';

test('chat stops at DONE without waiting for EOF or parsing trailing bytes', async () => {
  const input = streamOf(chunk({ content: '中文🚀' }) + 'data: [DONE]\r\n\r\ndata: invalid\n', false);
  const result = await readChatStream(input.body, () => {});
  assert.deepEqual(result, { content: '中文🚀', notice: '' });
  assert.ok(input.cancelled());
});

test('chat preserves reasoning count and reports truncated responses without DONE', async () => {
  const input = streamOf(': heartbeat\n\n' + chunk({ reasoning_content: '推理' }) +
    chunk({ content: '答案' }) + chunk({}, 'length').trimEnd());
  const events = [];
  const result = await readChatStream(input.body, event => events.push(event));
  assert.deepEqual(events.at(-1), { content: '答案', reasoningChars: 2 });
  assert.match(result.notice, /截断/);
});

test('chat error releases an open upstream reader', async () => {
  const input = streamOf('data: {"error":{"message":"模型不可用"}}\n\n', false);
  await assert.rejects(readChatStream(input.body, () => {}), /模型不可用/);
  assert.ok(input.cancelled());
});
