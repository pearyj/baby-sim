import { ApiError, type CheckoutConfirmation } from './apiClient';

function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
    signal.addEventListener('abort', abort, { once: true });
  });
}

// Stripe callbacks and return URLs start verification; neither proves a payment.
export async function waitForCheckout(
  check: (signal: AbortSignal) => Promise<CheckoutConfirmation>,
  signal: AbortSignal,
  timeoutMs = 60_000,
): Promise<CheckoutConfirmation> {
  const deadline = Date.now() + timeoutMs;
  let lastStatus: CheckoutConfirmation | undefined;
  let lastError: unknown;
  do {
    signal.throwIfAborted();
    try {
      const result = await check(AbortSignal.any([signal, AbortSignal.timeout(12_000)]));
      signal.throwIfAborted();
      if (result.status !== 'processing') return result;
      lastStatus = result;
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 429) throw error;
      lastError = error;
    }
    if (Date.now() >= deadline) break;
    await pause(Math.min(3_000, deadline - Date.now()), signal);
  } while (Date.now() < deadline);
  if (lastStatus) return lastStatus;
  throw lastError || new Error('checkout_unavailable');
}
