import { useEffect, useState } from "react";

import { usePersistentImageSource } from "../hooks/usePersistentImageSource.js";
import { Gift } from "../icons";
import { SECTION_TONES, sectionIconTileStyle } from "../sectionFrame.js";

interface LoyaltyProgramLogoProps {
  logoUrl: string | null;
  name: string;
}

export default function LoyaltyProgramLogo({ logoUrl, name }: LoyaltyProgramLogoProps) {
  const { src, fallBackToNetwork } = usePersistentImageSource(logoUrl);
  const [failed, setFailed] = useState(false);

  useEffect(() => setFailed(false), [logoUrl]);

  if (!src || failed) {
    return (
      <span data-loyalty-program-logo-fallback={name} style={sectionIconTileStyle(SECTION_TONES.primary, 30)}>
        <Gift size={16} />
      </span>
    );
  }

  return (
    <span style={{ ...sectionIconTileStyle(SECTION_TONES.primary, 30), overflow: "hidden" }}>
      <img
        data-loyalty-program-logo={name}
        src={src}
        alt=""
        aria-hidden="true"
        onError={() => {
          if (!fallBackToNetwork()) setFailed(true);
        }}
        style={{ width: "100%", height: "100%", objectFit: "contain" }}
      />
    </span>
  );
}
