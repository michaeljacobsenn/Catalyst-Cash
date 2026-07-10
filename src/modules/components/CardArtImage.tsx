import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";

import type { ResolvedCardArt } from "../cardArt/index.js";
import { T } from "../constants.js";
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
  const preferredSrc = getPreferredCardArtSource(art);
  const { src: persistentSrc, fallBackToNetwork } = usePersistentImageSource(preferredSrc, isRemoteImageUrl(preferredSrc));
  const [loadedSrc, setLoadedSrc] = useState<string | null>(() => (loadedCardArtSrcs.has(preferredSrc) ? preferredSrc : null));
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const imageLoaded = loadedSrc === preferredSrc || loadedCardArtSrcs.has(preferredSrc);
  const imageFailed = failedSrc === preferredSrc;

  useEffect(() => {
    setLoadedSrc(loadedCardArtSrcs.has(preferredSrc) ? preferredSrc : null);
    setFailedSrc(null);
  }, [preferredSrc]);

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
        setFailedSrc(preferredSrc);
        onError?.();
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
        setFailedSrc(preferredSrc);
        onError?.();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [fallBackToNetwork, imageFailed, loadedSrc, onError, persistentSrc, preferredSrc]);

  if (imageFailed) return null;

  return (
    <span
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
      {!imageLoaded ? (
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
      <img
        ref={imageRef}
        src={persistentSrc || undefined}
        loading={imageLoading}
        decoding="async"
        alt=""
        draggable={false}
        onError={() => {
          if (fallBackToNetwork()) return;
          setFailedSrc(preferredSrc);
          onError?.();
        }}
        onLoad={() => {
          loadedCardArtSrcs.add(preferredSrc);
          setLoadedSrc(preferredSrc);
        }}
        style={{
          width: "100%",
          height: "100%",
          display: "block",
          objectFit: "contain",
          opacity: imageLoaded ? 1 : 0,
          transition: "opacity 0.18s ease",
        }}
      />
    </span>
  );
}
