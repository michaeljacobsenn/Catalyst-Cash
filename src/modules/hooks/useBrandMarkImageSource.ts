import { useEffect, useRef, useState } from "react";

import { isRemoteImageUrl } from "../imageBlobCache.js";
import { useNearViewport } from "./useNearViewport.js";
import { usePersistentImageSource } from "./usePersistentImageSource.js";

// Brand image sources that have decoded at least once this session. Kept at module
// scope so a remounted mark can show a known-good source immediately instead of
// flashing its placeholder again.
const loadedBrandImageSrcs = new Set<string>();

export function __resetLoadedBrandImageSrcsForTests() {
  loadedBrandImageSrcs.clear();
}

export interface BrandMarkImageSourceOptions {
  /** A merchant with an official vector icon never resolves a raster source. */
  hasOfficialIcon: boolean;
  /** Institution, issuer and asset marks prefer the backend asset over the bundled one. */
  preferBackendBrandAsset: boolean;
  bundledSrc: string | null;
  backendBrandAssetSrc: string | null;
  /** Changing identity resets the failure and loaded state. */
  normalizedIdentifier: string;
  /** Institution and issuer marks lease a persistent session blob. */
  persistableKind: boolean;
  imageLoading: "eager" | "lazy";
}

/**
 * Resolves which brand image a mark should request, and how.
 *
 * Owns the whole remote-source lifecycle: bundled and backend fallback order,
 * near-viewport deferral for lazy marks, the persistent session lease, decode
 * confirmation, and the network fallback that a failed lease falls back to.
 * BrandMark itself keeps only glyph, theme and layout concerns.
 */
export function useBrandMarkImageSource({
  hasOfficialIcon,
  preferBackendBrandAsset,
  bundledSrc,
  backendBrandAssetSrc,
  normalizedIdentifier,
  persistableKind,
  imageLoading,
}: BrandMarkImageSourceOptions) {
  const [failedBundled, setFailedBundled] = useState(false);
  const [failedBackendBrandAsset, setFailedBackendBrandAsset] = useState(false);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    setFailedBundled(false);
    setFailedBackendBrandAsset(false);
    setLoadedSrc(null);
  }, [bundledSrc, backendBrandAssetSrc, normalizedIdentifier]);

  const src = !hasOfficialIcon && preferBackendBrandAsset && backendBrandAssetSrc && !failedBackendBrandAsset
    ? backendBrandAssetSrc
    : !hasOfficialIcon && bundledSrc && !failedBundled
    ? bundledSrc
    : !hasOfficialIcon && backendBrandAssetSrc && !failedBackendBrandAsset
    ? backendBrandAssetSrc
    : null;
  const remoteImage = Boolean(src && isRemoteImageUrl(src));
  const shouldPersistRemoteImage = Boolean(remoteImage && persistableKind);
  const { nearViewport, ref: nearViewportRef } = useNearViewport({
    disabled: imageLoading === "eager" || !remoteImage,
  });
  const persistentSource = usePersistentImageSource(src, shouldPersistRemoteImage, {
    deferCold: imageLoading === "lazy" && !nearViewport,
  });
  const renderedSrc = imageLoading === "lazy"
    && !nearViewport
    && remoteImage
    && !loadedBrandImageSrcs.has(src || "")
    ? null
    : persistentSource.src;
  const imageLoaded = Boolean(
    src && renderedSrc && (persistentSource.decodedSessionReady || loadedSrc === src || loadedBrandImageSrcs.has(src)),
  );

  const markImageSourceFailed = (failedSrc: string | null) => {
    if (!failedSrc) return;
    if (failedSrc === bundledSrc) setFailedBundled(true);
    else if (failedSrc === backendBrandAssetSrc) setFailedBackendBrandAsset(true);
  };
  const markImageSourceLoaded = (loadedImageSrc: string | null) => {
    if (!loadedImageSrc) return;
    loadedBrandImageSrcs.add(loadedImageSrc);
    setLoadedSrc(loadedImageSrc);
  };

  useEffect(() => {
    if (!src || !renderedSrc || loadedSrc === src) return;
    const image = imageRef.current;
    if (!image || (image.currentSrc || image.src) !== renderedSrc) return;
    if (image.naturalWidth > 0) {
      markImageSourceLoaded(src);
      return;
    }
    if (typeof image.decode !== "function") {
      if (image.complete) {
        if (persistentSource.fallBackToNetwork()) return;
        markImageSourceFailed(src);
      }
      return;
    }
    let cancelled = false;
    image.decode().then(() => {
      if (cancelled || imageRef.current !== image || (image.currentSrc || image.src) !== renderedSrc) return;
      if (image.naturalWidth > 0) markImageSourceLoaded(src);
    }).catch(() => {
      if (cancelled || imageRef.current !== image || (image.currentSrc || image.src) !== renderedSrc) return;
      if (image.complete && image.naturalWidth <= 0) {
        if (persistentSource.fallBackToNetwork()) return;
        markImageSourceFailed(src);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [backendBrandAssetSrc, bundledSrc, loadedSrc, renderedSrc, src]);

  const handleImageError = () => {
    if (persistentSource.fallBackToNetwork()) return;
    markImageSourceFailed(src);
  };
  const handleImageLoad = () => {
    persistentSource.markLoaded();
    markImageSourceLoaded(src);
  };

  return {
    src,
    renderedSrc,
    imageLoaded,
    imageRef,
    nearViewportRef,
    handleImageError,
    handleImageLoad,
  };
}
