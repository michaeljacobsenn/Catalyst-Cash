import type { Card as PortfolioCard } from "../../types/index.js";
import { getCatalogCardInheritanceKeys } from "../rewardsCatalog.js";
import bundledManifest from "./manifest.js";

export const CARD_ART_REMOTE_BASE = "https://catalystcash.app";
const BUNDLED_CARD_ART_PREFIX = "/assets/card-art/";
const REMOTE_CARD_ART_PREFIX = "/img/card-art/";

export interface CardArtEntry {
  slug: string;
  path: string;
  retinaPath?: string;
  bundled: boolean;
  aspect: number;
  orientation: "landscape" | "portrait";
  accent: string;
  source: string;
  sourcedAt: string;
}

export interface ResolvedCardArt extends CardArtEntry {
  cardKey: string;
  src: string;
  srcSet?: string;
  fallbackSrc?: string;
}

type CardArtManifest = Record<string, CardArtEntry>;

const bundledCardArtManifest = bundledManifest as CardArtManifest;
let activeCardArtManifest: CardArtManifest = { ...bundledCardArtManifest };

function isHttpsUrl(value: string) {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function isSafeCardArtEntry(entry: unknown): entry is CardArtEntry {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false;
  const value = entry as Partial<CardArtEntry>;
  return (
    typeof value.slug === "string" &&
    /^[a-z0-9-]{3,120}$/.test(value.slug) &&
    typeof value.path === "string" &&
    value.path.startsWith(REMOTE_CARD_ART_PREFIX) &&
    value.path.endsWith(".webp") &&
    (value.retinaPath == null || (typeof value.retinaPath === "string" && value.retinaPath.startsWith(REMOTE_CARD_ART_PREFIX) && value.retinaPath.endsWith(".webp"))) &&
    typeof value.bundled === "boolean" &&
    typeof value.aspect === "number" &&
    Number.isFinite(value.aspect) &&
    value.aspect > 0 &&
    (value.orientation === "landscape" || value.orientation === "portrait") &&
    typeof value.accent === "string" &&
    /^#[0-9a-f]{6}$/i.test(value.accent) &&
    typeof value.source === "string" &&
    isHttpsUrl(value.source) &&
    typeof value.sourcedAt === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(value.sourcedAt)
  );
}

function normalizeCardArtPayload(payload: unknown): CardArtManifest | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const entries = Object.entries(payload);
  if (entries.some(([cardKey, entry]) => typeof cardKey !== "string" || !cardKey.trim() || !isSafeCardArtEntry(entry))) return null;
  return Object.fromEntries(entries) as CardArtManifest;
}

function toBundledPath(path: string) {
  return path.replace(REMOTE_CARD_ART_PREFIX, BUNDLED_CARD_ART_PREFIX);
}

function resolveEntrySrc(entry: CardArtEntry) {
  if (entry.bundled) {
    return {
      src: toBundledPath(entry.path),
    };
  }
  const src = `${CARD_ART_REMOTE_BASE}${entry.path}`;
  if (!entry.retinaPath) return { src };
  return {
    src,
    srcSet: `${src} 1x, ${CARD_ART_REMOTE_BASE}${entry.retinaPath} 2x`,
  };
}

function getCardNameCandidates(card: Pick<PortfolioCard, "name" | "nickname" | "institution"> | string | null | undefined) {
  if (typeof card === "string") return [card];
  if (!card) return [];
  // Institution is deliberately excluded: "Bank of America" fuzzy-matches a
  // specific product key, which would render another card's art on
  // unrecognized cards. Wrong art is worse than the synthetic fallback.
  return [card.name, card.nickname].filter(Boolean) as string[];
}

export function getActiveCardArtManifest() {
  return activeCardArtManifest;
}

export function getCardArt(card: Pick<PortfolioCard, "name" | "nickname" | "institution"> | string | null | undefined): ResolvedCardArt | null {
  for (const candidate of getCardNameCandidates(card)) {
    for (const cardKey of getCatalogCardInheritanceKeys(candidate)) {
      const entry = activeCardArtManifest[cardKey];
      if (!entry) continue;
      const bundledFallback = !entry.bundled ? bundledCardArtManifest[cardKey] : null;
      return {
        ...entry,
        cardKey,
        ...resolveEntrySrc(entry),
        ...(bundledFallback ? { fallbackSrc: resolveEntrySrc(bundledFallback).src } : {}),
      };
    }
  }
  return null;
}

export function injectOTACardArt(payload: unknown) {
  const normalized = normalizeCardArtPayload(payload);
  if (!normalized) return false;
  activeCardArtManifest = { ...bundledCardArtManifest, ...normalized };
  return true;
}

export function resetCardArtToBundled() {
  activeCardArtManifest = { ...bundledCardArtManifest };
}
