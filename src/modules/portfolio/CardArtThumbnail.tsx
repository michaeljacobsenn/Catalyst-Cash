import { useCallback, useEffect, useState } from "react";
import type { Card as CardRecord } from "../../types/index.js";
import type { ResolvedCardArt } from "../cardArt/index.js";
import CardArtImage from "../components/CardArtImage.js";
import { T } from "../constants.js";
import { getRewardCardSurfaceTheme, hexToRgba } from "../RewardCardVisual.js";

function getIssuerMonogram(value: string) {
    const words = String(value || "Card").replace(/[^a-z0-9]+/gi, " ").trim().split(/\s+/).filter(Boolean);
    if (words.length > 1) return `${words[0]?.[0] || ""}${words[1]?.[0] || ""}`.toUpperCase();
    return (words[0] || "C").slice(0, 2).toUpperCase();
}

function CardArtFallback({ card }: { card: CardRecord }) {
    const issuer = card.issuer || card.institution || card.name || "Card";
    const theme = getRewardCardSurfaceTheme({ institution: issuer, name: card.name || issuer });
    return (
        <span
            aria-hidden="true"
            data-card-art-fallback={card.name || issuer}
            style={{
                position: "relative",
                width: 44,
                minWidth: 44,
                height: 28,
                minHeight: 28,
                borderRadius: 6,
                overflow: "hidden",
                alignSelf: "center",
                background: theme.gradient,
                border: `1px solid ${theme.border}`,
                boxShadow: `inset 0 1px 0 rgba(255,255,255,0.18), 0 4px 10px ${hexToRgba(theme.accent, 0.16)}`,
            }}
        >
            <span
                style={{
                    position: "absolute",
                    inset: 0,
                    background: "linear-gradient(145deg, rgba(255,255,255,0.22), transparent 42%, rgba(255,255,255,0.06))",
                }}
            />
            <span
                style={{
                    position: "absolute",
                    left: 7,
                    top: 8,
                    width: 8,
                    height: 6,
                    borderRadius: 2,
                    background: hexToRgba(theme.text, 0.24),
                    border: `1px solid ${hexToRgba(theme.text, 0.34)}`,
                }}
            />
            <span
                style={{
                    position: "absolute",
                    right: 5,
                    bottom: 4,
                    color: theme.text,
                    fontFamily: T.font.sans,
                    fontSize: 7,
                    lineHeight: 1,
                    fontWeight: 950,
                    letterSpacing: "-0.04em",
                    textShadow: "0 1px 2px rgba(0,0,0,0.22)",
                }}
            >
                {getIssuerMonogram(issuer)}
            </span>
            <span
                style={{
                    position: "absolute",
                    width: 28,
                    height: 40,
                    right: -20,
                    top: -10,
                    border: `1px solid ${hexToRgba(theme.accent, 0.34)}`,
                    borderRadius: 999,
                    transform: "rotate(28deg)",
                }}
            />
        </span>
    );
}

export default function CardArtThumbnail({ art, card }: { art: ResolvedCardArt; card: CardRecord }) {
    const [failedArtPath, setFailedArtPath] = useState<string | null>(null);
    const handleArtError = useCallback(() => {
        setFailedArtPath(art.path);
    }, [art.path]);

    useEffect(() => {
        setFailedArtPath(null);
    }, [art.path]);

    if (failedArtPath === art.path) {
        return <CardArtFallback card={card} />;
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
