import test from 'node:test';
import assert from 'node:assert/strict';
import { PaidChatRecovery } from '../src/services/paidChatRecovery';
const messages = [{ role: 'user' as const, content: 'Private fictional family story.' }];
function memory() { const saved = new Map<string, string>(); return { saved, getItem: (key: string) => saved.get(key) || null, setItem: (key: string, value: string) => { saved.set(key, value); } }; }

test('a lost paid response survives reload without storing story or email text', async () => {
  const storage = memory(), owner = { anonId: 'private-wallet', email: 'owner@example.test' };
  const first = await new PaidChatRecovery(storage).begin(owner, 'gemini-pro', messages);
  const recovered = new PaidChatRecovery(storage);
  assert.deepEqual(await recovered.begin(owner, 'gemini-pro', messages), first);
  assert.doesNotMatch([...storage.saved.values()].join(''), /Private|family|owner@example|private-wallet/);
  recovered.rejectResponse(first, 503, { error: 'credits_unavailable' });
  assert.equal((await recovered.begin(owner, 'gemini-pro', messages)).requestId, first.requestId);
  recovered.rejectResponse(first, 409, { error: 'generation_in_progress' });
  assert.equal((await recovered.begin(owner, 'gemini-pro', messages)).requestId, first.requestId);
  recovered.complete(first);
  assert.notEqual((await recovered.begin(owner, 'gemini-pro', messages)).requestId, first.requestId);
});
test('definite refunds and different wallets or choices use a new paid request', async () => {
  const cache = new PaidChatRecovery(), owner = { anonId: 'one' };
  const first = await cache.begin(owner, 'gemini-pro', messages);
  assert.notEqual((await cache.begin({ anonId: 'two' }, 'gemini-pro', messages)).requestId, first.requestId);
  assert.notEqual((await cache.begin(owner, 'gemini-pro', [{ role: 'user', content: 'Different choice' }])).requestId, first.requestId);
  cache.rejectResponse(first, 503, { error: 'Failed request to gemini-pro: Service Unavailable' });
  const next = await cache.begin(owner, 'gemini-pro', messages);
  assert.notEqual(next.requestId, first.requestId);
  cache.complete(first); // An old callback cannot remove a newer attempt.
  assert.equal((await cache.begin(owner, 'gemini-pro', messages)).requestId, next.requestId);
});
