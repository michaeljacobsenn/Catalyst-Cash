import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { isRemoteImageUrl } from "../imageBlobCache.js";
import { canUseObjectUrls } from "./persistentImageDecoding.js";
import { trackSessionFreshness } from "./persistentImageFreshnessCoordinator.js";
import { subscribeSessionImageReplacement } from "./persistentImageReplacementBus.js";
import {
  acquireSessionImageEntry,
  addSessionInterest,
  canonicalizeSessionImageKey,
  forgetDirectSessionImageSource,
  getCurrentSessionImageEntry,
  getDirectSessionImageSource,
  getSessionImageKeyState,
  IMAGE_RETRY_DELAYS_MS,
  markSessionImageFailure,
  peekCurrentSessionImageEntry,
  peekDirectSessionImageSource,
  releaseSessionImageEntry,
  rememberDirectSessionImageSource,
  requestInitialSessionImage,
  requestSessionRecovery,
  type SessionImageEntry,
} from "./persistentImageSessionCache.js";

export {
  __getDirectSessionImageSourceCountForTests,
  __getSessionImageAccessStateForTests,
  __getSessionImageCacheSnapshotForTests,
  __getSessionImageKeyStateCountForTests,
  __resetSessionImageSourcesForTests,
  __setSessionImageBlobDecoderForTests,
  canonicalizeSessionImageKey,
  DEFAULT_DIRECT_SESSION_IMAGE_CACHE_MAX_ENTRIES,
  DEFAULT_RETIRED_SESSION_IMAGE_CACHE_MAX_BYTES,
  DEFAULT_RETIRED_SESSION_IMAGE_CACHE_MAX_ENTRIES,
  DEFAULT_SESSION_IMAGE_CACHE_MAX_BYTES,
  DEFAULT_SESSION_IMAGE_CACHE_MAX_ENTRIES,
  IMAGE_RETRY_DELAYS_MS,
} from "./persistentImageSessionCache.js";

interface PersistentImageState {
  source: string | null;
  src: string | null;
  networkFallback: boolean;
  retryPending: boolean;
  entry: SessionImageEntry | null;
}

interface PersistentImageSourceOptions {
  retryDelaysMs?: readonly number[];
  deferCold?: boolean;
}

export function usePersistentImageSource(
  source: string | null,
  enabled = true,
  options: PersistentImageSourceOptions = {},
) {
  const retryDelaysMs = options.retryDelaysMs || IMAGE_RETRY_DELAYS_MS;
  const deferCold = Boolean(options.deferCold);
  const committedSource = useRef<string | null>(null);
  const operationRun = useRef(0);
  const activeLease = useRef<SessionImageEntry | null>(null);
  const recoveryExhausted = useRef(false);
  const previousLayoutIdentity = useRef<string | null>(null);

  const persistentRemote = Boolean(source && enabled && isRemoteImageUrl(source) && canUseObjectUrls());
  const sessionKey = persistentRemote && source ? canonicalizeSessionImageKey(source) : null;
  const layoutIdentity = persistentRemote ? `remote:${sessionKey}` : `direct:${source || ""}`;
  const availableEntry = sessionKey ? peekCurrentSessionImageEntry(sessionKey) : null;
  const renderDirectSource = sessionKey && source && !availableEntry
    ? peekDirectSessionImageSource(sessionKey, source)
    : null;
  const [state, setState] = useState<PersistentImageState>(() => ({
    source,
    src: availableEntry?.objectUrl || renderDirectSource || (persistentRemote ? null : source),
    networkFallback: false,
    retryPending: false,
    entry: availableEntry,
  }));
  const renderEntry = state.source === source ? state.entry : availableEntry;

  const releaseActiveLease = useCallback(() => {
    releaseSessionImageEntry(activeLease.current);
    activeLease.current = null;
  }, []);

  const adoptSessionEntry = useCallback((entry: SessionImageEntry, expectedSource: string) => {
    if (activeLease.current === entry) {
      recoveryExhausted.current = false;
      setState((current) => current.source === expectedSource
        && current.src === entry.objectUrl
        && current.entry === entry
        && !current.networkFallback
        && !current.retryPending
        ? current
        : { source: expectedSource, src: entry.objectUrl, networkFallback: false, retryPending: false, entry });
      return true;
    }
    const lease = acquireSessionImageEntry(entry);
    if (!lease) return false;
    const previous = activeLease.current;
    activeLease.current = lease;
    if (previous) releaseSessionImageEntry(previous);
    recoveryExhausted.current = false;
    setState({ source: expectedSource, src: lease.objectUrl, networkFallback: false, retryPending: false, entry: lease });
    return true;
  }, []);

  useLayoutEffect(() => {
    committedSource.current = source;
    const identityChanged = previousLayoutIdentity.current !== layoutIdentity;
    if (identityChanged) {
      previousLayoutIdentity.current = layoutIdentity;
      operationRun.current += 1;
      recoveryExhausted.current = false;
    }

    if (!persistentRemote || !source || !sessionKey) {
      if (!identityChanged) return;
      releaseActiveLease();
      setState((current) => current.source === source
        && current.src === source
        && !current.networkFallback
        && !current.retryPending
        && !current.entry
        ? current
        : { source, src: source, networkFallback: false, retryPending: false, entry: null });
      return;
    }

    if (renderEntry && adoptSessionEntry(renderEntry, source)) return;
    if (!identityChanged) return;

    releaseActiveLease();
    const directSource = getDirectSessionImageSource(sessionKey, source);
    recoveryExhausted.current = Boolean(directSource);
    setState((current) => current.source === source
      && current.src === directSource
      && !current.networkFallback
      && !current.retryPending
      && !current.entry
      ? current
      : { source, src: directSource, networkFallback: false, retryPending: false, entry: null });
  }, [adoptSessionEntry, layoutIdentity, persistentRemote, releaseActiveLease, renderEntry, sessionKey, source]);

  useLayoutEffect(() => () => {
    committedSource.current = null;
    operationRun.current += 1;
    releaseActiveLease();
  }, [releaseActiveLease]);

  const startRecovery = useCallback((expectedSource: string, key: string) => {
    const run = ++operationRun.current;
    setState({ source: expectedSource, src: null, networkFallback: false, retryPending: true, entry: null });
    void requestSessionRecovery(key, expectedSource, retryDelaysMs).then((entry) => {
      if (committedSource.current !== expectedSource || operationRun.current !== run) return;
      if (entry && adoptSessionEntry(entry, expectedSource)) return;
      recoveryExhausted.current = true;
      setState({ source: expectedSource, src: expectedSource, networkFallback: true, retryPending: false, entry: null });
    }).catch(() => {
      if (committedSource.current !== expectedSource || operationRun.current !== run) return;
      recoveryExhausted.current = true;
      setState({ source: expectedSource, src: expectedSource, networkFallback: true, retryPending: false, entry: null });
    });
  }, [adoptSessionEntry, retryDelaysMs]);

  useEffect(() => {
    const run = ++operationRun.current;
    if (!persistentRemote || !source || !sessionKey) return;

    const releaseInterest = addSessionInterest(sessionKey);
    // A logo can be replaced after this consumer has already adopted an entry,
    // when its verification deadline passes. Adopting the replacement here is
    // what makes freshness visible rather than merely durable.
    const unsubscribeReplacement = subscribeSessionImageReplacement<SessionImageEntry>(sessionKey, (entry) => {
      if (committedSource.current !== source || operationRun.current !== run) return;
      adoptSessionEntry(entry, source);
    });
    const releaseSubscriptions = () => {
      unsubscribeReplacement();
      releaseInterest();
    };
    const existing = getCurrentSessionImageEntry(sessionKey);
    if (existing && adoptSessionEntry(existing, source)) {
      // A warm session entry is the case the initial load never revisits: it
      // was decoded earlier in this session and adopted here without anyone
      // asking how old the bytes are.
      void trackSessionFreshness(sessionKey, source);
      return () => {
        releaseSubscriptions();
        operationRun.current += 1;
      };
    }

    const directSource = getDirectSessionImageSource(sessionKey, source);
    if (directSource) {
      recoveryExhausted.current = true;
      setState({ source, src: directSource, networkFallback: false, retryPending: false, entry: null });
      return () => {
        releaseSubscriptions();
        operationRun.current += 1;
      };
    }

    if (deferCold) {
      setState({ source, src: null, networkFallback: false, retryPending: false, entry: null });
      return () => {
        releaseSubscriptions();
        operationRun.current += 1;
      };
    }

    setState({ source, src: null, networkFallback: false, retryPending: false, entry: null });
    const load = getSessionImageKeyState(sessionKey).recoveryRequired
      ? requestSessionRecovery(sessionKey, source, retryDelaysMs)
      : requestInitialSessionImage(sessionKey, source);
    // Tracked after the load is in flight so the deadline check waits for it
    // rather than replacing an entry no consumer has adopted yet.
    void trackSessionFreshness(sessionKey, source);
    void load.then((entry) => {
      if (committedSource.current !== source || operationRun.current !== run) return;
      if (entry && adoptSessionEntry(entry, source)) return;
      if (getSessionImageKeyState(sessionKey).recoveryRequired) startRecovery(source, sessionKey);
      else setState({ source, src: source, networkFallback: true, retryPending: false, entry: null });
    }).catch(() => {
      if (committedSource.current !== source || operationRun.current !== run) return;
      const failure = markSessionImageFailure(sessionKey, null);
      if (failure.current && adoptSessionEntry(failure.current, source)) return;
      startRecovery(source, sessionKey);
    });

    return () => {
      releaseSubscriptions();
      operationRun.current += 1;
    };
  }, [adoptSessionEntry, deferCold, persistentRemote, retryDelaysMs, sessionKey, source, startRecovery]);

  const fallBackToNetwork = useCallback(() => {
    if (!source || !enabled || !isRemoteImageUrl(source) || !canUseObjectUrls()) return false;
    const key = canonicalizeSessionImageKey(source);
    const knownDirectSource = getDirectSessionImageSource(key, source);
    if (knownDirectSource) forgetDirectSessionImageSource(key);
    if (recoveryExhausted.current) return false;
    const failure = markSessionImageFailure(key, renderEntry || activeLease.current);
    releaseActiveLease();
    if (failure.current && adoptSessionEntry(failure.current, source)) return true;
    startRecovery(source, key);
    return true;
  }, [adoptSessionEntry, enabled, releaseActiveLease, renderEntry, source, startRecovery]);

  const markLoaded = useCallback(() => {
    if (!source) return;
    const key = canonicalizeSessionImageKey(source);
    setState((current) => {
      if (current.source !== source || !current.networkFallback || current.src !== source) return current;
      rememberDirectSessionImageSource(key, source);
      return { ...current, networkFallback: false, retryPending: false };
    });
  }, [source]);

  const visibleSrc = !persistentRemote
    ? source
    : renderEntry?.objectUrl
      || renderDirectSource
      || (state.source === source ? state.src : null);

  return {
    src: visibleSrc,
    decodedSessionReady: Boolean(renderEntry && visibleSrc === renderEntry.objectUrl),
    fallBackToNetwork,
    markLoaded,
    retryPending: state.source === source && state.retryPending,
  };
}
