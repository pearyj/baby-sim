import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const base = process.env.BABYSIM_TEST_URL || 'http://127.0.0.1:5174';
const browser = await chromium.launch({ headless: true });
const messages = [{ role: 'system', content: 'Return a fictional parenting-game JSON outcome.' }, { role: 'user', content: 'Support a library visit.' }];
try {
  for (const streaming of [false, true]) {
    const context = await browser.newContext();
    await context.addInitScript(() => {
      localStorage.setItem('childSimGameStyle', 'ultra');
      localStorage.setItem('i18nextLng', 'en');
      localStorage.setItem('baby-simulator-anon-id', 'anon_00000000-0000-4000-8000-000000000001');
    });
    const page = await context.newPage();
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    const requests = [], charged = new Set();
    await context.route('**/rest/v1/**', route => route.fulfill({ json: [] }));
    await context.route('**/api/**', async route => {
      const path = new URL(route.request().url()).pathname;
      if (path !== '/api/chat') return route.fulfill({ json: path === '/api/credits' ? { credits: 0.95 } : { success: true } });
      const body = route.request().postDataJSON(); requests.push(body); charged.add(body.requestId);
      assert.equal(body.provider, 'gemini-pro');
      if (requests.length === 1) return route.abort('failed'); // Server result committed; its response was lost.
      const content = JSON.stringify(body.streaming ? { outcome: 'The library visit becomes a warm memory.' } : { player: { gender: 'female', age: 30 }, child: { name: 'Hana', gender: 'female', age: 1 }, playerDescription: 'A fictional librarian.', childDescription: 'A curious toddler.', finance: 5, marital: 5, isSingleParent: true });
      const result = { choices: [{ message: { content }, finish_reason: 'stop', index: 0 }] };
      if (!body.streaming) return route.fulfill({ json: result });
      return route.fulfill({ contentType: 'text/event-stream', body: `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n` });
    });
    async function request() {
      return page.evaluate(async ({ messages, streaming }) => {
        const provider = await import('/src/services/gptServiceUnified.ts'); provider.setGameStyle('ultra');
        if (!streaming) {
          // The public init API uses the same buffered request path as other paid game calls.
          try { await provider.generateInitialState({ specialRequirements: 'A fictional parent and child' }); return { ok: true }; }
          catch { return { ok: false }; }
        }
        const service = await import('/src/services/streamingService.ts');
        return new Promise(resolve => service.makeStreamingJSONRequest(messages, { onProgress: () => {}, onComplete: result => resolve({ ok: true, result }), onError: error => resolve({ ok: false, error: error.message }) }));
      }, { messages, streaming });
    }
    await page.goto(base);
    const first = await request(); assert.equal(first.ok, false);
    await page.reload();
    const second = await request();
    assert.equal(second.ok, true);
    assert.equal(requests.length, 2); assert.equal(charged.size, 1);
    assert.equal(requests[0].requestId, requests[1].requestId);
    assert.deepEqual(requests[0].messages, requests[1].messages);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ scenario: 'paid-chat-response-lost-and-reloaded', streaming, requests: requests.length, charges: charged.size, pageErrors: errors.length }));
    await context.close();
  }
} finally { await browser.close(); }
