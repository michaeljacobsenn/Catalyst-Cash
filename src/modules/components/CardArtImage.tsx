import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";

import type { ResolvedCardArt } from "../cardArt/index.js";
import { T } from "../constants.js";
import { useNearViewport } from "../hooks/useNearViewport.js";
import { usePersistentImageSource } from "../hooks/usePersistentImageSource.js";
import { isRemoteImageUrl } from "../imageBlobCache.js";

const loadedCardArtSrcs = new Set<string>();

function getPreferredCardArtSource(art: ResolvedCardArt) {
  if (typeof window === "undefined" || window.devicePixelRatio < 1.5 || !art.srcSet) return art.src;
  const retina = art.srcSet.split(",").map((candidate) => candidate.trim().split(/\s+/)[0]).filter(Boolean).at(-1);
  return retina || art.src;
}

interface CardArtImageProps {
  art: ResolvedCardArt;
  className?: string;
  imageLoading?: "eager" | "lazy";
  onError?: () => void;
  style?: CSSProperties;
}

export default function CardArtImage({
  art,
  className,
  imageLoading = "lazy",
  onError,
  style,
}: CardArtImageProps) {
  const imageRef = useRef<HTMLImageElement | null>(null);
  const preferredFailedRef = useRef(false);
  const fallbackFailedRef = useRef(false);
  const preferredSrc = getPreferredCardArtSource(art);
  const remotePreferredSource = isRemoteImageUrl(preferredSrc);
  const fallbackSrc = remotePreferredSource ? art.fallbackSrc : undefined;
  const { nearViewport, ref: nearViewportRef } = useNearViewport({
    disabled: imageLoading === "eager" || !remotePreferredSource,
  });
  const { src: persistentSrc, decodedSessionReady, fallBackToNetwork, markLoaded } = usePersistentImageSource(
    preferredSrc,
    remotePreferredSource,
    { deferCold: imageLoading === "lazy" && !nearViewport },
  );
  const [loadedSrc, setLoadedSrc] = useState<string | null>(() => (loadedCardArtSrcs.has(preferredSrc) ? preferredSrc : null));
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [failedFallbackSrc, setFailedFallbackSrc] = useState<string | null>(null);
  const imageLoaded = decodedSessionReady || loadedSrc === preferredSrc || loadedCardArtSrcs.has(preferredSrc);
  const imageFailed = failedSrc === preferredSrc;
  const fallbackFailed = Boolean(fallbackSrc && failedFallbackSrc === fallbackSrc);
  const hasUsableFallback = Boolean(fallbackSrc && !fallbackFailed);

  useEffect(() => {
    preferredFailedRef.current = false;
    fallbackFailedRef.current = false;
    setLoadedSrc(loadedCardArtSrcs.has(preferredSrc) ? preferredSrc : null);
    setFailedSrc(null);
    setFailedFallbackSrc(null);
  }, [fallbackSrc, preferredSrc]);

  const markPreferredSourceFailed = () => {
    preferredFailedRef.current = true;
    setFailedSrc(preferredSrc);
    if (!fallbackSrc || fallbackFailedRef.current) onError?.();
  };

  useEffect(() => {
    if (!preferredSrc || !persistentSrc || loadedSrc === preferredSrc || imageFailed) return;
    const image = imageRef.current;
    if (!image || (image.currentSrc || image.src) !== persistentSrc) return;
    if (image.naturalWidth > 0) {
      loadedCardArtSrcs.add(preferredSrc);
      setLoadedSrc(preferredSrc);
      return;
    }
    if (typeof image.decode !== "function") {
      if (image.complete && image.naturalWidth <= 0) {
        if (fallBackToNetwork()) return;
        markPreferredSourceFailed();
      }
      return;
    }
    let cancelled = false;
    image.decode().then(() => {
      if (cancelled || imageRef.current !== image || (image.currentSrc || image.src) !== persistentSrc) return;
      if (image.naturalWidth > 0) {
        loadedCardArtSrcs.add(preferredSrc);
        setLoadedSrc(preferredSrc);
      }
    }).catch(() => {
      if (cancelled || imageRef.current !== image || (image.currentSrc || image.src) !== persistentSrc) return;
      if (image.complete && image.naturalWidth <= 0) {
        if (fallBackToNetwork()) return;
        markPreferredSourceFailed();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [fallBackToNetwork, fallbackFailed, fallbackSrc, imageFailed, loadedSrc, onError, persistentSrc, preferredSrc]);

  if (imageFailed && !hasUsableFallback) return null;

  return (
    <span
      ref={nearViewportRef}
      className={className}
      aria-hidden="true"
      data-card-art-image="true"
      style={{
        position: "relative",
        display: "grid",
        placeItems: "center",
        width: "100%",
        aspectRatio: `${art.aspect}`,
        borderRadius: T.radius.sm,
        border: `1px solid ${T.border.subtle}`,
        background: T.bg.surface,
        boxShadow: "0 10px 24px rgba(0,0,0,0.18)",
        overflow: "hidden",
        ...style,
      }}
    >
      {!imageLoaded && !hasUsableFallback ? (
        <span
          aria-hidden="true"
          style={{
            position: "absolute",
            inset: 0,
            background: `linear-gradient(110deg, ${T.bg.surface} 0%, ${art.accent}18 42%, ${T.bg.elevated} 78%)`,
            backgroundSize: "200% 100%",
            opacity: 0.8,
            animation: "shimmer 1.2s ease-in-out infinite",
          }}
        />
      ) : null}
      {hasUsableFallback ? (
        <img
          data-card-art-local-fallback="true"
          src={fallbackSrc}
          loading={imageLoading}
          decoding="async"
          alt=""
          draggable={false}
          onError={() => {
            fallbackFailedRef.current = true;
            setFailedFallbackSrc(fallbackSrc || null);
            if (preferredFailedRef.current) onError?.();
          }}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            display: "block",
            objectFit: "contain",
            opacity: imageLoaded ? 0 : 1,
            transition: "opacity 0.18s ease",
          }}
        />
      ) : null}
      {!imageFailed ? (
        <img
          ref={imageRef}
          data-card-art-preferred="true"
          src={persistentSrc || undefined}
          loading={imageLoading}
          decoding="async"
          alt=""
          draggable={false}
          onError={() => {
            if (fallBackToNetwork()) return;
            markPreferredSourceFailed();
          }}
          onLoad={() => {
            markLoaded();
            loadedCardArtSrcs.add(preferredSrc);
            setLoadedSrc(preferredSrc);
          }}
          style={{
            position: "relative",
            zIndex: 1,
            width: "100%",
            height: "100%",
            display: "block",
            objectFit: "contain",
            opacity: imageLoaded ? 1 : 0,
            transition: "opacity 0.18s ease",
          }}
        />
      ) : null}
    </span>
  );
}
