// "The app came back" — foreground, refocus or reconnect.
//
// A verification deadline that only ever fires from a timer is unreliable in
// exactly the case that matters: a phone in a pocket. Background timers are
// throttled or suspended, so a session resumed after hours can hold an image
// whose deadline passed while nothing was running. These events are the signal
// that wall-clock time may have jumped, and they are what makes an elapsed
// deadline noticed rather than merely scheduled.
//
// Kept structurally ignorant of the image cache, like the replacement bus, so
// there is no import cycle and the listener surface is small enough to reason
// about on its own.

type ResumeListener = () => void;

const listeners = new Set<ResumeListener>();
let detach: (() => void) | null = null;

function emit() {
  // Copied first: a listener may unsubscribe itself while being notified.
  for (const listener of Array.from(listeners)) {
    try {
      listener();
    } catch {
      // One consumer throwing must not stop the others from being told.
    }
  }
}

function attachPlatformListeners() {
  if (detach || typeof window === "undefined" || typeof window.addEventListener !== "function") return;
  const onVisible = () => {
    if (typeof document === "undefined" || document.visibilityState === "visible") emit();
  };
  window.addEventListener("focus", onVisible);
  window.addEventListener("online", emit);
  if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
    document.addEventListener("visibilitychange", onVisible);
  }
  detach = () => {
    window.removeEventListener("focus", onVisible);
    window.removeEventListener("online", emit);
    if (typeof document !== "undefined" && typeof document.removeEventListener === "function") {
      document.removeEventListener("visibilitychange", onVisible);
    }
  };
}

/**
 * Subscribe for as long as something is worth rechecking. Returns an
 * unsubscribe function; the platform listeners are attached with the first
 * subscriber and removed with the last, so an idle app holds none.
 */
export function subscribeImageResume(listener: ResumeListener) {
  listeners.add(listener);
  attachPlatformListeners();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && detach) {
      detach();
      detach = null;
    }
  };
}

export function __emitImageResumeForTests() {
  emit();
}

export function __getImageResumeListenerCountForTests() {
  return listeners.size;
}
