// Notification for images replaced after a consumer already adopted them.
//
// The session cache owns the decoded object URL every consumer renders, and a
// consumer learns about its entry once, when its initial load resolves. That is
// fine until a stable-URL logo passes its verification deadline and is replaced:
// without a notification the durable cache and the session entry can both be
// current while the visible image is still the stale one.
//
// Kept in its own module so the session cache stays within its size budget and
// so the subscription surface is small enough to reason about on its own.

// The bus does not care what an entry is; the session cache owns that shape and
// the consumer casts it back. Keeping the bus structurally ignorant avoids an
// import cycle between the cache and the hook.
type Listener = (entry: unknown) => void;

const listenersByKey = new Map<string, Set<Listener>>();

/** Subscribe while a consumer is mounted. Returns an unsubscribe function. */
export function subscribeSessionImageReplacement<T>(key: string, listener: (entry: T) => void) {
  const boxed = ((entry: unknown) => listener(entry as T)) as Listener;
  let listeners = listenersByKey.get(key);
  if (!listeners) {
    listeners = new Set();
    listenersByKey.set(key, listeners);
  }
  listeners.add(boxed);
  return () => {
    listeners?.delete(boxed);
    if (listeners && listeners.size === 0) listenersByKey.delete(key);
  };
}

export function notifySessionImageReplacement<T>(key: string, entry: T) {
  for (const listener of listenersByKey.get(key) || []) {
    try {
      listener(entry);
    } catch {
      // One consumer throwing must not stop the others from seeing the change.
    }
  }
}

export function __resetSessionImageReplacementListenersForTests() {
  listenersByKey.clear();
}
