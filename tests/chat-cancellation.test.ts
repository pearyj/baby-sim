import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import './helpers/api-env';
import chatHandler from '../api/chat';

test('closing a standard game response cancels its upstream model request', async t => {
  let started!: () => void;
  const ready = new Promise<void>(resolve => { started = resolve; });
  let upstream: AbortSignal | undefined;
  t.mock.method(globalThis, 'fetch', async (_: unknown, options: RequestInit) => {
    upstream = options.signal!;
    started();
    return new Promise<Response>((_, reject) => upstream!.addEventListener('abort', () => reject(upstream!.reason), { once: true }));
  });
  const response = Object.assign(new EventEmitter(), {
    destroyed: false, writableEnded: false, setHeader: () => {},
    status: () => { throw new Error('A disconnected browser must not receive another response'); },
  });
  const req = { method: 'POST', headers: {}, body: { provider: 'volcengine', streaming: true, messages: [{ role: 'user', content: 'A fictional parenting game question.' }] } } as VercelRequest;
  const pending = chatHandler(req, response as unknown as VercelResponse);
  await ready;
  response.destroyed = true; response.emit('close');
  await pending;
  assert.equal(upstream?.aborted, true);
});
