import { useEffect, useState } from "react";

import { T } from "../constants.js";
import { useNearViewport } from "../hooks/useNearViewport.js";
import { usePersistentImageSource } from "../hooks/usePersistentImageSource.js";
import { isRemoteImageUrl } from "../imageBlobCache.js";
import { Gift } from "../icons";
import { SECTION_TONES, sectionIconTileStyle } from "../sectionFrame.js";
import { getBundledLoyaltyProgramLogo } from "../loyaltyProgramLogoAssets.js";

interface LoyaltyProgramLogoProps {
  catalogId?: string | null;
  logoUrl: string | null;
  name: string;
}

function getProgramMonogram(name: string) {
  const words = String(name || "Rewards").replace(/[^a-z0-9]+/gi, " ").trim().split(/\s+/).filter(Boolean);
  if (words.length > 1) return `${words[0]?.[0] || ""}${words[1]?.[0] || ""}`.toUpperCase();
  return (words[0] || "R").slice(0, 2).toUpperCase();
}

function LoyaltyLogoFallback({
  name,
  elementRef,
}: {
  name: string;
  elementRef?: (node: HTMLSpanElement | null) => void;
}) {
  return (
    <span
      ref={elementRef}
      data-loyalty-program-logo-fallback={name}
      style={{
        ...sectionIconTileStyle(SECTION_TONES.primary, 30),
        position: "relative",
        overflow: "hidden",
        background: `linear-gradient(145deg, ${T.accent.primary}38, ${T.status.purple}18 58%, ${T.bg.elevated})`,
        border: `1px solid ${T.accent.primary}52`,
        boxShadow: `inset 0 1px 0 rgba(255,255,255,0.16), 0 5px 12px ${T.accent.primary}1F`,
      }}
    >
      <Gift
        aria-hidden="true"
        size={21}
        color={T.accent.primary}
        strokeWidth={1.5}
        style={{ position: "absolute", right: -5, bottom: -5, opacity: 0.16 }}
      />
      <span
        aria-hidden="true"
        style={{
          position: "relative",
          zIndex: 1,
          color: T.text.primary,
          fontFamily: T.font.sans,
          fontSize: 9,
          fontWeight: 950,
          lineHeight: 1,
          letterSpacing: "-0.04em",
          textShadow: "0 1px 3px rgba(0,0,0,0.28)",
        }}
      >
        {getProgramMonogram(name)}
      </span>
    </span>
  );
}

export default function LoyaltyProgramLogo({ catalogId = null, logoUrl, name }: LoyaltyProgramLogoProps) {
  // A bundled logo beats a site-relative one. The catalog may advertise
  // `/img/loyalty-logos/...`, which is served by the marketing site and not by
  // the app: on the native WebView origin that path resolves to nothing, and
  // preferring it over an image already inside the bundle turned eight
  // programs into monograms. A remote https URL still wins, because that is the
  // released logo and it goes through the freshness-checked image cache.
  const bundledLogoUrl = getBundledLoyaltyProgramLogo(catalogId, name);
  const resolvedLogoUrl = isRemoteImageUrl(logoUrl)
    ? logoUrl
    : bundledLogoUrl || logoUrl;
  const remoteLogo = isRemoteImageUrl(resolvedLogoUrl);
  const { nearViewport, ref: nearViewportRef } = useNearViewport({ disabled: !remoteLogo });
  const { src, fallBackToNetwork, markLoaded } = usePersistentImageSource(
    resolvedLogoUrl,
    remoteLogo,
    { deferCold: !nearViewport },
  );
  const [failed, setFailed] = useState(false);

  useEffect(() => setFailed(false), [resolvedLogoUrl]);

  if (!src || failed) {
    return <LoyaltyLogoFallback name={name} elementRef={nearViewportRef} />;
  }

  return (
    <span ref={nearViewportRef} style={{ ...sectionIconTileStyle(SECTION_TONES.primary, 30), overflow: "hidden" }}>
      <img
        data-loyalty-program-logo={name}
        src={src}
        loading="lazy"
        decoding="async"
        alt=""
        aria-hidden="true"
        onError={() => {
          if (!fallBackToNetwork()) setFailed(true);
        }}
        onLoad={markLoaded}
        style={{ width: "100%", height: "100%", objectFit: "contain" }}
      />
    </span>
  );
}
