import test from 'node:test';
import assert from 'node:assert/strict';
import { readChatStream } from '../src/services/chatStream';
import { parseGameJson } from '../shared/gameJson';

function stream(text: string, chunkSize = 1) {
  const bytes = new TextEncoder().encode(text);
  return new ReadableStream<Uint8Array>({ start(controller) {
    for (let index = 0; index < bytes.length; index += chunkSize) controller.enqueue(bytes.slice(index, index + chunkSize));
    controller.close();
  } });
}
const frame = (content: string, reason: string | null = null) => `data:${JSON.stringify({ choices: [{ delta: { content }, finish_reason: reason }] })}\r\n\r\n`;

test('streaming preserves split UTF-8, CRLF, no-space data, and the last frame without a newline', async () => {
  const expected = '{"question":"星空を見る🌟"}';
  const progress: string[] = [];
  const result = await readChatStream(stream(`: heartbeat\r\n\r\n${frame(expected)}data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}`), (_, full) => progress.push(full));
  assert.equal(result.content, expected); assert.deepEqual(progress, [expected]);
});
test('interrupted, truncated, filtered and error streams never report completion', async () => {
  for (const text of [frame('{}'), frame('{}', 'length'), frame('{}', 'content_filter'), 'event: error\ndata: {"error":"unavailable"}\n\n', 'data: not-json\n\n']) {
    await assert.rejects(readChatStream(stream(text), () => {}));
  }
});
test('a terminal marker and token usage are handled once', async () => {
  const usage = { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 };
  const result = await readChatStream(stream(`${frame('{}')}data: ${JSON.stringify({ choices: [], usage })}\n\ndata: [DONE]\n\n`, 7), () => {});
  assert.deepEqual(result, { content: '{}', usage });
});
test('JSON repairs preserve narrative text and reject incomplete model output', () => {
  assert.deepEqual(parseGameJson('```json\n{"delta":+1,"text":"a: +1, } and \\"quotes\\"",}\n```'), { delta: 1, text: 'a: +1, } and "quotes"' });
  assert.deepEqual(parseGameJson('{"text":"line one\nline two", "options":[1,2,]}'), { text: 'line one\nline two', options: [1, 2] });
  for (const value of ['{}', '{"question":"missing end"', '{"options":[1,2]']) assert.throws(() => parseGameJson(value));
});
