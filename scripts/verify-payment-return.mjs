import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import fs from 'node:fs';
const browser = await chromium.launch({ headless: true });
const base = process.env.BABYSIM_TEST_URL || 'http://127.0.0.1:5174';
fs.mkdirSync('/tmp/babysim-browser-checks', { recursive: true });
const anonId = 'anon_00000000-0000-4000-8000-000000000001';
const sessionId = 'cs_test_browser_confirmation';
async function returnPage(language, state, recover = false) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: language });
  await context.addInitScript(({ language, anonId }) => {
    localStorage.setItem('i18nextLng', language);
    localStorage.setItem('baby-simulator-anon-id', anonId);
  }, { language, anonId });
  const page = await context.newPage();
  let checks = 0;
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/**', async route => {
    if (new URL(route.request().url()).pathname !== '/api/checkout-status') return route.fulfill({ json: { success: true } });
    checks++;
    assert.equal(route.request().postDataJSON().sessionId, sessionId);
    if (recover && checks === 1) return route.fulfill({ status: 503, json: { error: 'purchase_fulfillment_pending' } });
    return route.fulfill({ json: state === 'paid' ? { status: 'paid', creditsAdded: 2, remainingCredits: 2 } : { status: state } });
  });
  await page.goto(`${base}/payment/success?session_id=${sessionId}`);
  if (state === 'paid') {
    await page.getByTestId('CheckCircleIcon').waitFor();
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('payment-store')).state.credits), 2);
  } else {
    await page.getByRole('alert').waitFor();
    assert.equal(await page.getByTestId('CheckCircleIcon').count(), 0);
  }
  await page.screenshot({ path: `/tmp/babysim-browser-checks/payment-return-${language}-${state}${recover ? '-recovered' : ''}.png` });
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ scenario: 'payment-return', language, state, recover, checks, pageErrors: errors.length }));
  await context.close();
}
async function embeddedCheckout() {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addInitScript(({ anonId }) => {
    if (location.protocol === 'about:') return;
    localStorage.setItem('i18nextLng', 'en');
    localStorage.setItem('baby-simulator-anon-id', anonId);
    localStorage.setItem('payment-store', JSON.stringify({ version: 0, state: { anonId, kidId: 'child-one', credits: 0, email: '', creditsLastFetched: 0 } }));
    window.Stripe = () => ({ initEmbeddedCheckout: async ({ onComplete }) => {
      window.testStripeInitializations = (window.testStripeInitializations || 0) + 1;
      let button;
      return { mount(element) {
        button = document.createElement('button'); button.textContent = 'Finish test payment';
        button.onclick = async () => { await window.finishTestPayment(); onComplete(); };
        element.append(button);
      }, unmount() { button?.remove(); }, destroy() { button?.remove(); } };
    } });
  }, { anonId });
  const page = await context.newPage();
  let paid = false, confirmations = 0;
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.exposeFunction('finishTestPayment', () => { paid = true; });
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    let json = { success: true, verified: false };
    if (path === '/api/credits') json = { credits: paid ? 2 : 0 };
    if (path === '/api/create-checkout-session') json = { success: true, sessionId, clientSecret: 'cs_test_browser_secret_value' };
    if (path === '/api/checkout-status') {
      confirmations++;
      json = paid ? { status: 'paid', creditsAdded: 2, remainingCredits: 2 } : { status: 'open' };
    }
    await route.fulfill({ json });
  });
  await page.goto(`${base}/test/payment`);
  await page.getByLabel('Paywall Test', { exact: true }).check();
  await page.getByRole('button', { name: /See Emma in a photo/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('input[type="email"]').fill('player@example.test');
  await dialog.getByRole('button', { name: /Buy credits.*2.99/ }).click();
  await page.getByRole('button', { name: 'Finish test payment' }).waitFor();
  // A Stripe-looking message is not proof of payment, even from an approved origin.
  await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', { origin: 'https://checkout.stripe.com.attacker.example', data: { type: 'stripe-session', state: 'complete' } })));
  assert.equal(confirmations, 0);
  await page.getByRole('button', { name: 'Finish test payment' }).click();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(confirmations, 1);
  assert.equal(await page.evaluate(() => window.testStripeInitializations), 1);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('payment-store')).state.credits), 2);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ scenario: 'embedded-checkout', confirmations, pageErrors: errors.length }));
  await context.close();
}
async function hostedCheckout(complete) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addInitScript(({ anonId }) => {
    if (location.protocol === 'about:') return;
    localStorage.setItem('i18nextLng', 'zh');
    localStorage.setItem('baby-simulator-anon-id', anonId);
    if (!localStorage.getItem('payment-store')) localStorage.setItem('payment-store', JSON.stringify({ version: 0, state: { anonId, kidId: 'child-one', credits: 0, email: '', creditsLastFetched: 0 } }));
  }, { anonId });
  let paid = false, confirmations = 0;
  const errors = [];
  context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
  await context.route(`${base}/__test-hosted-checkout`, route => route.fulfill({ contentType: 'text/html', body: '<h1>Local hosted checkout</h1>' }));
  await context.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    let json = { success: true, verified: false };
    if (path === '/api/credits') json = { credits: paid ? 1 : 0 };
    if (path === '/api/create-checkout-session') {
      const body = route.request().postDataJSON();
      assert.equal(body.lang, 'zh'); assert.equal(body.embedded, false);
      json = { success: true, sessionId, url: `${base}/__test-hosted-checkout` };
    }
    if (path === '/api/checkout-status') {
      confirmations++;
      json = paid ? { status: 'paid', creditsAdded: 1, remainingCredits: 1 } : { status: 'open' };
    }
    await route.fulfill({ json });
  });
  const page = await context.newPage();
  await page.goto(`${base}/test/payment`);
  await page.getByLabel('Paywall Test', { exact: true }).check();
  await page.getByRole('button', { name: /生成Emma的照片/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('input[type="email"]').fill('player@example.test');
  const [popup] = await Promise.all([context.waitForEvent('page'),
    dialog.getByRole('button', { name: /购买积分.*9\.9/ }).click()]);
  await popup.getByRole('heading', { name: 'Local hosted checkout' }).waitFor();
  // A same-origin message from another window cannot complete this checkout.
  await page.evaluate(sessionId => window.dispatchEvent(new MessageEvent('message', { origin: window.location.origin, source: window, data: { type: 'babysim-checkout-complete', sessionId } })), sessionId);
  assert.equal(confirmations, 0);
  if (complete) {
    paid = true;
    await popup.goto(`${base}/payment/success?session_id=${sessionId}`);
    await dialog.waitFor({ state: 'hidden' });
    assert.ok(confirmations >= 2); // The return window and the original app both verify.
  } else {
    await popup.close();
    await dialog.getByText('本次支付尚未完成，积分没有变化。').waitFor();
    assert.equal(confirmations, 1); assert.equal(await dialog.isVisible(), true);
  }
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('payment-store')).state.credits), complete ? 1 : 0);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ scenario: 'hosted-checkout', complete, confirmations, pageErrors: errors.length }));
  await context.close();
}
try {
  for (const language of ['en', 'zh', 'ja', 'es']) await returnPage(language, 'paid');
  await returnPage('en', 'open');
  await returnPage('en', 'expired');
  await returnPage('en', 'paid', true);
  await embeddedCheckout();
  await hostedCheckout(false);
  await hostedCheckout(true);
} finally { await browser.close(); }
