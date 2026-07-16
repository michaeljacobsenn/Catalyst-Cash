import { useCallback, useEffect, useRef, useState } from "react";

import { imageBlobCache, isRemoteImageUrl } from "../imageBlobCache.js";

interface PersistentImageState {
  src: string | null;
  objectUrl: string | null;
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
    objectUrl: null,
  }));
  const currentObjectUrl = useRef<string | null>(null);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryAttempt = useRef(0);
  const activeSource = useRef(source);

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

  useEffect(() => {
    let cancelled = false;
    activeSource.current = source;
    retryAttempt.current = 0;
    clearRetryTimer();
    revokeCurrentObjectUrl();
    if (!source || !enabled || !isRemoteImageUrl(source) || !canUseObjectUrls()) {
      setState({ src: source, objectUrl: null });
      return;
    }

    setState({ src: null, objectUrl: null });
    imageBlobCache.load(source).then((blob) => {
      if (cancelled) return;
      const objectUrl = URL.createObjectURL(blob);
      currentObjectUrl.current = objectUrl;
      setState({ src: objectUrl, objectUrl });
    }).catch(() => {
      if (!cancelled) setState({ src: source, objectUrl: null });
    });

    return () => {
      cancelled = true;
      clearRetryTimer();
      revokeCurrentObjectUrl();
    };
  }, [clearRetryTimer, enabled, revokeCurrentObjectUrl, source]);

  const fallBackToNetwork = useCallback(() => {
    if (!source || !enabled || !isRemoteImageUrl(source)) return false;
    if (state.objectUrl) {
      revokeCurrentObjectUrl();
      void imageBlobCache.remove(source);
      setState({ src: source, objectUrl: null });
      return true;
    }
    if (retryTimer.current != null) return true;

    const attemptIndex = retryAttempt.current;
    const delayMs = retryDelaysMs[attemptIndex];
    if (!Number.isFinite(delayMs)) return false;

    retryAttempt.current += 1;
    void imageBlobCache.remove(source);
    setState({ src: null, objectUrl: null });
    retryTimer.current = setTimeout(() => {
      retryTimer.current = null;
      if (activeSource.current !== source) return;
      setState({ src: buildRetrySource(source, attemptIndex + 1), objectUrl: null });
    }, Math.max(0, Number(delayMs)));
    return true;
  }, [enabled, retryDelaysMs, revokeCurrentObjectUrl, source, state.objectUrl]);

  return {
    src: state.src,
    isObjectUrl: Boolean(state.objectUrl),
    fallBackToNetwork,
    retryAttempt: retryAttempt.current,
    retryPending: retryTimer.current != null,
  };
}
