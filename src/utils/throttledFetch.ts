// Queue request starts without polling. Response bodies remain owned by callers.
let queue = Promise.resolve();
function aborted(signal?: AbortSignal | null) { signal?.throwIfAborted(); }
function wait(promise: Promise<void>, signal?: AbortSignal | null) {
  if (!signal) return promise;
  return new Promise<void>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
    if (signal.aborted) abort();
  });
}
async function acquire(signal?: AbortSignal | null) {
  aborted(signal);
  const previous = queue;
  let release = () => {};
  queue = new Promise<void>(resolve => { release = resolve; });
  try { await wait(previous, signal); aborted(signal); }
  catch (error) { void previous.then(release); throw error; }
  return release;
}
function delay(ms: number, signal?: AbortSignal | null) {
  return new Promise<void>((resolve, reject) => {
    aborted(signal);
    const abort = () => { clearTimeout(timer); reject(signal?.reason); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, ms);
    signal?.addEventListener('abort', abort, { once: true });
  });
}
export const throttledFetch = async (input: RequestInfo | URL, init?: RequestInit, maxAttempts = 3): Promise<Response> => {
  for (let attempt = 0; ; attempt++) {
    const release = await acquire(init?.signal);
    let response: Response;
    try { response = await fetch(input, init); } finally { release(); }
    if (response.status !== 429 || attempt >= maxAttempts - 1) return response;
    const hint = response.headers.get('Retry-After');
    let backoff = hint ? Number(hint) * 1000 : NaN;
    if (!Number.isFinite(backoff) && hint) backoff = Date.parse(hint) - Date.now();
    if (!Number.isFinite(backoff)) backoff = 1000 * 3 ** (attempt + 1) + Math.random() * 500;
    await response.body?.cancel();
    await delay(Math.max(0, Math.min(10_000, backoff)), init?.signal);
  }
};
