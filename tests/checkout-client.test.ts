import test from 'node:test';
import assert from 'node:assert/strict';
import { acquireEmbeddedCheckout } from '../src/services/embeddedCheckoutManager';
import { waitForCheckout } from '../src/services/checkoutConfirmation';
import { ApiError } from '../src/services/apiClient';

test('StrictMode shares Stripe initialization and a different checkout destroys the old instance', async () => {
  let initializations = 0, destroyed = 0, mounted = 0, success = 0;
  let stripeComplete: () => void = () => {};
  const initialize = async (onComplete: () => void) => {
    initializations++;
    stripeComplete = onComplete;
    return { mount: () => { mounted++; }, unmount: () => {}, destroy: () => { destroyed++; } };
  };
  const element = {} as HTMLElement;
  const first = acquireEmbeddedCheckout('session-one', initialize, () => { success += 100; });
  const mountingFirst = first.mount(element);
  first.release();
  const remount = acquireEmbeddedCheckout('session-one', initialize, () => { success++; });
  await Promise.all([mountingFirst, remount.mount(element)]);
  assert.equal(initializations, 1); assert.equal(mounted, 1);
  stripeComplete(); assert.equal(success, 1);
  const previousComplete = stripeComplete;
  const next = acquireEmbeddedCheckout('session-two', initialize, () => { success += 10; });
  await next.mount(element);
  previousComplete(); assert.equal(success, 1);
  stripeComplete(); assert.equal(success, 11);
  assert.equal(initializations, 2); assert.equal(destroyed, 1);
  remount.release(); next.release();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(destroyed, 2);
});

test('confirmation only accepts the server result and aborts cleanly', async () => {
  const controller = new AbortController();
  assert.deepEqual(await waitForCheckout(async () => ({ status: 'open' }), controller.signal), { status: 'open' });
  assert.deepEqual(await waitForCheckout(async () => ({ status: 'processing' }), controller.signal, 0), { status: 'processing' });
  await assert.rejects(waitForCheckout(async () => { throw new ApiError(404, 'checkout_not_found'); }, controller.signal), /checkout_not_found/);
  controller.abort();
  let called = false;
  await assert.rejects(waitForCheckout(async () => { called = true; return { status: 'paid', creditsAdded: 2, remainingCredits: 2 }; }, controller.signal));
  assert.equal(called, false);
});
