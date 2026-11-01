import test from 'node:test';
import assert from 'node:assert/strict';
import { withGenerationRetry } from '../src/services/generationRetry';

test('an unusable free response retries once, while a paid response never starts a second charge', async () => {
  let calls = 0;
  const operation = async () => { calls++; if (calls === 1) throw new Error('Invalid question options received from API'); return 'valid'; };
  assert.equal(await withGenerationRetry(operation, { standard: true, signal: new AbortController().signal }), 'valid');
  assert.equal(calls, 2);
  calls = 0;
  await assert.rejects(withGenerationRetry(operation, { standard: false, signal: new AbortController().signal }));
  assert.equal(calls, 1);
});
test('aborted games and nonrecoverable failures never retry; a second invalid response stops', async () => {
  let calls = 0;
  const controller = new AbortController(); controller.abort();
  const invalid = async () => { calls++; throw new Error('generation_truncated'); };
  await assert.rejects(withGenerationRetry(invalid, { standard: true, signal: controller.signal }));
  assert.equal(calls, 1);
  calls = 0;
  await assert.rejects(withGenerationRetry(invalid, { standard: true, signal: new AbortController().signal }));
  assert.equal(calls, 2);
  calls = 0;
  await assert.rejects(withGenerationRetry(async () => { calls++; throw new Error('generation_unavailable_401'); }, { standard: true, signal: new AbortController().signal }));
  assert.equal(calls, 1);
});
