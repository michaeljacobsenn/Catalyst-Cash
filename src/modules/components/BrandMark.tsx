import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { T } from "../constants.js";
import {
  getBundledBrandAsset,
  getCanonicalBrandMetadata,
  getCanonicalDomain,
  normalizeBrandDomain,
  normalizeBrandIdentifier,
  shouldRequestServerMerchantBrandResolution,
  type BrandAssetKind,
} from "../brandAssets/index.js";
import { getOfficialBrandIcon } from "../brandAssets/officialBrandIcons.js";
import { getBackendUrl } from "../backendUrl.js";
import {
  Baby,
  BadgeDollarSign,
  BadgePercent,
  Bath,
  BookOpen,
  Briefcase,
  BriefcaseMedical,
  Bus,
  Cable,
  Car,
  Clapperboard,
  Cloud,
  Coffee,
  CreditCard,
  Dumbbell,
  Fuel,
  Gamepad2,
  Gift,
  GraduationCap,
  Headphones,
  Heart,
  HeartPulse,
  Home,
  Hospital,
  HousePlug,
  Layers,
  Landmark,
  Monitor,
  Music,
  Newspaper,
  Package,
  Paintbrush,
  Phone,
  PiggyBank,
  Pill,
  Plane,
  ReceiptText,
  Scissors,
  Shield,
  Shirt,
  ShoppingBag,
  ShoppingBasket,
  ShoppingCart,
  Sofa,
  SprayCan,
  Store,
  Ticket,
  Train,
  Tv,
  Utensils,
  Wallet,
  WashingMachine,
  Wifi,
  Wrench,
  Zap,
  type LucideIcon,
} from "../icons.js";
import { getRewardCardSurfaceTheme, hexToRgba } from "../RewardCardVisual.js";
import { usePersistentImageSource } from "../hooks/usePersistentImageSource.js";
import { isRemoteImageUrl } from "../imageBlobCache.js";

type BrandMarkSize = "sm" | "md" | "lg";

export interface BrandMarkProps {
  identifier: string;
  kind: BrandAssetKind;
  size: BrandMarkSize;
  fallback?: string;
  domain?: string | null | undefined;
  allowBrandGlyphs?: boolean;
  genericFallbackMode?: "category" | "bill";
  pendingFallback?: ReactNode;
  terminalFallback?: ReactNode;
  imageFit?: CSSProperties["objectFit"];
  imageLoading?: "eager" | "lazy";
  imagePadding?: CSSProperties["padding"];
  timeoutMs?: number;
  className?: string;
  style?: CSSProperties;
}

const SIZE_PX: Record<BrandMarkSize, number> = { sm: 24, md: 40, lg: 64 };
const HASH_COLORS = [T.accent.primary, T.accent.emerald, T.status.blue, T.status.amber, T.status.purple, T.accent.teal];
const BACKEND_BRAND_ASSET_VERSION = "v3";
const loadedBrandImageSrcs = new Set<string>();

type BrandGlyphTheme = {
  label: string;
  subLabel?: string;
  bg: string;
  fg: string;
  border: string;
  shadow?: string;
  weight?: number;
};

const BRAND_GLYPHS: Record<string, BrandGlyphTheme> = {
  netflix: { label: "N", bg: "linear-gradient(135deg,#16070A,#3A0B12)", fg: "#E50914", border: "rgba(229,9,20,0.34)", shadow: "rgba(229,9,20,0.14)", weight: 950 },
  xfinity: { label: "X", bg: "linear-gradient(135deg,#F5F7FB,#E7ECF6)", fg: "#5B667A", border: "rgba(91,102,122,0.24)", shadow: "rgba(91,102,122,0.10)", weight: 950 },
  verizon: { label: "VZ", bg: "linear-gradient(135deg,#111827,#1F2937)", fg: "#EF4444", border: "rgba(239,68,68,0.26)", shadow: "rgba(239,68,68,0.12)", weight: 950 },
  traderjoes: { label: "TJ", bg: "linear-gradient(135deg,#FFF7ED,#FEE2E2)", fg: "#B91C1C", border: "rgba(185,28,28,0.28)", shadow: "rgba(185,28,28,0.12)", weight: 950 },
  wholefoods: { label: "WF", bg: "linear-gradient(135deg,#ECFDF5,#D1FAE5)", fg: "#047857", border: "rgba(4,120,87,0.28)", shadow: "rgba(4,120,87,0.12)", weight: 950 },
  chipotle: { label: "CH", bg: "linear-gradient(135deg,#FFF7ED,#FEE2E2)", fg: "#7F1D1D", border: "rgba(127,29,29,0.28)", shadow: "rgba(127,29,29,0.12)", weight: 950 },
  sweetgreen: { label: "SG", bg: "linear-gradient(135deg,#F0FDF4,#DCFCE7)", fg: "#15803D", border: "rgba(21,128,61,0.28)", shadow: "rgba(21,128,61,0.12)", weight: 950 },
  shell: { label: "SH", bg: "linear-gradient(135deg,#FFF7D6,#FFE4A3)", fg: "#D71920", border: "rgba(215,25,32,0.26)", shadow: "rgba(215,25,32,0.12)", weight: 950 },
  target: { label: "T", bg: "linear-gradient(135deg,#FFF1F2,#FFE4E6)", fg: "#CC0000", border: "rgba(204,0,0,0.28)", shadow: "rgba(204,0,0,0.12)", weight: 950 },
  costco: { label: "CO", bg: "linear-gradient(135deg,#EFF6FF,#DBEAFE)", fg: "#1D4ED8", border: "rgba(29,78,216,0.28)", shadow: "rgba(29,78,216,0.12)", weight: 950 },
  apple: { label: "A", bg: "linear-gradient(135deg,#F8FAFC,#E5E7EB)", fg: "#111827", border: "rgba(17,24,39,0.20)", shadow: "rgba(17,24,39,0.10)", weight: 950 },
  amc: { label: "AMC", bg: "linear-gradient(135deg,#FFF7ED,#FFE4A3)", fg: "#B45309", border: "rgba(180,83,9,0.28)", shadow: "rgba(180,83,9,0.12)", weight: 950 },
  chatgpt: { label: "AI", subLabel: "GPT", bg: "linear-gradient(135deg,#0B1411,#12352B)", fg: "#F6FFFA", border: "rgba(16,185,129,0.34)", shadow: "rgba(16,185,129,0.18)" },
  openai: { label: "AI", bg: "linear-gradient(135deg,#0B1411,#12352B)", fg: "#F6FFFA", border: "rgba(16,185,129,0.34)", shadow: "rgba(16,185,129,0.18)" },
  google: { label: "G", bg: "linear-gradient(135deg,#FFFFFF,#EDF4FF)", fg: "#4285F4", border: "rgba(66,133,244,0.30)", shadow: "rgba(66,133,244,0.14)", weight: 950 },
  googleai: { label: "G", subLabel: "AI", bg: "linear-gradient(135deg,#FFFFFF,#EDF4FF)", fg: "#4285F4", border: "rgba(66,133,244,0.30)", shadow: "rgba(66,133,244,0.14)", weight: 950 },
  gemini: { label: "G", subLabel: "AI", bg: "linear-gradient(135deg,#EAF1FF,#F5EDFF)", fg: "#6C63FF", border: "rgba(108,99,255,0.30)", shadow: "rgba(108,99,255,0.14)", weight: 950 },
  siriusxm: { label: "SXM", bg: "linear-gradient(135deg,#071B4D,#1463FF)", fg: "#FFFFFF", border: "rgba(20,99,255,0.36)", shadow: "rgba(20,99,255,0.18)", weight: 950 },
  acura: { label: "A", bg: "linear-gradient(135deg,#F8FAFC,#E7ECF5)", fg: "#253044", border: "rgba(37,48,68,0.22)", shadow: "rgba(37,48,68,0.10)", weight: 950 },
  honda: { label: "H", bg: "linear-gradient(135deg,#F8FAFC,#EAF0FA)", fg: "#2556A7", border: "rgba(37,86,167,0.28)", shadow: "rgba(37,86,167,0.12)", weight: 950 },
  toyota: { label: "T", bg: "linear-gradient(135deg,#FFF5F5,#FFE7E8)", fg: "#D71920", border: "rgba(215,25,32,0.28)", shadow: "rgba(215,25,32,0.12)", weight: 950 },
  ford: { label: "F", bg: "linear-gradient(135deg,#EAF3FF,#CFE5FF)", fg: "#003478", border: "rgba(0,52,120,0.28)", shadow: "rgba(0,52,120,0.12)", weight: 950 },
  tesla: { label: "T", bg: "linear-gradient(135deg,#FFF1F2,#FFE4E6)", fg: "#E82127", border: "rgba(232,33,39,0.28)", shadow: "rgba(232,33,39,0.12)", weight: 950 },
  geico: { label: "GE", bg: "linear-gradient(135deg,#F0F7FF,#DCEBFF)", fg: "#1F5DA8", border: "rgba(31,93,168,0.30)", shadow: "rgba(31,93,168,0.14)", weight: 950 },
  dentalsave: { label: "DS", bg: "linear-gradient(135deg,#F5F3FF,#EEF2FF)", fg: "#6D5DF6", border: "rgba(109,93,246,0.30)", shadow: "rgba(109,93,246,0.14)", weight: 950 },
  ezpass: { label: "EZ", bg: "linear-gradient(135deg,#EAF4FF,#DCEBFF)", fg: "#2563EB", border: "rgba(37,99,235,0.28)", shadow: "rgba(37,99,235,0.12)", weight: 950 },
  statefarm: { label: "SF", bg: "linear-gradient(135deg,#FFF1F2,#FFE4E6)", fg: "#D71920", border: "rgba(215,25,32,0.28)", shadow: "rgba(215,25,32,0.12)", weight: 950 },
  progressive: { label: "P", bg: "linear-gradient(135deg,#EAF4FF,#DDEEFF)", fg: "#1261A6", border: "rgba(18,97,166,0.28)", shadow: "rgba(18,97,166,0.12)", weight: 950 },
  allstate: { label: "A", bg: "linear-gradient(135deg,#EAF3FF,#DDEBFF)", fg: "#174EA6", border: "rgba(23,78,166,0.28)", shadow: "rgba(23,78,166,0.12)", weight: 950 },
  activefit: { label: "A&F", bg: "linear-gradient(135deg,#EAF9F3,#DDF2EA)", fg: "#0A7B61", border: "rgba(10,123,97,0.28)", shadow: "rgba(10,123,97,0.12)", weight: 950 },
  hims: { label: "hims", bg: "linear-gradient(135deg,#E8F7EF,#D7F0E4)", fg: "#0E7A4F", border: "rgba(14,122,79,0.28)", shadow: "rgba(14,122,79,0.12)", weight: 900 },
  hers: { label: "hers", bg: "linear-gradient(135deg,#FFF0F6,#FFE3EF)", fg: "#B83280", border: "rgba(184,50,128,0.26)", shadow: "rgba(184,50,128,0.12)", weight: 900 },
  planetfitness: { label: "PF", bg: "linear-gradient(135deg,#FFF7D6,#F3E8FF)", fg: "#5B21B6", border: "rgba(91,33,182,0.26)", shadow: "rgba(91,33,182,0.12)", weight: 950 },
  lafitness: { label: "LA", bg: "linear-gradient(135deg,#EEF2FF,#E0E7FF)", fg: "#3148B7", border: "rgba(49,72,183,0.26)", shadow: "rgba(49,72,183,0.12)", weight: 950 },
  equinox: { label: "EQ", bg: "linear-gradient(135deg,#111827,#374151)", fg: "#FFFFFF", border: "rgba(17,24,39,0.35)", shadow: "rgba(17,24,39,0.18)", weight: 950 },
  orangetheory: { label: "OT", bg: "linear-gradient(135deg,#FFF3E8,#FFE2C7)", fg: "#F05A28", border: "rgba(240,90,40,0.30)", shadow: "rgba(240,90,40,0.14)", weight: 950 },
  adobe: { label: "A", bg: "linear-gradient(135deg,#FFF1F2,#FFE4E6)", fg: "#FA0F00", border: "rgba(250,15,0,0.28)", shadow: "rgba(250,15,0,0.12)", weight: 950 },
  microsoft: { label: "MS", bg: "linear-gradient(135deg,#EAF7FF,#F3F8EA)", fg: "#0078D4", border: "rgba(0,120,212,0.26)", shadow: "rgba(0,120,212,0.12)", weight: 950 },
  canva: { label: "C", bg: "linear-gradient(135deg,#00C4CC,#7D2AE8)", fg: "#FFFFFF", border: "rgba(0,196,204,0.30)", shadow: "rgba(125,42,232,0.16)", weight: 950 },
  github: { label: "GH", bg: "linear-gradient(135deg,#0D1117,#30363D)", fg: "#FFFFFF", border: "rgba(13,17,23,0.35)", shadow: "rgba(13,17,23,0.18)", weight: 950 },
  notion: { label: "N", bg: "linear-gradient(135deg,#FFFFFF,#F4F4F5)", fg: "#111111", border: "rgba(17,17,17,0.20)", shadow: "rgba(17,17,17,0.10)", weight: 950 },
  slack: { label: "S", bg: "linear-gradient(135deg,#E8F7FF,#F5E8FF)", fg: "#611F69", border: "rgba(97,31,105,0.26)", shadow: "rgba(97,31,105,0.12)", weight: 950 },
  zoom: { label: "Z", bg: "linear-gradient(135deg,#EAF2FF,#DCEAFF)", fg: "#2D8CFF", border: "rgba(45,140,255,0.28)", shadow: "rgba(45,140,255,0.12)", weight: 950 },
  dropbox: { label: "DB", bg: "linear-gradient(135deg,#EAF2FF,#D9E8FF)", fg: "#0061FF", border: "rgba(0,97,255,0.28)", shadow: "rgba(0,97,255,0.12)", weight: 950 },
  duolingo: { label: "D", bg: "linear-gradient(135deg,#ECFDF3,#D1FADF)", fg: "#58CC02", border: "rgba(88,204,2,0.28)", shadow: "rgba(88,204,2,0.12)", weight: 950 },
  grammarly: { label: "G", bg: "linear-gradient(135deg,#E7F8F4,#D4F1EA)", fg: "#15C39A", border: "rgba(21,195,154,0.28)", shadow: "rgba(21,195,154,0.12)", weight: 950 },
  headspace: { label: "H", bg: "linear-gradient(135deg,#FFF3E8,#FFE2C7)", fg: "#F47D31", border: "rgba(244,125,49,0.28)", shadow: "rgba(244,125,49,0.12)", weight: 950 },
  fitbit: { label: "FB", bg: "linear-gradient(135deg,#E7FBF7,#D2F5EE)", fg: "#00B0B9", border: "rgba(0,176,185,0.28)", shadow: "rgba(0,176,185,0.12)", weight: 950 },
  ring: { label: "R", bg: "linear-gradient(135deg,#EAF5FF,#DDEFFF)", fg: "#1E9DFF", border: "rgba(30,157,255,0.28)", shadow: "rgba(30,157,255,0.12)", weight: 950 },
  nordvpn: { label: "NV", bg: "linear-gradient(135deg,#EAF2FF,#DDEBFF)", fg: "#4687FF", border: "rgba(70,135,255,0.28)", shadow: "rgba(70,135,255,0.12)", weight: 950 },
  expressvpn: { label: "EV", bg: "linear-gradient(135deg,#FFF1F2,#FFE4E6)", fg: "#DA1E28", border: "rgba(218,30,40,0.28)", shadow: "rgba(218,30,40,0.12)", weight: 950 },
  surfshark: { label: "SS", bg: "linear-gradient(135deg,#E7F8FF,#D6F4FF)", fg: "#00B8D9", border: "rgba(0,184,217,0.28)", shadow: "rgba(0,184,217,0.12)", weight: 950 },
};

const GENERIC_CATEGORY_PATTERNS: Array<{ pattern: RegExp; icon: LucideIcon; color: string }> = [
  { pattern: /\b(internet|wifi|broadband|modem|router)\b/i, icon: Wifi, color: T.status.blue },
  { pattern: /\b(cable|xfinity|spectrum|comcast|fiber)\b/i, icon: Cable, color: T.status.blue },
  { pattern: /\b(phone|mobile|wireless|cell|cellular)\b/i, icon: Phone, color: T.accent.teal },
  { pattern: /\b(gym|fitness|workout|hevy|active|fit|yoga|pilates)\b/i, icon: Dumbbell, color: T.accent.emerald },
  { pattern: /\b(medical|doctor|hospital|clinic|urgent care)\b/i, icon: Hospital, color: T.status.red },
  { pattern: /\b(pharmacy|prescription|rx|medicine|medication|pill)\b/i, icon: Pill, color: T.status.red },
  { pattern: /\b(dental|dentist|orthodontic|oral|vision|therapy|health|wellness)\b/i, icon: HeartPulse, color: T.status.red },
  { pattern: /\b(car insurance|insurance|auto insurance|life insurance|home insurance)\b/i, icon: Shield, color: T.status.amber },
  { pattern: /\b(electric|power|energy|utility|utilities)\b/i, icon: Zap, color: T.status.amber },
  { pattern: /\b(gas bill|water|sewer|trash|waste)\b/i, icon: HousePlug, color: T.accent.teal },
  { pattern: /\b(rent|mortgage|hoa|housing|apartment|home)\b/i, icon: Home, color: T.status.purple },
  { pattern: /\b(car|auto|vehicle|loan|lease|acura|tesla|ford|toyota|honda)\b/i, icon: Car, color: T.status.blue },
  { pattern: /\b(gas station|fuel|shell|chevron|exxon|bp)\b/i, icon: Fuel, color: T.status.amber },
  { pattern: /\b(train|rail|railway|metro|transit)\b/i, icon: Train, color: T.status.blue },
  { pattern: /\b(bus|parking|toll|ezpass|e-zpass)\b/i, icon: Bus, color: T.status.blue },
  { pattern: /\b(airline|flight|travel|hotel|plane|uber|lyft)\b/i, icon: Plane, color: T.accent.teal },
  { pattern: /\b(grocery|groceries|market|supermarket|food)\b/i, icon: ShoppingBasket, color: T.status.green },
  { pattern: /\b(restaurant|dining|meal|coffee|starbucks|chipotle)\b/i, icon: Utensils, color: T.status.green },
  { pattern: /\b(coffee|cafe)\b/i, icon: Coffee, color: T.status.amber },
  { pattern: /\b(shopping|retail|store|target|walmart|costco)\b/i, icon: ShoppingBag, color: T.status.purple },
  { pattern: /\b(cart|purchase|merchandise)\b/i, icon: ShoppingCart, color: T.status.purple },
  { pattern: /\b(amazon|subscribe and save|subscribe & save|order)\b/i, icon: Package, color: T.status.amber },
  { pattern: /\b(delivery|shipping|package)\b/i, icon: Package, color: T.status.amber },
  { pattern: /\b(clothing|apparel|shirt|laundry|cleaners)\b/i, icon: Shirt, color: T.accent.teal },
  { pattern: /\b(home goods|furniture|sofa|decor)\b/i, icon: Sofa, color: T.status.purple },
  { pattern: /\b(streaming|video|tv|hulu|netflix|max|peacock|paramount|disney)\b/i, icon: Tv, color: T.status.purple },
  { pattern: /\b(movie|cinema|theater|theatre)\b/i, icon: Clapperboard, color: T.status.purple },
  { pattern: /\b(music|spotify|sirius|podcast|audio)\b/i, icon: Music, color: T.accent.emerald },
  { pattern: /\b(headphones|audible|audiobook)\b/i, icon: Headphones, color: T.accent.emerald },
  { pattern: /\b(game|gaming|playstation|xbox|nintendo)\b/i, icon: Gamepad2, color: T.status.purple },
  { pattern: /\b(news|journal|newspaper|magazine|subscription)\b/i, icon: Newspaper, color: T.status.blue },
  { pattern: /\b(cloud|storage|icloud|dropbox|drive)\b/i, icon: Cloud, color: T.status.blue },
  { pattern: /\b(software|app|saas|pro|premium|ai|chatgpt|gemini)\b/i, icon: Monitor, color: T.accent.primary },
  { pattern: /\b(education|school|student|course|class|learning)\b/i, icon: GraduationCap, color: T.status.blue },
  { pattern: /\b(book|reading|kindle)\b/i, icon: BookOpen, color: T.status.amber },
  { pattern: /\b(gift|donation|charity)\b/i, icon: Gift, color: T.status.green },
  { pattern: /\b(child|kids|baby|daycare)\b/i, icon: Baby, color: T.status.green },
  { pattern: /\b(pet|vet)\b/i, icon: Heart, color: T.status.red },
  { pattern: /\b(beauty|skin|skincare|shampoo|conditioner|moisturizer|haircut|salon|barber)\b/i, icon: Scissors, color: T.status.purple },
  { pattern: /\b(cleaning|cleaner|spray)\b/i, icon: SprayCan, color: T.accent.teal },
  { pattern: /\b(washer|washing|laundry)\b/i, icon: WashingMachine, color: T.status.blue },
  { pattern: /\b(bath|soap)\b/i, icon: Bath, color: T.accent.teal },
  { pattern: /\b(repair|maintenance|service|tools)\b/i, icon: Wrench, color: T.status.amber },
  { pattern: /\b(paint|paintbrush)\b/i, icon: Paintbrush, color: T.status.purple },
  { pattern: /\b(business|work|office)\b/i, icon: Briefcase, color: T.status.blue },
  { pattern: /\b(merchant|shop|vendor)\b/i, icon: Store, color: T.status.purple },
  { pattern: /\b(medical bill|health bill)\b/i, icon: BriefcaseMedical, color: T.status.red },
  { pattern: /\b(credit card|annual fee|card fee)\b/i, icon: CreditCard, color: T.accent.primary },
  { pattern: /\b(bank|checking|savings|wallet)\b/i, icon: Wallet, color: T.accent.emerald },
  { pattern: /\b(sinking|save|savings|emergency fund)\b/i, icon: PiggyBank, color: T.accent.emerald },
  { pattern: /\b(tax|irs|bill|invoice)\b/i, icon: ReceiptText, color: T.status.amber },
  { pattern: /\b(discount|coupon|offer|reward)\b/i, icon: BadgePercent, color: T.status.green },
  { pattern: /\b(ticket|pass|membership)\b/i, icon: Ticket, color: T.status.purple },
  { pattern: /\b(pay|payment|cash|loan|debt)\b/i, icon: BadgeDollarSign, color: T.status.red },
  { pattern: /\b(bundle|stack|category|other)\b/i, icon: Layers, color: T.accent.primary },
];

export function getLogoDevImageUrl(_identifier: string | null | undefined, _kind: BrandAssetKind, _sizePx: number) {
  return null;
}

export function getBackendBrandAssetImageUrl(
  identifier: string | null | undefined,
  kind: BrandAssetKind,
  sizePx: number,
  domainOverride?: string | null,
) {
  const domain = normalizeBrandDomain(domainOverride) || getCanonicalDomain(identifier, kind) || normalizeBrandDomain(identifier);
  const serverResolvable = !domain && kind === "merchant" && shouldRequestServerMerchantBrandResolution(identifier);
  if (!domain && !serverResolvable) return null;
  const requestedSize = Math.max(96, sizePx * 4);
  const params = new URLSearchParams({ size: String(requestedSize), v: BACKEND_BRAND_ASSET_VERSION });
  if (domain) params.set("domain", domain);
  else if (identifier) params.set("label", String(identifier).trim());
  return `${getBackendUrl()}/api/brand-assets/${kind}/${encodeURIComponent(normalizeBrandIdentifier(identifier, kind) || "brand")}?${params.toString()}`;
}

function hashString(value: string) {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) | 0;
  }
  return Math.abs(hash);
}

function getMonogram(value: string, fallbackValue?: string) {
  const clean = String(value || "").replace(/[^a-z0-9]+/gi, " ").trim();
  const fallbackClean = String(fallbackValue || "").replace(/[^a-z0-9]+/gi, " ").trim();
  const source = clean || fallbackClean || "Brand";
  const words = source.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0]?.charAt(0) || ""}${words[1]?.charAt(0) || ""}`.toUpperCase();
  }
  const single = words[0] || source;
  return single.slice(0, single.length >= 10 ? 2 : 1).toUpperCase() || "B";
}

function getAssetSymbolLabel(value: string, fallbackValue?: string) {
  const source = String(value || fallbackValue || "")
    .replace(/\s*(?:[-/.]|\s+)usd$/i, "")
    .replace(/[^a-z0-9]+/gi, "")
    .toUpperCase();
  return source.slice(0, 8) || getMonogram(value, fallbackValue);
}

function getGenericCategoryTheme(identifier: string, fallback?: string) {
  const text = `${identifier || ""} ${fallback || ""}`.trim();
  for (const entry of GENERIC_CATEGORY_PATTERNS) {
    if (entry.pattern.test(text)) return entry;
  }
  return {
    icon: ReceiptText,
    color: HASH_COLORS[hashString(text || "expense") % HASH_COLORS.length] || T.accent.primary,
  };
}

function shouldRenderNeutralCategory(kind: BrandAssetKind, bundledSrc: string | null, logoDevSrc: string | null) {
  if (kind !== "merchant") return false;
  return !bundledSrc && !logoDevSrc;
}

function getBrandGlyphTheme(identifier: string) {
  return BRAND_GLYPHS[identifier] || null;
}

function getInstitutionThemeKey(identifier: string, fallback?: string, normalizedIdentifier?: string) {
  const lookup = `${normalizedIdentifier || ""} ${identifier || ""} ${fallback || ""}`.toLowerCase();
  if (lookup.includes("capitalone") || lookup.includes("capital one") || /\b360\b/.test(lookup)) return "Capital One";
  if (lookup.includes("americanexpress") || lookup.includes("american express") || /\bamex\b/.test(lookup)) return "American Express";
  if (lookup.includes("bankofamerica") || lookup.includes("bank of america")) return "Bank of America";
  if (lookup.includes("wellsfargo") || lookup.includes("wells fargo")) return "Wells Fargo";
  if (lookup.includes("usbank") || lookup.includes("u.s. bank") || lookup.includes("us bank")) return "US Bank";
  if (lookup.includes("tdbank") || lookup.includes("td bank")) return "TD Bank";
  if (lookup.includes("navyfederal") || lookup.includes("navy federal")) return "Navy Federal";
  if (lookup.includes("goldmansachs") || lookup.includes("goldman sachs")) return "Goldman Sachs";
  return fallback || identifier || normalizedIdentifier || "Institution";
}

function FinancialBrandFallback({
  label,
  monogram,
  sizePx,
  theme,
  pending = false,
}: {
  label: string;
  monogram: string;
  sizePx: number;
  theme: ReturnType<typeof getRewardCardSurfaceTheme>;
  pending?: boolean;
}) {
  return (
    <span
      aria-hidden="true"
      data-brand-financial-fallback={pending ? "pending" : "terminal"}
      style={{
        position: "absolute",
        inset: 0,
        display: "grid",
        placeItems: "center",
        overflow: "hidden",
        color: theme.text,
      }}
    >
      <span
        style={{
          position: "absolute",
          inset: 0,
          background: "linear-gradient(145deg, rgba(255,255,255,0.24) 0%, transparent 42%, rgba(255,255,255,0.08) 100%)",
          opacity: pending ? 0.58 : 0.82,
        }}
      />
      <span
        style={{
          position: "absolute",
          width: "72%",
          height: "180%",
          right: "-42%",
          top: "-44%",
          border: `1px solid ${hexToRgba(theme.accent, 0.32)}`,
          borderRadius: 999,
          transform: "rotate(28deg)",
          opacity: pending ? 0.42 : 0.7,
        }}
      />
      <Landmark
        aria-hidden="true"
        size={Math.max(13, Math.round(sizePx * 0.62))}
        color={theme.text}
        strokeWidth={1.6}
        style={{
          position: "absolute",
          right: -Math.round(sizePx * 0.08),
          bottom: -Math.round(sizePx * 0.08),
          opacity: pending ? 0.08 : 0.12,
        }}
      />
      <span
        style={{
          position: "relative",
          zIndex: 1,
          display: "grid",
          placeItems: "center",
          minWidth: Math.max(15, Math.round(sizePx * 0.64)),
          minHeight: Math.max(15, Math.round(sizePx * 0.64)),
          padding: monogram.length > 2 ? "0 2px" : 0,
          borderRadius: Math.max(5, Math.round(sizePx * 0.2)),
          background: hexToRgba(theme.badgeBg || theme.text, pending ? 0.08 : 0.15),
          border: `1px solid ${hexToRgba(theme.text, pending ? 0.16 : 0.28)}`,
          boxShadow: "inset 0 1px 0 rgba(255,255,255,0.18), 0 3px 8px rgba(0,0,0,0.14)",
          fontFamily: T.font.sans,
          fontSize: Math.max(8, Math.round(sizePx * (monogram.length > 2 ? 0.22 : 0.31))),
          fontWeight: 950,
          lineHeight: 1,
          letterSpacing: monogram.length > 2 ? "-0.04em" : "-0.02em",
          opacity: pending ? 0.78 : 1,
        }}
        title={label}
      >
        {monogram}
      </span>
    </span>
  );
}

export function BrandMark({
  identifier,
  kind,
  size,
  fallback,
  domain,
  allowBrandGlyphs = true,
  genericFallbackMode = "category",
  pendingFallback,
  terminalFallback,
  imageFit,
  imageLoading = "eager",
  imagePadding = 0,
  className,
  style,
}: BrandMarkProps) {
  const sizePx = SIZE_PX[size];
  const normalizedIdentifier = useMemo(() => normalizeBrandIdentifier(identifier, kind), [identifier, kind]);
  const officialIcon = useMemo(() => kind === "merchant" ? getOfficialBrandIcon(normalizedIdentifier) : null, [kind, normalizedIdentifier]);
  const bundledSrc = useMemo(() => getBundledBrandAsset(identifier, kind), [identifier, kind]);
  const preferBackendBrandAsset = kind === "institution" || kind === "issuer" || kind === "asset";
  const canonicalBrandMetadata = useMemo(() => getCanonicalBrandMetadata(identifier, kind, domain), [domain, identifier, kind]);
  const backendBrandAssetSrc = useMemo(
    () => {
      if (officialIcon || (!preferBackendBrandAsset && bundledSrc)) return null;
      if (kind === "merchant" && !allowBrandGlyphs && !domain && !getCanonicalDomain(identifier, kind)) return null;
      return getBackendBrandAssetImageUrl(identifier, kind, sizePx, domain);
    },
    [allowBrandGlyphs, bundledSrc, domain, identifier, kind, officialIcon, preferBackendBrandAsset, sizePx],
  );
  const [failedBundled, setFailedBundled] = useState(false);
  const [failedBackendBrandAsset, setFailedBackendBrandAsset] = useState(false);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    setFailedBundled(false);
    setFailedBackendBrandAsset(false);
    setLoadedSrc(null);
  }, [bundledSrc, backendBrandAssetSrc, normalizedIdentifier]);

  const src = !officialIcon && preferBackendBrandAsset && backendBrandAssetSrc && !failedBackendBrandAsset
    ? backendBrandAssetSrc
    : !officialIcon && bundledSrc && !failedBundled
    ? bundledSrc
    : !officialIcon && backendBrandAssetSrc && !failedBackendBrandAsset
    ? backendBrandAssetSrc
    : null;
  const shouldPersistRemoteImage = Boolean(src && (kind === "institution" || kind === "issuer") && isRemoteImageUrl(src));
  const persistentSource = usePersistentImageSource(src, shouldPersistRemoteImage);
  const renderedSrc = persistentSource.src;
  const label = fallback || identifier || normalizedIdentifier || "Brand";
  const hashColor = HASH_COLORS[hashString(`${kind}:${normalizedIdentifier || label}`) % HASH_COLORS.length] || T.accent.primary;
  const financialThemeKey = kind === "institution" || kind === "issuer"
    ? getInstitutionThemeKey(identifier, fallback, normalizedIdentifier)
    : null;
  const financialTheme = useMemo(() => {
    if (!financialThemeKey) return null;
    return getRewardCardSurfaceTheme({ institution: financialThemeKey, name: financialThemeKey });
  }, [financialThemeKey]);
  const brandGlyph = allowBrandGlyphs && kind === "merchant" && !officialIcon && !src ? getBrandGlyphTheme(normalizedIdentifier) : null;
  const neutralCategory = !officialIcon && !brandGlyph && shouldRenderNeutralCategory(kind, bundledSrc, backendBrandAssetSrc);
  const inferredCategoryTheme = neutralCategory ? getGenericCategoryTheme(identifier, fallback) : null;
  const categoryTheme = neutralCategory && genericFallbackMode === "bill" && inferredCategoryTheme?.icon === ReceiptText
    ? { icon: ReceiptText, color: T.text.secondary }
    : inferredCategoryTheme;
  const CategoryIcon = categoryTheme?.icon || null;
  const categoryColor = categoryTheme?.color || hashColor;
  const source = officialIcon
    ? "official-icon"
    : src
    ? (src === bundledSrc ? "bundled" : "backend-brand-asset")
    : terminalFallback ? "terminal-fallback" : financialTheme ? "financial-fallback" : brandGlyph ? "brand-glyph" : neutralCategory ? "category" : "monogram";
  const isMerchantMark = kind === "merchant";
  const monogram = kind === "asset" ? getAssetSymbolLabel(normalizedIdentifier, label) : getMonogram(label, normalizedIdentifier);
  const financialMonogram = financialThemeKey ? getMonogram(financialThemeKey, normalizedIdentifier) : monogram;
  const imageLoaded = Boolean(src && renderedSrc && (loadedSrc === src || loadedBrandImageSrcs.has(src)));
  const pendingRemoteImage = Boolean(src && src !== bundledSrc && !imageLoaded);
  const pendingFinancialPlaceholder = pendingRemoteImage && (kind === "institution" || kind === "issuer") && src === backendBrandAssetSrc;
  const pendingAssetPlaceholder = pendingRemoteImage && kind === "asset" && src === backendBrandAssetSrc;
  const resolvedImageFit = imageFit || (kind === "institution" || kind === "issuer" || kind === "asset" ? "contain" : "cover");
  const shouldRenderLightPlate = Boolean(canonicalBrandMetadata?.needsLightPlate && src === backendBrandAssetSrc);
  const pendingBrandGlyph = pendingRemoteImage && allowBrandGlyphs && kind === "merchant" && !officialIcon
    ? getBrandGlyphTheme(normalizedIdentifier)
    : null;
  const visibleBrandGlyph = brandGlyph || pendingBrandGlyph;
  const visibleCategory = !visibleBrandGlyph && CategoryIcon ? CategoryIcon : null;
  const VisibleCategoryIcon = visibleCategory;
  const visibleCategoryColor = categoryColor;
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

  return (
    <span
      className={className}
      aria-label={label}
      title={label}
      data-brand-kind={kind}
      data-brand-identifier={normalizedIdentifier || undefined}
      data-brand-key={normalizedIdentifier ? normalizedIdentifier.replace(/([a-z])([0-9])/gi, "$1-$2").replace(/([0-9])([a-z])/gi, "$1-$2").replace(/one$/i, "-one") : undefined}
      data-brand-source={source}
      style={{
        width: sizePx,
        height: sizePx,
        minWidth: sizePx,
        minHeight: sizePx,
        borderRadius: isMerchantMark ? 999 : Math.max(8, Math.round(sizePx * 0.28)),
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        overflow: "hidden",
        position: "relative",
        background: brandGlyph
          ? brandGlyph.bg
          : pendingBrandGlyph
          ? pendingBrandGlyph.bg
          : officialIcon
          ? officialIcon.background
          : neutralCategory
          ? `linear-gradient(135deg, ${hexToRgba(categoryColor, 0.17)}, ${hexToRgba(categoryColor, 0.08)})`
          : financialTheme
          ? financialTheme.gradient
          : `linear-gradient(135deg, ${hexToRgba(hashColor, 0.22)}, rgba(15,23,42,0.08))`,
        border: brandGlyph
          ? `1px solid ${brandGlyph.border}`
          : pendingBrandGlyph
          ? `1px solid ${pendingBrandGlyph.border}`
          : officialIcon
          ? `1px solid ${officialIcon.border || "rgba(148, 163, 184, 0.24)"}`
          : neutralCategory ? `1px solid ${hexToRgba(categoryColor, 0.26)}`
          : financialTheme ? `1px solid ${financialTheme.border}` : `1px solid ${hexToRgba(hashColor, 0.36)}`,
        color: visibleBrandGlyph ? visibleBrandGlyph.fg : officialIcon ? officialIcon.fill : neutralCategory ? categoryColor : financialTheme ? financialTheme.text : T.text.primary,
        boxShadow: brandGlyph
          ? `inset 0 1px 0 rgba(255,255,255,0.22), 0 8px 18px ${brandGlyph.shadow || "rgba(15,23,42,0.10)"}`
          : pendingBrandGlyph
          ? `inset 0 1px 0 rgba(255,255,255,0.22), 0 8px 18px ${pendingBrandGlyph.shadow || "rgba(15,23,42,0.10)"}`
          : officialIcon ? "inset 0 1px 0 rgba(255,255,255,0.28), 0 8px 18px rgba(15,23,42,0.08)"
          : neutralCategory ? `inset 0 1px 0 rgba(255,255,255,0.18), 0 8px 18px ${hexToRgba(categoryColor, 0.08)}`
          : financialTheme ? `inset 0 1px 0 rgba(255,255,255,0.18), 0 8px 18px ${hexToRgba(financialTheme.accent, 0.16)}`
          : `inset 0 1px 0 rgba(255,255,255,0.20), 0 8px 18px ${hexToRgba(hashColor, 0.10)}`,
        flexShrink: 0,
        boxSizing: "border-box",
        ...style,
      }}
    >
      {officialIcon ? (
        <>
          <span
            aria-hidden="true"
            data-brand-official-plate="true"
            style={{
              position: "absolute",
              inset: 0,
              background: officialIcon.background,
              pointerEvents: "none",
            }}
          />
          <svg
            aria-hidden="true"
            viewBox={officialIcon.viewBox}
            focusable="false"
            style={{
              width: `${Math.round(officialIcon.scale * 100)}%`,
              height: `${Math.round(officialIcon.scale * 100)}%`,
              display: "block",
              color: officialIcon.fill,
              overflow: "visible",
              position: "relative",
              zIndex: 1,
              transform: "translateZ(0)",
            }}
          >
            <path d={officialIcon.path} fill={officialIcon.fill || "currentColor"} />
          </svg>
        </>
      ) : src ? (
        <>
          {shouldRenderLightPlate ? (
            <span
              aria-hidden="true"
              data-brand-light-plate="true"
              style={{
                position: "absolute",
                inset: 0,
                backgroundColor: "#fff",
                pointerEvents: "none",
              }}
            />
          ) : null}
          {pendingRemoteImage ? (
            pendingFallback ? (
              <span
                aria-hidden="true"
                data-brand-pending-fallback="custom"
                style={{
                  position: "absolute",
                  inset: 0,
                  zIndex: 1,
                  display: "block",
                }}
              >
                {pendingFallback}
              </span>
            ) : pendingFinancialPlaceholder && financialTheme ? (
              <span aria-hidden="true" data-brand-pending-placeholder={kind} style={{ position: "absolute", inset: 0 }}>
                <FinancialBrandFallback label={label} monogram={financialMonogram} sizePx={sizePx} theme={financialTheme} pending />
              </span>
            ) : pendingAssetPlaceholder ? (
              <span
                aria-hidden="true"
                data-brand-pending-placeholder={kind}
                style={{
                  display: "grid",
                  placeItems: "center",
                  lineHeight: 1,
                  fontFamily: T.font.sans,
                  fontSize: pendingAssetPlaceholder ? Math.max(8, Math.round(sizePx * (monogram.length > 3 ? 0.18 : 0.28))) : undefined,
                  fontWeight: pendingAssetPlaceholder ? 950 : undefined,
                  letterSpacing: pendingAssetPlaceholder ? 0 : undefined,
                  textAlign: "center",
                  position: "relative",
                  zIndex: 1,
                }}
              >
                {monogram}
              </span>
            ) : visibleBrandGlyph ? (
              <span
                aria-hidden="true"
                style={{
                  display: "grid",
                  placeItems: "center",
                  lineHeight: 1,
                  fontFamily: T.font.sans,
                  fontSize: Math.max(8, Math.round(sizePx * (visibleBrandGlyph.label.length > 2 ? 0.22 : 0.38))),
                  fontWeight: visibleBrandGlyph.weight || 950,
                  letterSpacing: visibleBrandGlyph.label.length > 2 ? "-0.05em" : 0,
                  textAlign: "center",
                  position: "relative",
                  transform: "translateY(0.5px)",
                  zIndex: 1,
                }}
              >
                <span>{visibleBrandGlyph.label}</span>
                {visibleBrandGlyph.subLabel && sizePx >= 32 ? (
                  <span
                    style={{
                      marginTop: 1,
                      fontSize: Math.max(6, Math.round(sizePx * 0.16)),
                      fontWeight: 950,
                      letterSpacing: "0.04em",
                      opacity: 0.82,
                    }}
                  >
                    {visibleBrandGlyph.subLabel}
                  </span>
                ) : null}
              </span>
            ) : VisibleCategoryIcon ? (
              <VisibleCategoryIcon aria-hidden="true" size={Math.max(13, Math.round(sizePx * 0.48))} color={visibleCategoryColor} strokeWidth={2} />
            ) : (
              <span
                aria-hidden="true"
                style={{
                  fontFamily: T.font.sans,
                  fontSize: Math.max(10, Math.round(sizePx * (monogram.length > 1 ? 0.31 : 0.42))),
                  fontWeight: 950,
                  lineHeight: 1,
                  letterSpacing: 0,
                  textAlign: "center",
                  position: "relative",
                  transform: "translateY(0.5px)",
                  zIndex: 1,
                }}
              >
                {monogram}
              </span>
            )
          ) : null}
          <img
            ref={imageRef}
            src={renderedSrc || undefined}
            alt=""
            loading={imageLoading}
            decoding="async"
            width={sizePx}
            height={sizePx}
            onError={() => {
              if (persistentSource.fallBackToNetwork()) return;
              markImageSourceFailed(src);
            }}
            onLoad={() => {
              persistentSource.markLoaded();
              markImageSourceLoaded(src);
            }}
            style={{
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              display: "block",
              borderRadius: "inherit",
              objectFit: resolvedImageFit,
              objectPosition: "center",
              opacity: imageLoaded ? 1 : 0,
              padding: imagePadding,
              boxSizing: "border-box",
              transform: "translateZ(0)",
              backfaceVisibility: "hidden",
              zIndex: 2,
            }}
          />
        </>
      ) : terminalFallback ? (
        <span
          aria-hidden="true"
          data-brand-terminal-fallback="custom"
          style={{
            position: "absolute",
            inset: 0,
            display: "block",
          }}
        >
          {terminalFallback}
        </span>
      ) : financialTheme ? (
        <FinancialBrandFallback label={label} monogram={financialMonogram} sizePx={sizePx} theme={financialTheme} />
      ) : brandGlyph ? (
        <span
          aria-hidden="true"
          style={{
            display: "grid",
            placeItems: "center",
            lineHeight: 1,
            fontFamily: T.font.sans,
            fontSize: Math.max(8, Math.round(sizePx * (brandGlyph.label.length > 2 ? 0.22 : 0.38))),
            fontWeight: brandGlyph.weight || 950,
            letterSpacing: brandGlyph.label.length > 2 ? "-0.05em" : 0,
            textAlign: "center",
            transform: "translateY(0.5px)",
          }}
        >
          <span>{brandGlyph.label}</span>
          {brandGlyph.subLabel && sizePx >= 32 ? (
            <span
              style={{
                marginTop: 1,
                fontSize: Math.max(6, Math.round(sizePx * 0.16)),
                fontWeight: 950,
                letterSpacing: "0.04em",
                opacity: 0.82,
              }}
            >
              {brandGlyph.subLabel}
            </span>
          ) : null}
        </span>
      ) : CategoryIcon ? (
        <CategoryIcon aria-hidden="true" size={Math.max(13, Math.round(sizePx * 0.48))} color={categoryColor} strokeWidth={2} />
      ) : (
        <span
          aria-hidden="true"
          style={{
            fontFamily: T.font.sans,
            fontSize: Math.max(10, Math.round(sizePx * (monogram.length > 1 ? 0.31 : 0.42))),
            fontWeight: 950,
            lineHeight: 1,
            letterSpacing: 0,
            textAlign: "center",
            transform: "translateY(0.5px)",
          }}
        >
          {monogram}
        </span>
      )}
    </span>
  );
}

export default BrandMark;
