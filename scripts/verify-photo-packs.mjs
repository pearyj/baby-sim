import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';
const browser = await chromium.launch({ headless: true });
const baseUrl = process.env.BABYSIM_TEST_URL || 'http://127.0.0.1:5174';
const outputDirectory = '/tmp/babysim-browser-checks';
fs.mkdirSync(outputDirectory, { recursive: true });
async function scenario({ paid, mobile, language = 'en', retry = false }) {
  const context = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 }, locale: language });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const requests = [];
  let credits = paid ? 2 : 0;
  const billedRequests = new Set();
  let aborted = false;
  const anonId = 'anon_00000000-0000-4000-8000-000000000001';
  await context.addInitScript(({ anonId, paid, language }) => {
    localStorage.setItem('i18nextLng', language);
    localStorage.setItem('baby-simulator-anon-id', anonId);
    localStorage.setItem('payment-store', JSON.stringify({ version: 0, state: { anonId, kidId: 'fictional-test-child', email: paid ? 'player@example.test' : '', credits: paid ? 2 : 0, creditsLastFetched: 0 } }));
  }, { anonId, paid, language });
  await page.route('https://images.example.test/portrait.svg', route => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="400"><rect width="800" height="400" fill="#f9d9c6"/><text x="400" y="210" text-anchor="middle" font-size="32">Test portrait</text></svg>' }));
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    const body = route.request().method() === 'POST' ? route.request().postDataJSON() : null;
    requests.push({ path: url.pathname, body });
    let result = { success: true, verified: false };
    if (url.pathname === '/api/credits') result = { credits };
    if (url.pathname === '/api/image') {
      if (!billedRequests.has(body.requestId)) { credits = Math.round((credits - 0.15) * 100) / 100; billedRequests.add(body.requestId); }
      if (retry && !aborted) { aborted = true; await route.abort('failed'); return; }
      result = { success: true, imageUrl: 'https://images.example.test/portrait.svg', remainingCredits: credits };
    }
    if (url.pathname === '/api/create-checkout-session') result = { success: true, sessionId: 'cs_test_browser', url: null, clientSecret: null };
    await route.fulfill({ json: result });
  });
  await page.goto(`${baseUrl}/test/payment`);
  await page.getByLabel('Paywall Test', { exact: true }).check();
  const button = page.getByRole('button', { name: /See Emma in (?:a photo|an Image)|Emma.*写真|Emma.*照片|Ver.*Emma|Emma.*foto/i });
  // Also proves same-tick repeated clicks cannot start two generations.
  await button.evaluate(element => { element.click(); element.click(); });
  if (paid) {
    if (retry) await page.getByRole('button', { name: 'Retry', exact: true }).click();
    await page.locator('img[src="https://images.example.test/portrait.svg"]').waitFor({ state: 'attached' });
    assert.equal(requests.filter(request => request.path === '/api/image').length, retry ? 2 : 1);
    assert.equal(billedRequests.size, 1);
    assert.equal(requests.filter(request => request.path === '/api/consume-credit').length, 0);
    assert.equal(credits, 1.85);
    assert.match(requests.find(request => request.path === '/api/image').body.requestId, /^[0-9a-f-]{36}$/i);
  } else {
    const dialog = page.getByRole('dialog');
    await dialog.waitFor();
    const text = await dialog.innerText();
    const photoCounts = { en: /13 photos/, zh: /6 张照片/, ja: /写真13枚/, es: /13 fotos/ };
    assert.match(text, photoCounts[language]);
    const pack = dialog.getByRole('button', { name: /^\$5\.99\s+26 photos$/ });
    if (language === 'en') {
      await pack.click();
      assert.equal(await pack.getAttribute('aria-pressed'), 'true');
      assert.equal(await dialog.locator('input[type="email"]').count(), 0); // No email is needed to pay.
      const checkoutReceived = page.waitForRequest('**/api/create-checkout-session');
      await dialog.getByRole('button', { name: /Buy credits.*\$5\.99/ }).click();
      await checkoutReceived;
      assert.equal(requests.find(request => request.path === '/api/create-checkout-session').body.donatedUnits, 3);
      assert.equal(requests.find(request => request.path === '/api/create-checkout-session').body.email, undefined);
    }
    assert.equal(requests.filter(request => request.path === '/api/image').length, 0);
    await page.screenshot({ path: `${outputDirectory}/photo-packs-${mobile ? 'mobile' : 'desktop'}-${language}.png`, fullPage: false });
  }
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ paid, mobile, language, retry, imageRequests: requests.filter(request => request.path === '/api/image').length, pageErrors: errors.length }));
  await context.close();
}
try {
  await scenario({ paid: false, mobile: false });
  await scenario({ paid: false, mobile: true });
  await scenario({ paid: true, mobile: true });
  await scenario({ paid: true, mobile: true, retry: true });
  for (const language of ['zh', 'ja', 'es']) await scenario({ paid: false, mobile: true, language });
} finally { await browser.close(); }
