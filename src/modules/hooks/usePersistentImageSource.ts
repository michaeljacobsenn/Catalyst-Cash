import { useCallback, useEffect, useRef, useState } from "react";

import { imageBlobCache, isRemoteImageUrl } from "../imageBlobCache.js";

interface PersistentImageState {
  src: string | null;
  objectUrl: string | null;
}

function canUseObjectUrls() {
  return typeof URL !== "undefined" && typeof URL.createObjectURL === "function" && typeof URL.revokeObjectURL === "function";
}

export function usePersistentImageSource(source: string | null, enabled = true) {
  const [state, setState] = useState<PersistentImageState>(() => ({
    src: !enabled || !isRemoteImageUrl(source) || !canUseObjectUrls() ? source : null,
    objectUrl: null,
  }));
  const currentObjectUrl = useRef<string | null>(null);

  const revokeCurrentObjectUrl = useCallback(() => {
    if (!currentObjectUrl.current) return;
    URL.revokeObjectURL(currentObjectUrl.current);
    currentObjectUrl.current = null;
  }, []);

  useEffect(() => {
    let cancelled = false;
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
      revokeCurrentObjectUrl();
    };
  }, [enabled, revokeCurrentObjectUrl, source]);

  const fallBackToNetwork = useCallback(() => {
    if (!source || !state.objectUrl) return false;
    revokeCurrentObjectUrl();
    void imageBlobCache.remove(source);
    setState({ src: source, objectUrl: null });
    return true;
  }, [revokeCurrentObjectUrl, source, state.objectUrl]);

  return {
    src: state.src,
    isObjectUrl: Boolean(state.objectUrl),
    fallBackToNetwork,
  };
}
