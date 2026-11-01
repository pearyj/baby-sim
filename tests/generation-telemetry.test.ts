import test from 'node:test';
import assert from 'node:assert/strict';
import { createGenerationTelemetry } from '../api/generationTelemetry';

test('provider telemetry counts once and never includes prompt or wallet data', t => {
  const output: string[] = [];
  t.mock.method(console, 'info', (...values: unknown[]) => output.push(values.join(' ')));
  const log = createGenerationTelemetry('chat', 'tested-model');
  log.attempt();
  log.chunk('data:{"choices":[{"delta":{"content":"hello"},"finish_reason":"length"}]}\n\n');
  log.usage({ prompt_tokens: 10, completion_tokens: 20, total_tokens: 30, prompt: 'private narrative', anonId: 'private-wallet' });
  log.success(); log.finish(); log.finish();
  assert.equal(output.length, 1); assert.match(output[0], /"outcome":"truncated"/);
  assert.match(output[0], /"totalTokens":30/); assert.doesNotMatch(output[0], /private|narrative|anonId/);
});

test('one paid repair includes both provider attempts in token usage', t => {
  const output: string[] = [];
  t.mock.method(console, 'info', (...values: unknown[]) => output.push(values.join(' ')));
  const log = createGenerationTelemetry('chat', 'tested-model');
  log.attempt(); log.usage({ prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 });
  log.attempt(); log.usage({ prompt_tokens: 15, completion_tokens: 25, total_tokens: 40 }, true);
  log.success(); log.finish();
  assert.match(output[0], /"attempts":2/); assert.match(output[0], /"totalTokens":70/);
});
