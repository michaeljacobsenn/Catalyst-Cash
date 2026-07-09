import { useCallback, useEffect, useState } from "react";
import type { Card as CardRecord } from "../../types/index.js";
import type { ResolvedCardArt } from "../cardArt/index.js";
import BrandMark from "../components/BrandMark.js";
import CardArtImage from "../components/CardArtImage.js";
import { T } from "../constants.js";

export default function CardArtThumbnail({ art, card }: { art: ResolvedCardArt; card: CardRecord }) {
    const [failedArtPath, setFailedArtPath] = useState<string | null>(null);
    const handleArtError = useCallback(() => {
        setFailedArtPath(art.path);
    }, [art.path]);

    useEffect(() => {
        setFailedArtPath(null);
    }, [art.path]);

    if (failedArtPath === art.path) {
        const issuer = card.issuer || card.institution || card.name;
        return (
            <BrandMark
                identifier={issuer}
                kind="issuer"
                size="sm"
                fallback={issuer}
                style={{
                    width: 44,
                    minWidth: 44,
                    height: 28,
                    minHeight: 28,
                    borderRadius: 6,
                    border: `1px solid ${T.border.subtle}`,
                    background: T.bg.surface,
                    boxShadow: "none",
                    alignSelf: "center",
                }}
            />
        );
    }

    return (
        <CardArtImage
            art={art}
            imageLoading="lazy"
            onError={handleArtError}
            style={{
                width: 44,
                minWidth: 44,
                aspectRatio: "3.375 / 2.125",
                borderRadius: 6,
                border: "none",
                background: "transparent",
                boxShadow: "none",
                alignSelf: "center",
            }}
        />
    );
}
