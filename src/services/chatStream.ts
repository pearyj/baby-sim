export interface ChatUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
}

export async function readChatStream(body: ReadableStream<Uint8Array>, onContent: (delta: string, full: string) => void) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '', fullContent = '', eventName = '', dataLines: string[] = [];
  let terminal = false, doneMarker = false;
  let usage: ChatUsage | undefined;
  const dispatch = () => {
    if (!dataLines.length) { eventName = ''; return; }
    const data = dataLines.join('\n');
    dataLines = [];
    if (data.trim() === '[DONE]') { terminal = doneMarker = true; return; }
    let parsed;
    try { parsed = JSON.parse(data); } catch { throw new Error('invalid_stream_frame'); }
    if (eventName === 'error' || parsed.error) throw new Error('generation_stream_failed');
    eventName = '';
    const choice = parsed.choices?.[0];
    if (choice?.finish_reason === 'length') throw new Error('generation_truncated');
    if (choice?.finish_reason === 'content_filter') throw new Error('generation_filtered');
    if (choice?.finish_reason) terminal = true;
    if (typeof choice?.delta?.content === 'string') {
      fullContent += choice.delta.content;
      if (fullContent.length > 100_000) throw new Error('generation_too_large');
      onContent(choice.delta.content, fullContent);
    }
    if (parsed.usage && ['prompt_tokens', 'completion_tokens', 'total_tokens'].every(key => Number.isFinite(parsed.usage[key]))) usage = parsed.usage;
  };
  const line = (value: string) => {
    value = value.replace(/\r$/, '');
    if (!value) { dispatch(); return; }
    if (value.startsWith('event:')) eventName = value.slice(6).trim();
    if (value.startsWith('data:')) dataLines.push(value.slice(5).replace(/^ /, ''));
  };
  try {
    while (!doneMarker) {
      const { done, value } = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      let newline;
      while ((newline = buffer.indexOf('\n')) !== -1) {
        line(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
      }
      if (buffer.length > 100_000) throw new Error('generation_too_large');
      if (done) { if (buffer) line(buffer); dispatch(); break; }
    }
    if (!terminal || !fullContent.trim()) throw new Error('generation_interrupted');
    return { content: fullContent, usage };
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
