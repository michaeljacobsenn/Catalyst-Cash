import { useCallback, useEffect, useRef, useState } from "react";

import { imageBlobCache, isRemoteImageUrl } from "../imageBlobCache.js";

interface PersistentImageState {
  src: string | null;
  networkFallback: boolean;
  retryPending: boolean;
}

interface PersistentImageSourceOptions {
  retryDelaysMs?: readonly number[];
}

export const IMAGE_RETRY_DELAYS_MS = [750, 2_000, 5_000] as const;

function canUseObjectUrls() {
  return typeof URL !== "undefined" && typeof URL.createObjectURL === "function" && typeof URL.revokeObjectURL === "function";
}

function buildRetrySource(source: string, attempt: number) {
  try {
    const url = new URL(source);
    url.searchParams.set("cc_image_retry", String(attempt));
    return url.toString();
  } catch {
    const separator = source.includes("?") ? "&" : "?";
    return `${source}${separator}cc_image_retry=${attempt}`;
  }
}

export function usePersistentImageSource(
  source: string | null,
  enabled = true,
  options: PersistentImageSourceOptions = {},
) {
  const retryDelaysMs = options.retryDelaysMs || IMAGE_RETRY_DELAYS_MS;
  const [state, setState] = useState<PersistentImageState>(() => ({
    src: !enabled || !isRemoteImageUrl(source) || !canUseObjectUrls() ? source : null,
    networkFallback: false,
    retryPending: false,
  }));
  const currentObjectUrl = useRef<string | null>(null);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeSource = useRef(source);
  const recoveryRun = useRef(0);
  const recoveryPending = useRef(false);
  const recoveryExhausted = useRef(false);

  const revokeCurrentObjectUrl = useCallback(() => {
    if (!currentObjectUrl.current) return;
    URL.revokeObjectURL(currentObjectUrl.current);
    currentObjectUrl.current = null;
  }, []);

  const clearRetryTimer = useCallback(() => {
    if (retryTimer.current == null) return;
    clearTimeout(retryTimer.current);
    retryTimer.current = null;
  }, []);

  const publishBlob = useCallback((blob: Blob, expectedSource: string, run: number) => {
    if (activeSource.current !== expectedSource || recoveryRun.current !== run) return;
    revokeCurrentObjectUrl();
    const objectUrl = URL.createObjectURL(blob);
    currentObjectUrl.current = objectUrl;
    recoveryPending.current = false;
    recoveryExhausted.current = false;
    setState({ src: objectUrl, networkFallback: false, retryPending: false });
  }, [revokeCurrentObjectUrl]);

  const startRecovery = useCallback(() => {
    if (!source || !enabled || !isRemoteImageUrl(source) || !canUseObjectUrls()) return false;
    if (recoveryExhausted.current) return false;
    if (recoveryPending.current) return true;

    const run = ++recoveryRun.current;
    recoveryPending.current = true;
    clearRetryTimer();
    revokeCurrentObjectUrl();
    setState({ src: null, networkFallback: false, retryPending: true });

    const runAttempt = (attemptIndex: number) => {
      const delayMs = retryDelaysMs[attemptIndex];
      if (!Number.isFinite(delayMs)) {
        recoveryPending.current = false;
        recoveryExhausted.current = true;
        setState({
          src: buildRetrySource(source, retryDelaysMs.length + 1),
          networkFallback: true,
          retryPending: false,
        });
        return;
      }

      retryTimer.current = setTimeout(() => {
        retryTimer.current = null;
        if (activeSource.current !== source || recoveryRun.current !== run) return;
        const requestUrl = buildRetrySource(source, attemptIndex + 1);
        void imageBlobCache.refresh(source, requestUrl).then((blob) => {
          publishBlob(blob, source, run);
        }).catch(() => {
          if (activeSource.current !== source || recoveryRun.current !== run) return;
          runAttempt(attemptIndex + 1);
        });
      }, Math.max(0, Number(delayMs)));
    };

    runAttempt(0);
    return true;
  }, [clearRetryTimer, enabled, publishBlob, retryDelaysMs, revokeCurrentObjectUrl, source]);

  useEffect(() => {
    let cancelled = false;
    activeSource.current = source;
    recoveryPending.current = false;
    recoveryExhausted.current = false;
    const run = ++recoveryRun.current;
    clearRetryTimer();
    revokeCurrentObjectUrl();
    if (!source || !enabled || !isRemoteImageUrl(source) || !canUseObjectUrls()) {
      setState({ src: source, networkFallback: false, retryPending: false });
      return;
    }

    setState({ src: null, networkFallback: false, retryPending: false });
    imageBlobCache.load(source).then((blob) => {
      if (!cancelled) publishBlob(blob, source, run);
    }).catch(() => {
      if (!cancelled && activeSource.current === source) startRecovery();
    });

    return () => {
      cancelled = true;
      recoveryRun.current += 1;
      recoveryPending.current = false;
      clearRetryTimer();
      revokeCurrentObjectUrl();
    };
  }, [clearRetryTimer, enabled, publishBlob, revokeCurrentObjectUrl, source, startRecovery]);

  const fallBackToNetwork = useCallback(() => startRecovery(), [startRecovery]);

  const markLoaded = useCallback(() => {
    recoveryPending.current = false;
    recoveryExhausted.current = false;
    if (!source || !state.networkFallback || !state.src) return;
    void imageBlobCache.refresh(source, state.src).catch(() => {
      // The direct image already rendered. Persistence remains best-effort.
    });
  }, [source, state.networkFallback, state.src]);

  return {
    src: state.src,
    fallBackToNetwork,
    markLoaded,
    retryPending: state.retryPending,
  };
}
