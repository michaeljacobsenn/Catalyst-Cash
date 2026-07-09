import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";

import type { ResolvedCardArt } from "../cardArt/index.js";
import { T } from "../constants.js";

const loadedCardArtSrcs = new Set<string>();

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
  const [loadedSrc, setLoadedSrc] = useState<string | null>(() => (loadedCardArtSrcs.has(art.src) ? art.src : null));
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const imageLoaded = loadedSrc === art.src || loadedCardArtSrcs.has(art.src);
  const imageFailed = failedSrc === art.src;

  useEffect(() => {
    setLoadedSrc(loadedCardArtSrcs.has(art.src) ? art.src : null);
    setFailedSrc(null);
  }, [art.src]);

  useEffect(() => {
    if (!art.src || loadedSrc === art.src || imageFailed) return;
    const image = imageRef.current;
    if (!image || image.src !== art.src) return;
    if (image.naturalWidth > 0) {
      loadedCardArtSrcs.add(art.src);
      setLoadedSrc(art.src);
      return;
    }
    if (typeof image.decode !== "function") {
      if (image.complete && image.naturalWidth <= 0) {
        setFailedSrc(art.src);
        onError?.();
      }
      return;
    }
    let cancelled = false;
    image.decode().then(() => {
      if (cancelled || imageRef.current !== image || image.src !== art.src) return;
      if (image.naturalWidth > 0) {
        loadedCardArtSrcs.add(art.src);
        setLoadedSrc(art.src);
      }
    }).catch(() => {
      if (cancelled || imageRef.current !== image || image.src !== art.src) return;
      if (image.complete && image.naturalWidth <= 0) {
        setFailedSrc(art.src);
        onError?.();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [art.src, imageFailed, loadedSrc, onError]);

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
        src={art.src}
        srcSet={art.srcSet}
        loading={imageLoading}
        decoding="async"
        alt=""
        draggable={false}
        onError={() => {
          setFailedSrc(art.src);
          onError?.();
        }}
        onLoad={() => {
          loadedCardArtSrcs.add(art.src);
          setLoadedSrc(art.src);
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
