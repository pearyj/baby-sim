import test from 'node:test';
import assert from 'node:assert/strict';
import { throttledFetch } from '../src/utils/throttledFetch';

test('an aborted queued request never starts and cannot release another request’s slot', async t => {
  let finishFirst: (value: Response) => void = () => {};
  const started: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    started.push(input);
    if (input === '/first') return new Promise<Response>(resolve => { finishFirst = resolve; });
    return new Response('ok');
  });
  const first = throttledFetch('/first');
  await new Promise(resolve => setImmediate(resolve));
  const controller = new AbortController();
  const canceled = throttledFetch('/canceled', { signal: controller.signal });
  const last = throttledFetch('/last');
  controller.abort();
  await assert.rejects(canceled);
  assert.deepEqual(started, ['/first']);
  finishFirst(new Response('ok'));
  await Promise.all([first, last]);
  assert.deepEqual(started, ['/first', '/last']);
});
test('canceling a rate-limit wait prevents a duplicate request', async t => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => { calls++; return new Response('limited', { status: 429, headers: { 'Retry-After': '999999' } }); });
  const controller = new AbortController();
  const pending = throttledFetch('/limited', { signal: controller.signal });
  await new Promise(resolve => setImmediate(resolve));
  controller.abort();
  await assert.rejects(pending);
  assert.equal(calls, 1);
});
