// Operational counts only: no prompts, email addresses, wallet IDs, or URLs.
export function createGenerationTelemetry(kind: 'chat' | 'image', model: string) {
  const began = performance.now();
  let attempts = 0, outcome = 'provider_error', buffer = '', firstContentMs: number | undefined;
  let inputTokens: number | undefined, outputTokens: number | undefined, totalTokens: number | undefined;
  let disconnected = false, emitted = false, fallbackModel: string | undefined;
  const usage = (raw: unknown, additional = false) => {
    if (!raw || typeof raw !== 'object') return;
    const value = raw as Record<string, unknown>;
    const count = (key: string) => typeof value[key] === 'number' && Number.isFinite(value[key]) && value[key] >= 0 ? value[key] : undefined;
    const combine = (previous: number | undefined, next: number | undefined) => next === undefined ? previous : additional ? (previous || 0) + next : next;
    inputTokens = combine(inputTokens, count('prompt_tokens')); outputTokens = combine(outputTokens, count('completion_tokens')); totalTokens = combine(totalTokens, count('total_tokens'));
  };
  const inspect = (line: string) => {
    if (!line.startsWith('data:') || line.includes('[DONE]')) return;
    try {
      const data = JSON.parse(line.slice(5));
      if (data.usage) usage(data.usage);
      if (data.choices?.[0]?.delta?.content && firstContentMs === undefined) firstContentMs = Math.round(performance.now() - began);
      if (data.choices?.[0]?.finish_reason === 'length') outcome = 'truncated';
    } catch { /* Telemetry must never interfere with delivery. */ }
  };
  return {
    attempt() { attempts++; },
    usage,
    fallback(model: string) { fallbackModel = model; },
    disconnect() { disconnected = true; },
    chunk(chunk: string) {
      buffer += chunk;
      const lines = buffer.split('\n'); buffer = lines.pop() || '';
      for (const line of lines) inspect(line);
      if (buffer.length > 100_000) buffer = '';
    },
    success(finishReason?: string) { if (buffer) inspect(buffer); if (outcome !== 'truncated') outcome = finishReason === 'length' ? 'truncated' : 'provider_ok'; },
    finish() {
      if (!attempts || emitted) return;
      emitted = true;
      console.info('babysim_generation', JSON.stringify({ kind, model, fallbackModel, outcome, attempts,
        durationMs: Math.round(performance.now() - began), firstContentMs, inputTokens, outputTokens, totalTokens, disconnected }));
    },
  };
}
