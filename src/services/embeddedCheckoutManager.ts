import type { StripeEmbeddedCheckout } from '@stripe/stripe-js';

type Entry = {
  secret: string;
  users: Set<() => void>;
  promise: Promise<StripeEmbeddedCheckout>;
  destroyPromise?: Promise<void>;
  mountedBy?: symbol;
};
let current: Entry | undefined;

function destroy(entry: Entry) {
  entry.destroyPromise ??= entry.promise.then(instance => instance.destroy(), () => {});
  return entry.destroyPromise;
}

// Stripe permits one instance per page. A synchronous StrictMode remount shares
// its pending initialization; changing sessions destroys the previous instance.
export function acquireEmbeddedCheckout(
  secret: string,
  initialize: (onComplete: () => void) => Promise<StripeEmbeddedCheckout>,
  onComplete: () => void,
) {
  if (!current || current.secret !== secret || current.destroyPromise) {
    const previous = current;
    const next = { secret, users: new Set<() => void>() } as Entry;
    next.promise = (previous ? destroy(previous) : Promise.resolve()).then(() => initialize(() => {
      if (current === next && !next.destroyPromise) for (const callback of next.users) callback();
    }));
    current = next;
  }
  const entry = current;
  const token = Symbol();
  const notify = () => onComplete();
  entry.users.add(notify);
  let released = false;
  return {
    async mount(element: HTMLElement) {
      const instance = await entry.promise;
      if (released || current !== entry || entry.destroyPromise) return;
      if (entry.mountedBy) instance.unmount();
      instance.mount(element);
      entry.mountedBy = token;
    },
    release() {
      if (released) return;
      released = true;
      entry.users.delete(notify);
      if (entry.mountedBy === token) {
        entry.mountedBy = undefined;
        void entry.promise.then(instance => instance.unmount(), () => {});
      }
      queueMicrotask(() => {
        if (!entry.users.size) {
          void destroy(entry);
          if (current === entry) current = undefined;
        }
      });
    },
  };
}
