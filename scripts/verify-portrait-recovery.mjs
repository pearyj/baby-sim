import fs from 'node:fs';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const base = process.env.BABYSIM_TEST_URL || 'http://127.0.0.1:5174';
const browser = await chromium.launch({ headless: true });
const anonId = 'anon_00000000-0000-4000-8000-000000000007';
const imageUrl = 'https://images.example.test/recovered-portrait.svg';
const ending = JSON.parse(fs.readFileSync('tests/fixtures/ending.json', 'utf8'));
const save = (age, imageKind) => ({ version: 1, data: {
  player: { gender: 'female', age: age === 18 ? 47 : 30, description: 'A fictional nurse in Osaka.' },
  child: { name: 'Hana', gender: 'female', age, haircolor: 'black', race: 'asianPeople', description: 'Hana is deaf and loves astronomy.' },
  history: age === 18 ? ending.history : [{ age: 1, question: 'A first birthday', choice: 'Read together', outcome: 'Hana watches the stars.', imageUrl, ...(imageKind ? { imageKind } : {}) }],
  currentYear: age, activeQuestion: age === 18 ? null : { id: 'question-one', question: 'How will you explore?', options: ['A','B','C','D'].map(id => ({ id, text: `Explore ${id}`, financeDelta: 0, maritalDelta: 0 })), isExtremeEvent: false },
  finance: 5, marital: 5, isSingleParent: true, endingSummaryText: age === 18 ? ending.endingSummaryText : null,
  showEndingSummary: age === 18, isEnding: age === 18, gamePhase: age === 18 ? 'summary' : 'playing', generatedImages: [],
} });
async function setup(game) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addInitScript(({ anonId, game }) => {
    localStorage.setItem('i18nextLng','en');
    // Seed only the first navigation; reload must use the app's saved state.
    if (!localStorage.getItem('test-seeded')) {
      localStorage.setItem('test-seeded','1');
      localStorage.setItem('baby-simulator-anon-id', anonId);
      localStorage.setItem('payment-store', JSON.stringify({ version: 0, state: { anonId, kidId: 'portrait-recovery-child', email: 'player@example.test', credits: 2, creditsLastFetched: 0 } }));
      if (game) localStorage.setItem('childSimGameState', JSON.stringify(game));
    }
  }, { anonId, game });
  await context.route(imageUrl, route => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="400"><rect width="800" height="400" fill="#f9d9c6"/></svg>' }));
  const page = await context.newPage(); const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  return { context, page, errors };
}
try {
  {
    const { context, page, errors } = await setup(save(18));
    const requests = [], billed = new Set(); let credits = 2, lost = false, storageWrites = 0;
    await context.route('**/rest/v1/**', route => route.fulfill({ json: [] }));
    await context.route('**/storage/v1/**', route => { if (route.request().method() !== 'GET') storageWrites++; return route.fulfill({ json: {} }); });
    await context.route('**/api/**', async route => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/api/credits') return route.fulfill({ json: { credits } });
      if (path === '/api/image') {
        const body = route.request().postDataJSON(); requests.push(body);
        if (!billed.has(body.requestId)) { billed.add(body.requestId); credits = Math.round((credits - .15) * 100) / 100; }
        if (!lost) { lost = true; return route.abort('failed'); }
        return route.fulfill({ json: { success: true, imageUrl, remainingCredits: credits } });
      }
      return route.fulfill({ json: { success: true, verified: false } });
    });
    await page.goto(base);
    const generate = () => page.getByRole('button', { name: /See Hana in (?:a photo|an Image)|Hana.*photo|Generate.*(?:Hana|Image|Photo)/i }).first();
    await generate().click(); await page.getByRole('alert').filter({ hasText: /fetch|network|failed/i }).first().waitFor();
    assert.equal(requests.length, 1);
    await page.reload(); await generate().click();
    await page.locator(`img[src="${imageUrl}"]:visible`).first().waitFor();
    assert.equal(requests.length, 2); assert.equal(billed.size, 1);
    assert.equal(requests[0].requestId, requests[1].requestId); assert.equal(requests[0].prompt, requests[1].prompt);
    assert.equal(credits, 1.85); assert.equal(storageWrites, 0);
    await page.reload(); await page.locator(`img[src="${imageUrl}"]:visible`).first().waitFor();
    assert.equal(requests.length, 2, 'Restoring the paid photo must not generate it again');
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ scenario: 'paid-portrait-response-lost-and-reloaded', imageRequests: requests.length, charges: billed.size, duplicateStorageWrites: storageWrites, pageErrors: errors.length }));
    await context.close();
  }
  for (const imageKind of ['generated', undefined]) {
    const { context, page, errors } = await setup(save(1,imageKind));
    await context.route('**/rest/v1/**', route => route.fulfill({ json: [] }));
    await context.route('**/api/**', route => route.fulfill({ json: { success: true, credits: 2 } }));
    for (let navigation = 0; navigation < 2; navigation++) {
      if (navigation === 0) await page.goto(base); else await page.reload();
      await page.getByRole('button', { name: 'Continue Game', exact: true }).click();
      const photo = page.locator(`img[src="${imageUrl}"]:visible`).first(); await photo.waitFor();
      assert.equal(await photo.evaluate(image => getComputedStyle(image).filter), 'none');
    }
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ scenario: 'paid-early-photo-stays-visible', imageKind: imageKind || 'legacy', pageErrors: errors.length }));
    await context.close();
  }
  {
    const { context, page, errors } = await setup();
    await context.route('**/api/**', route => route.fulfill({ json: { success: true } }));
    await page.goto(`${base}/test/payment`);
    for (const identityChange of [false,true]) {
      let pendingRoute;
      const gotRoute = new Promise(resolve => { pendingRoute = resolve; });
      await page.route('**/api/credits?**', async route => { pendingRoute(route); });
      await page.evaluate(async () => {
        const { usePaymentStore } = await import('/src/stores/usePaymentStore.ts');
        usePaymentStore.getState().setEmail('player@example.test');
        usePaymentStore.getState().setCreditsFromServer(2);
        window.creditCheck = usePaymentStore.getState().fetchCredits(undefined,true);
      });
      const route = await gotRoute;
      await page.evaluate(async identityChange => {
        const { usePaymentStore } = await import('/src/stores/usePaymentStore.ts');
        if (identityChange) usePaymentStore.getState().setEmail('another@example.test');
        else usePaymentStore.getState().setCreditsFromServer(1.85);
      }, identityChange);
      await route.fulfill({ json: { credits: 2 } });
      await page.evaluate(() => window.creditCheck);
      const credits = await page.evaluate(async () => (await import('/src/stores/usePaymentStore.ts')).usePaymentStore.getState().credits);
      assert.equal(credits, identityChange ? 0 : 1.85);
      await page.unroute('**/api/credits?**');
      console.log(JSON.stringify({ scenario: 'stale-credit-read', identityChange, remainingCredits: credits }));
    }
    assert.deepEqual(errors, []); await context.close();
  }
} finally { await browser.close(); }
