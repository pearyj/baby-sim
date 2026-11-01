import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PendingPortraits } from '../src/services/pendingPortraits';

test('a portrait retry keeps its exact prompt and request ID across a reload', () => {
  let saved = '';
  const storage = { getItem: () => saved, setItem: (_: string, value: string) => { saved = value; } };
  const request = { prompt: 'A fictional family under the stars.', requestId: randomUUID(), createdAt: Date.now() };
  const firstPage = new PendingPortraits(storage); firstPage.set('wallet-and-portrait-hash', request);
  const reloaded = new PendingPortraits(storage);
  assert.deepEqual(reloaded.get('wallet-and-portrait-hash'), request);
  assert.equal(reloaded.get('another-wallet'), undefined);
  reloaded.delete('wallet-and-portrait-hash');
  assert.equal(new PendingPortraits(storage).get('wallet-and-portrait-hash'), undefined);
});
test('old, malformed, and oversized recovery entries are discarded', () => {
  const now = Date.now();
  const entries = [
    ['old', { prompt: 'Old', requestId: randomUUID(), createdAt: now - 31 * 24 * 60 * 60 * 1000 }],
    ['bad-id', { prompt: 'Wrong', requestId: 'invalid', createdAt: now }],
    ['too-big', { prompt: 'x'.repeat(12_001), requestId: randomUUID(), createdAt: now }],
  ];
  const cache = new PendingPortraits({ getItem: () => JSON.stringify(entries), setItem: () => {} });
  for (const [key] of entries) assert.equal(cache.get(key as string), undefined);
});
