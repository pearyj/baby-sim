import fs from 'node:fs';
for (const name of ['.env.production', '.env.local', '.env']) {
  if (!fs.existsSync(name)) continue;
  for (const line of fs.readFileSync(name, 'utf8').split('\n')) {
    const match = line.match(/^([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/);
    if (match && !process.env[match[1]]) process.env[match[1]] = match[2].trim().replace(/^(['"])(.*)\1$/, '$2');
  }
}
const key = process.env.ARK_API_KEY || process.env.VOLCENGINE_LLM_API_KEY || process.env.VITE_VOLCENGINE_LLM_API_KEY;
if (!key) throw new Error('Volcengine key missing');
const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` };
const model = process.env.VOLCENGINE_CHAT_MODEL || 'doubao-seed-character-260628';
const started = performance.now();
const response = await fetch('https://ark.cn-beijing.volces.com/api/v3/chat/completions', {
  method: 'POST', headers,
  body: JSON.stringify({ model, stream: true, stream_options: { include_usage: true }, max_tokens: 1024, thinking: { type: 'disabled' }, response_format: { type: 'json_object' }, messages: [
    { role: 'system', content: 'You write a warm parenting game. Return only a JSON object with question (string), options (four objects, each id, text, financeDelta and maritalDelta integers between -2 and 2), isExtremeEvent (boolean).' },
    { role: 'user', content: 'A shy 7-year-old wants to join a science club, but their mother works during club time. Generate one realistic scenario with four meaningful options.' },
  ] }), signal: AbortSignal.timeout(60000),
});
let content = '', buffer = '', firstContentMs, chunks = 0, usage;
if (!response.ok) throw new Error(`Streaming status ${response.status}: ${(await response.json()).error?.code}`);
const decoder = new TextDecoder();
for await (const chunk of response.body) {
  buffer += decoder.decode(chunk, { stream: true });
  const lines = buffer.split('\n'); buffer = lines.pop() || '';
  for (const line of lines) {
    if (!line.startsWith('data: ') || line.includes('[DONE]')) continue;
    const data = JSON.parse(line.slice(6));
    if (data.usage) usage = data.usage;
    const text = data.choices?.[0]?.delta?.content;
    if (text) { firstContentMs ??= Math.round(performance.now() - started); content += text; chunks++; }
  }
}
const parsed = JSON.parse(content);
console.log(JSON.stringify({ kind: 'streaming', model, status: response.status, firstContentMs, totalMs: Math.round(performance.now() - started), contentChunks: chunks, options: parsed.options?.length, usage }));
if (process.argv.includes('--text-only')) process.exit(0);
// One fictional image per usable model. Stop after the first usable model.
for (const imageModel of ['doubao-seedream-4-0-250828', 'doubao-seedream-5-0-flash-260915']) {
  const start = performance.now();
  const image = await fetch('https://ark.cn-beijing.volces.com/api/v3/images/generations', {
    method: 'POST', headers,
    body: JSON.stringify({ model: imageModel, prompt: 'A gentle watercolor illustration of a fictional mother and her young daughter looking at the night sky from a garden. Warm family moment, no text.', response_format: 'url', size: '1024x1024', watermark: true }),
    signal: AbortSignal.timeout(60000),
  });
  const data = await image.json();
  console.log(JSON.stringify({ kind: 'image', model: imageModel, status: image.status, latencyMs: Math.round(performance.now() - start), hasImage: !!data.data?.[0]?.url, error: data.error?.code, message: data.error?.message?.slice(0, 250) }));
  if (image.ok && data.data?.[0]?.url) break;
}
