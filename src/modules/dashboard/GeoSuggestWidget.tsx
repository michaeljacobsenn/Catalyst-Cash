import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Card } from "../../types/index.js";
import { T } from "../constants.js";
import { usePortfolio } from "../contexts/PortfolioContext.js";
import { useSettings } from "../contexts/SettingsContext.js";
import { haptic } from "../haptics.js";
import {
  AlertCircle,
  BadgePercent,
  CheckCircle2,
  ChevronRight,
  MapPin,
  Navigation,
  RefreshCw,
  Store,
  X,
} from "../icons";
import {
  fetchCurrentNativeNearbyMerchantCandidates,
  fetchNearbyMerchantCandidates,
  formatNearbyDistance,
  type CurrentNearbyLookupResult,
  type NearbyMerchantCandidate,
} from "../nearbyMerchants.js";
import RewardCardVisual from "../RewardCardVisual.js";
import { loadRewardDecisionContext } from "../rewardsDecisionContext.js";
import type { RewardOffer } from "../rewardOffers.js";
import {
  buildNearbyRewardIntelligence,
  type NearbyRewardIntelligence,
} from "../rewardsBillsIntelligence.js";
import type { SignupBonusProgress } from "../signupBonuses.js";
import { Badge, Card as SurfaceCard } from "../ui.js";

type GeoSuggestStatus = "idle" | "locating" | "fetching" | "choosing" | "success" | "error";

interface RewardSuggestion {
  multiplier: number;
  currency: string;
  effectiveYield: number;
  rewardNotes?: string | null;
}

type SuggestedCard = Card & RewardSuggestion;
type NearbyChoice = NearbyMerchantCandidate & {
  bestCard: SuggestedCard | null;
  intelligence: NearbyRewardIntelligence | null;
};
type NearbyRadiusMeters = 400 | 800 | 1200;
type NearbyPosition = { latitude: number; longitude: number; accuracyMeters: number | null };

interface GeoSuggestWidgetProps {
  onMerchantSelect?: (merchant: { name: string; category: string; color?: string | null }) => void;
  prominent?: boolean;
}

const NEARBY_RADIUS_OPTIONS: Array<{ label: string; value: NearbyRadiusMeters; detail: string }> = [
  { label: "Within 0.25 mi", value: 400, detail: "Closest merchants" },
  { label: "Within 0.5 mi", value: 800, detail: "Balanced search" },
  { label: "Within 0.75 mi", value: 1200, detail: "More choices" },
];
const DEFAULT_NEARBY_RADIUS_OPTION: { label: string; value: NearbyRadiusMeters; detail: string } = {
  label: "Within 0.5 mi",
  value: 800,
  detail: "Balanced search",
};
const NEARBY_GEO_TIMEOUT_MS = 14000;
const NEARBY_LOOKUP_TIMEOUT_MS = 17000;

function getRadiusOption(value: NearbyRadiusMeters) {
  return NEARBY_RADIUS_OPTIONS.find((option) => option.value === value) || DEFAULT_NEARBY_RADIUS_OPTION;
}

function RadiusDropdown({
  value,
  onChange,
  disabled = false,
}: {
  value: NearbyRadiusMeters;
  onChange: (value: NearbyRadiusMeters) => void;
  disabled?: boolean;
}) {
  const selected = getRadiusOption(value);
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "34px minmax(0, 1fr) minmax(148px, 1fr)",
        alignItems: "center",
        gap: 11,
        padding: "10px",
        borderRadius: 20,
        background: `linear-gradient(135deg, ${T.bg.surface}, ${T.bg.card} 58%, ${T.accent.primary}10)`,
        border: `1px solid ${T.accent.primary}24`,
        boxShadow: "inset 0 1px 0 rgba(255,255,255,0.045), 0 10px 26px rgba(0,0,0,0.16)",
        minWidth: 0,
      }}
    >
      <div
        style={{
          width: 34,
          height: 34,
          borderRadius: 12,
          background: `${T.accent.primary}16`,
          border: `1px solid ${T.accent.primary}24`,
          color: T.accent.primary,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <MapPin size={15} />
      </div>
      <div style={{ minWidth: 0 }}>
        <div
          style={{
            fontSize: 10,
            color: T.text.dim,
            fontWeight: 850,
            textTransform: "uppercase",
            letterSpacing: "0.08em",
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
          }}
        >
          Range
        </div>
        <div
          style={{
            fontSize: 11.5,
            color: T.text.secondary,
            lineHeight: 1.25,
            marginTop: 3,
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
          }}
        >
          {selected.detail}
        </div>
      </div>
      <label
        style={{
          position: "relative",
          display: "inline-flex",
          alignItems: "center",
          minWidth: 0,
        }}
      >
        <select
          aria-label="Nearby search range"
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(Number(event.target.value) as NearbyRadiusMeters)}
          style={{
            width: "100%",
            minHeight: 40,
            appearance: "none",
            WebkitAppearance: "none",
            border: `1px solid ${T.accent.primary}45`,
            borderRadius: 15,
            background: disabled
              ? `linear-gradient(180deg, ${T.bg.card}, ${T.bg.surface})`
              : `linear-gradient(180deg, ${T.accent.primary}20, ${T.accent.primary}12)`,
            color: disabled ? T.text.dim : T.text.primary,
            padding: "0 31px 0 12px",
            fontSize: 12.5,
            fontWeight: 850,
            cursor: disabled ? "not-allowed" : "pointer",
            outline: "none",
            boxShadow: disabled ? "none" : "inset 0 1px 0 rgba(255,255,255,0.06)",
          }}
        >
          {NEARBY_RADIUS_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <ChevronRight
          size={14}
          color={disabled ? T.text.dim : T.accent.primary}
          style={{
            position: "absolute",
            right: 10,
            pointerEvents: "none",
            transform: "rotate(90deg)",
          }}
        />
      </label>
    </div>
  );
}

function formatRewardLabel(card: SuggestedCard | null) {
  if (!card) return "See best card";
  const multiplier = Number(card.multiplier || 0);
  if (card.currency === "CASH") return `${multiplier}% cash back`;
  return `${multiplier}x points`;
}

function formatRewardChipLabel(card: SuggestedCard | null) {
  if (!card) return "Compare";
  const multiplier = Number(card.multiplier || 0);
  if (card.currency === "CASH") return `${multiplier}%`;
  return `${multiplier}x`;
}

function formatCategoryLabel(category: string) {
  return String(category || "catch-all")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

const CATEGORY_TONES: Record<string, string> = {
  dining: "#FB7185",
  groceries: "#36D399",
  gas: "#F97316",
  travel: "#60A5FA",
  transit: "#22D3EE",
  streaming: "#A78BFA",
  pharmacy: "#34D399",
  drugstores: "#34D399",
  online_shopping: "#A78BFA",
  wholesale_clubs: "#C084FC",
  catch_all: "#7DD3FC",
  "catch-all": "#7DD3FC",
};

function getCategoryTone(category: string) {
  const normalized = String(category || "catch-all").toLowerCase();
  return CATEGORY_TONES[normalized] || CATEGORY_TONES["catch-all"];
}

function formatNearbyDescriptor(descriptor: string | null | undefined) {
  if (!descriptor) return "";
  const normalized = descriptor.trim().toLowerCase();
  const labels: Record<string, string> = {
    doityourself: "Hardware",
    "do it yourself": "Hardware",
    fast_food: "Fast Food",
    department_store: "Department Store",
    car_rental: "Car Rental",
  };
  return labels[normalized] || descriptor;
}

function getNearbyChoiceRankScore(choice: NearbyChoice, index: number) {
  const yieldValue = Number(choice.bestCard?.effectiveYield || 0);
  const multiplier = Number(choice.bestCard?.multiplier || 0);
  const isCatchAll = choice.category === "catch-all";
  const categorySpecificWeight = isCatchAll ? 0 : 160;
  const intelligenceWeight = Number(choice.intelligence?.recommendationScore || 0);
  const rewardWeight = intelligenceWeight || yieldValue * 90 + multiplier * 12;
  const confidenceWeight = choice.confidence === "high" ? 55 : choice.confidence === "medium" ? 30 : 0;
  const distanceWeight =
    choice.distanceMeters == null ? 0 : Math.max(0, 900 - Math.min(choice.distanceMeters, 900)) / 9;
  const originalOrderWeight = Math.max(0, 12 - index);
  return rewardWeight + categorySpecificWeight + confidenceWeight + distanceWeight + originalOrderWeight;
}

export default function GeoSuggestWidget({ onMerchantSelect, prominent = false }: GeoSuggestWidgetProps) {
  const { cards } = usePortfolio();
  const { financialConfig } = useSettings();
  const [status, setStatus] = useState<GeoSuggestStatus>("idle");
  const [errorMsg, setErrorMsg] = useState("");
  const [locationName, setLocationName] = useState("");
  const [category, setCategory] = useState("");
  const [bestCard, setBestCard] = useState<SuggestedCard | null>(null);
  const [selectedChoice, setSelectedChoice] = useState<NearbyChoice | null>(null);
  const [choices, setChoices] = useState<NearbyChoice[]>([]);
  const [radiusMeters, setRadiusMeters] = useState<NearbyRadiusMeters>(800);
  const [lastPosition, setLastPosition] = useState<NearbyPosition | null>(null);
  const [activeOffers, setActiveOffers] = useState<RewardOffer[]>([]);
  const [signupBonusProgress, setSignupBonusProgress] = useState<SignupBonusProgress[]>([]);
  const nearbyRequestIdRef = useRef(0);
  const nearbyTimeoutRef = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);

  const activeCreditCards = cards.filter((card) => card.type === "credit" || !card.type);
  const customValuations = financialConfig?.customValuations || {};

  const getIntelligenceForCandidate = (candidate: NearbyMerchantCandidate) => {
    return buildNearbyRewardIntelligence({
      candidate,
      cards: activeCreditCards,
      customValuations,
      activeOffers,
      signupBonusProgress,
    });
  };

  const clearNearbyTimeout = () => {
    if (nearbyTimeoutRef.current) {
      globalThis.clearTimeout(nearbyTimeoutRef.current);
      nearbyTimeoutRef.current = null;
    }
  };

  const armNearbyTimeout = (requestId: number, message: string, timeoutMs: number) => {
    clearNearbyTimeout();
    nearbyTimeoutRef.current = globalThis.setTimeout(() => {
      if (nearbyRequestIdRef.current !== requestId) return;
      nearbyRequestIdRef.current += 1;
      nearbyTimeoutRef.current = null;
      setErrorMsg(message);
      setStatus("error");
    }, timeoutMs);
  };

  useEffect(() => clearNearbyTimeout, []);

  useEffect(() => {
    let isCancelled = false;
    void loadRewardDecisionContext({ cards: activeCreditCards, customValuations }).then((context) => {
      if (isCancelled) return;
      setActiveOffers(context.activeOffers);
      setSignupBonusProgress(context.signupBonusProgress);
    }).catch(() => {
      if (isCancelled) return;
      setActiveOffers([]);
      setSignupBonusProgress([]);
    });
    return () => {
      isCancelled = true;
    };
  }, [cards, financialConfig?.customValuations]);

  const applyNearbyLookup = (lookup: Pick<CurrentNearbyLookupResult, "areaLabel" | "candidates">, requestId: number) => {
    const resolvedChoices = lookup.candidates
      .map((candidate, index) => ({
        choice: (() => {
          const intelligence = getIntelligenceForCandidate(candidate);
          return {
            ...candidate,
            bestCard: intelligence.bestCard as SuggestedCard | null,
            intelligence,
          };
        })(),
        index,
      }))
      .sort(
        (left, right) =>
          getNearbyChoiceRankScore(right.choice, right.index) - getNearbyChoiceRankScore(left.choice, left.index)
      )
      .map((entry) => entry.choice);

    if (resolvedChoices.length === 0) {
      throw new Error("No nearby businesses found in this range.");
    }

    if (nearbyRequestIdRef.current !== requestId) return;
    clearNearbyTimeout();
    setLocationName(lookup.areaLabel || "Nearby");
    setChoices(resolvedChoices);
    setStatus("choosing");
    haptic.success();
  };

  const resetState = () => {
    nearbyRequestIdRef.current += 1;
    clearNearbyTimeout();
    setStatus("idle");
    setErrorMsg("");
    setLocationName("");
    setCategory("");
    setBestCard(null);
    setSelectedChoice(null);
    setChoices([]);
  };

  const commitSelection = (choice: NearbyChoice) => {
    nearbyRequestIdRef.current += 1;
    clearNearbyTimeout();
    setSelectedChoice(choice);
    setLocationName(choice.areaLabel || choice.name);
    setCategory(choice.category);
    setBestCard(choice.bestCard);
    setStatus("success");
    haptic.success();
    onMerchantSelect?.({
      name: choice.name,
      category: choice.category,
      color: choice.color || null,
    });
  };

  const runNearbyLookup = async (
    position: NearbyPosition,
    nextRadiusMeters: NearbyRadiusMeters,
    clearChoices = true,
    requestId = nearbyRequestIdRef.current + 1
  ) => {
    nearbyRequestIdRef.current = requestId;
    armNearbyTimeout(requestId, "Nearby lookup took too long. Try a smaller search area or retry.", NEARBY_LOOKUP_TIMEOUT_MS);
    setStatus("fetching");
    setErrorMsg("");
    if (clearChoices) setChoices([]);
    setSelectedChoice(null);
    const lookup = await fetchNearbyMerchantCandidates({
      latitude: position.latitude,
      longitude: position.longitude,
      accuracyMeters: position.accuracyMeters,
      radiusMeters: nextRadiusMeters,
      limit: 12,
    });
    applyNearbyLookup(lookup, requestId);
  };

  const handleLocate = () => {
    if (activeCreditCards.length === 0) {
      setErrorMsg("Add cards in Portfolio first.");
      setStatus("error");
      return;
    }
    haptic.selection();
    const requestId = nearbyRequestIdRef.current + 1;
    nearbyRequestIdRef.current = requestId;
    armNearbyTimeout(requestId, "Location lookup took too long. Retry nearby or check Location Services.", NEARBY_GEO_TIMEOUT_MS);
    setStatus("locating");
    setErrorMsg("");
    setChoices([]);
    setSelectedChoice(null);

    const runWebLocationFallback = () => {
      if (!navigator.geolocation) {
        clearNearbyTimeout();
        setErrorMsg("Location services are unavailable on this device.");
        setStatus("error");
        return;
      }

      navigator.geolocation.getCurrentPosition(
        async (position) => {
          if (nearbyRequestIdRef.current !== requestId) return;
          const nextPosition = {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            accuracyMeters: position.coords.accuracy ?? null,
          };
          setLastPosition(nextPosition);
          try {
            await runNearbyLookup(nextPosition, radiusMeters, true, requestId);
          } catch (error: unknown) {
            if (nearbyRequestIdRef.current !== requestId) return;
            clearNearbyTimeout();
            setErrorMsg(error instanceof Error ? error.message : "Nearby suggestions are unavailable.");
            setStatus("error");
          }
        },
        (geoError) => {
          if (nearbyRequestIdRef.current !== requestId) return;
          clearNearbyTimeout();
          setErrorMsg(
            geoError.code === geoError.PERMISSION_DENIED
              ? "Location access was denied."
              : "We could not determine your location."
          );
          setStatus("error");
        },
        { timeout: 12000, enableHighAccuracy: true, maximumAge: 0 }
      );
    };

    void fetchCurrentNativeNearbyMerchantCandidates({
      radiusMeters,
      limit: 12,
    })
      .then((lookup) => {
        if (nearbyRequestIdRef.current !== requestId) return;
        if (!lookup) {
          runWebLocationFallback();
          return;
        }
        setLastPosition(lookup.position);
        applyNearbyLookup(lookup, requestId);
      })
      .catch((error: unknown) => {
        if (nearbyRequestIdRef.current !== requestId) return;
        clearNearbyTimeout();
        setErrorMsg(error instanceof Error ? error.message : "Nearby suggestions are unavailable.");
        setStatus("error");
      });

    return;
  };

  const handleRadiusChange = (nextRadiusMeters: NearbyRadiusMeters) => {
    setRadiusMeters(nextRadiusMeters);
    if (!lastPosition || status === "idle" || status === "locating" || status === "fetching") return;
    haptic.selection();
    void runNearbyLookup(lastPosition, nextRadiusMeters, false).catch((error: unknown) => {
      clearNearbyTimeout();
      setErrorMsg(error instanceof Error ? error.message : "Nearby suggestions are unavailable.");
      setStatus("error");
    });
  };

  if (activeCreditCards.length === 0 && status === "idle") return null;
  const isRefreshingNearby = status === "fetching" && choices.length > 0;
  const renderProminentLocatorPanel = ({
    tone = T.accent.emerald,
    icon,
    title,
    copy,
    action,
    rangeDisabled = false,
    message,
  }: {
    tone?: string;
    icon: ReactNode;
    title: string;
    copy: string;
    action: ReactNode;
    rangeDisabled?: boolean;
    message?: string;
  }) => (
    <div
      style={{
        width: "100%",
        display: "grid",
        gap: 10,
        padding: 14,
        borderRadius: 22,
        background: `linear-gradient(180deg, ${T.bg.surface}, ${T.bg.card})`,
        border: `1px solid ${T.border.subtle}`,
        boxShadow: "inset 0 1px 0 rgba(255,255,255,0.04)",
      }}
    >
      <div
        style={{
          width: "100%",
          display: "grid",
          gridTemplateColumns: "40px minmax(0, 1fr) auto",
          alignItems: "center",
          gap: 12,
          color: T.text.primary,
          textAlign: "left",
        }}
      >
        <span
          style={{
            width: 40,
            height: 40,
            borderRadius: 14,
            background: `${tone}14`,
            border: `1px solid ${tone}24`,
            color: tone,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {icon}
        </span>
        <span style={{ minWidth: 0 }}>
          <span style={{ display: "block", fontSize: 14, fontWeight: 850, color: T.text.primary, letterSpacing: "-0.01em" }}>
            {title}
          </span>
          <span style={{ display: "block", fontSize: 11.5, color: T.text.secondary, lineHeight: 1.35, marginTop: 3 }}>
            {copy}
          </span>
        </span>
        {action}
      </div>
      <RadiusDropdown value={radiusMeters} onChange={handleRadiusChange} disabled={rangeDisabled} />
      {message ? (
        <span style={{ fontSize: 11.5, color: T.text.dim, lineHeight: 1.4, padding: "0 2px" }}>
          {message}
        </span>
      ) : null}
    </div>
  );

  if (status === "idle") {
    if (prominent) {
      return renderProminentLocatorPanel({
        icon: <MapPin size={18} />,
        title: "Search Nearby",
        copy: "Find nearby places, pick the merchant, then rank your wallet.",
        action: (
          <button
            type="button"
            onClick={handleLocate}
            className="hover-btn"
            style={{
              minHeight: 36,
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              padding: "0 12px",
              borderRadius: 14,
              border: `1px solid ${T.accent.emerald}30`,
              background: `${T.accent.emerald}12`,
              color: T.accent.emerald,
              fontSize: 12,
              fontWeight: 850,
              cursor: "pointer",
              whiteSpace: "nowrap",
            }}
          >
            Scan <ChevronRight size={14} />
          </button>
        ),
      });
    }

    return (
      <button
        type="button"
        onClick={handleLocate}
        className="hover-btn"
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          padding: "8px 12px",
          borderRadius: 20,
          background: `${T.accent.emerald}10`,
          border: `1px solid ${T.accent.emerald}25`,
          color: T.accent.emerald,
          fontSize: 12,
          fontWeight: 700,
          cursor: "pointer",
          transition: "transform .2s, opacity .2s, background-color .2s, border-color .2s, color .2s, box-shadow .2s",
        }}
      >
        <MapPin size={13} />
        Nearby
      </button>
    );
  }

  if ((status === "locating" || status === "fetching") && choices.length === 0) {
    if (prominent) {
      return renderProminentLocatorPanel({
        tone: T.accent.emerald,
        icon: (
          <div className="spin" style={{ display: "flex" }}>
            <Navigation size={18} />
          </div>
        ),
        title: status === "locating" ? "Locating nearby places" : "Searching the area",
        copy: status === "locating" ? "Getting your current position." : "Checking nearby merchants in your selected range.",
        rangeDisabled: true,
        action: (
          <div
            style={{
              minHeight: 36,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 7,
              padding: "0 12px",
              borderRadius: 14,
              background: `${T.accent.emerald}10`,
              border: `1px solid ${T.accent.emerald}25`,
              color: T.accent.emerald,
              fontSize: 12,
              fontWeight: 850,
              whiteSpace: "nowrap",
            }}
          >
            <div className="spin" style={{ display: "flex" }}>
              <Navigation size={13} />
            </div>
            {status === "locating" ? "Locating" : "Finding"}
          </div>
        ),
      });
    }

    return (
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          padding: "8px 12px",
          borderRadius: 20,
          background: `${T.accent.emerald}10`,
          border: `1px solid ${T.accent.emerald}25`,
          color: T.accent.emerald,
          fontSize: 12,
          fontWeight: 700,
        }}
      >
        <div className="spin" style={{ display: "flex" }}>
          <Navigation size={12} />
        </div>
        {status === "locating" ? "Locating…" : "Finding nearby…"}
      </div>
    );
  }

  if (status === "error") {
    if (prominent) {
      return renderProminentLocatorPanel({
        tone: T.status.red,
        icon: <AlertCircle size={18} />,
        title: "Search Nearby",
        copy: "Nearby lookup needs another try.",
        message: errorMsg || "Nearby suggestions are unavailable.",
        action: (
          <button
            type="button"
            onClick={handleLocate}
            title={errorMsg || "Retry nearby suggestions"}
            className="hover-btn"
            style={{
              minHeight: 36,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 7,
              padding: "0 12px",
              borderRadius: 14,
              background: `${T.status.red}10`,
              border: `1px solid ${T.status.red}25`,
              color: T.status.red,
              fontSize: 12,
              fontWeight: 850,
              cursor: "pointer",
              whiteSpace: "nowrap",
            }}
          >
            Retry
          </button>
        ),
      });
    }

    return (
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", width: prominent ? "100%" : "auto" }}>
        <button
          type="button"
          onClick={handleLocate}
          title={errorMsg || "Retry nearby suggestions"}
          className="hover-btn"
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            padding: "8px 12px",
            borderRadius: 20,
            background: `${T.status.red}10`,
            border: `1px solid ${T.status.red}25`,
            color: T.status.red,
            fontSize: 12,
            fontWeight: 700,
            cursor: "pointer",
          }}
        >
          <AlertCircle size={12} />
          Retry nearby
        </button>
        <RadiusDropdown value={radiusMeters} onChange={handleRadiusChange} />
        {prominent && errorMsg ? (
          <span style={{ width: "100%", fontSize: 11, color: T.text.dim, lineHeight: 1.4, padding: "0 2px" }}>
            {errorMsg}
          </span>
        ) : null}
      </div>
    );
  }

  if (status === "choosing" || isRefreshingNearby) {
    return (
      <SurfaceCard
        variant="glass"
        style={{
          width: "100%",
          padding: "13px 12px 12px",
          borderRadius: 22,
          display: "grid",
          gap: 11,
        }}
      >
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 9 }}>
          <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", gap: 10, alignItems: "start" }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 10, fontWeight: 800, color: T.text.dim, textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 4 }}>
                Nearby places
              </div>
              <div style={{ fontSize: 15, fontWeight: 800, color: T.text.primary, letterSpacing: "-0.02em" }}>
                {isRefreshingNearby ? "Updating nearby places" : "Choose your place"}
              </div>
              <div style={{ fontSize: 11.5, color: T.text.secondary, lineHeight: 1.42, marginTop: 5 }}>
                {choices.length > 1
                  ? locationName
                    ? `${choices.length} places found near ${locationName}.`
                    : `${choices.length} nearby places found.`
                  : locationName
                    ? `One nearby place found near ${locationName}.`
                    : "One nearby place found."} Pick the exact merchant to rank your cards.
              </div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <button
                type="button"
                aria-label="Refresh nearby places"
                title="Refresh nearby places"
                onClick={handleLocate}
                className="hover-btn"
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 12,
                  background: T.bg.surface,
                  border: `1px solid ${T.border.subtle}`,
                  color: T.text.secondary,
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: "pointer",
                }}
              >
                <RefreshCw size={13} />
              </button>
              <button
                type="button"
                aria-label="Dismiss nearby places"
                title="Dismiss nearby places"
                onClick={resetState}
                className="hover-btn"
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 12,
                  background: T.bg.surface,
                  border: `1px solid ${T.border.subtle}`,
                  color: T.text.secondary,
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: "pointer",
                }}
              >
                <X size={13} />
              </button>
            </div>
          </div>
          <div style={{ minWidth: 0 }}>
            <RadiusDropdown value={radiusMeters} onChange={handleRadiusChange} disabled={status === "fetching"} />
          </div>
        </div>

        <div style={{ display: "grid", gap: 8 }}>
          {choices.map((choice, index) => {
            const categoryTone = getCategoryTone(choice.category);
            return (
              <button
                key={choice.id}
                type="button"
                onClick={() => commitSelection(choice)}
                className="hover-btn"
                style={{
                  width: "100%",
                  padding: "11px 12px",
                  borderRadius: 17,
                  border: `1px solid ${index === 0 ? `${categoryTone}30` : `${categoryTone}18`}`,
                  background: index === 0
                    ? `linear-gradient(180deg, ${categoryTone}0F, ${T.bg.card})`
                    : `linear-gradient(180deg, ${categoryTone}07, ${T.bg.card})`,
                  textAlign: "left",
                  display: "grid",
                  gridTemplateColumns: "40px minmax(0, 1fr) auto",
                  gridTemplateRows: "auto auto",
                  columnGap: 10,
                  rowGap: 7,
                  alignItems: "center",
                  cursor: "pointer",
                }}
              >
                <div
                  style={{
                    gridRow: "1 / span 2",
                    width: 40,
                    height: 40,
                    borderRadius: 14,
                    background: `${categoryTone}18`,
                    color: categoryTone,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Store size={16} />
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 14, fontWeight: 850, color: T.text.primary, lineHeight: 1.15, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {choice.name}
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", marginTop: 4 }}>
                    <Badge
                      variant="outline"
                      style={{
                        color: categoryTone,
                        borderColor: `${categoryTone}40`,
                        background: `${categoryTone}12`,
                      }}
                    >
                      {formatCategoryLabel(choice.category)}
                    </Badge>
                    {index === 0 ? <Badge variant="green">Top match</Badge> : null}
                    {choice.intelligence?.confidenceLabel ? (
                      <Badge
                        variant="outline"
                        style={{
                          color: choice.intelligence.categoryConfidence === "low" ? T.text.secondary : T.accent.emerald,
                          borderColor: choice.intelligence.categoryConfidence === "low" ? `${T.text.dim}30` : `${T.accent.emerald}30`,
                          background: choice.intelligence.categoryConfidence === "low" ? `${T.text.dim}10` : `${T.accent.emerald}10`,
                        }}
                      >
                        {choice.intelligence.confidenceLabel}
                      </Badge>
                    ) : null}
                    <span style={{ fontSize: 11, color: T.text.dim, lineHeight: 1.25 }}>
                      {formatNearbyDistance(choice.distanceMeters)}
                      {formatNearbyDescriptor(choice.descriptor) ? ` · ${formatNearbyDescriptor(choice.descriptor)}` : ""}
                    </span>
                  </div>
                </div>
                <ChevronRight size={16} color={T.text.dim} style={{ justifySelf: "center" }} />
                <div style={{ gridColumn: "2 / 3", display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                  <BadgePercent size={13} color={T.accent.emerald} style={{ flexShrink: 0 }} />
                  <span style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.35, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {choice.bestCard ? `Use ${choice.bestCard.name} · ${choice.intelligence?.reason || "best wallet match"}` : "Open rewards ranking"}
                  </span>
                </div>
                <span style={{ gridColumn: "3 / 4", fontSize: 13, fontWeight: 900, color: T.accent.emerald, whiteSpace: "nowrap", justifySelf: "end" }}>
                  {formatRewardChipLabel(choice.bestCard)}
                </span>
                {choice.intelligence?.edgeLabel ? (
                  <span
                    style={{
                      gridColumn: "2 / 4",
                      fontSize: 10.5,
                      color: T.text.dim,
                      lineHeight: 1.25,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {choice.intelligence.edgeLabel}
                    {choice.intelligence.freshness.status === "stale" ? " · catalog refresh recommended" : ""}
                  </span>
                ) : null}
                {!choice.intelligence?.edgeLabel && choice.intelligence?.confidenceReasons?.[0] ? (
                  <span
                    style={{
                      gridColumn: "2 / 4",
                      fontSize: 10.5,
                      color: T.text.dim,
                      lineHeight: 1.25,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {choice.intelligence.confidenceReasons.slice(0, 2).join(" · ")}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </SurfaceCard>
    );
  }

  if (status === "success" && selectedChoice && onMerchantSelect) {
    return (
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            padding: "8px 12px",
            borderRadius: 999,
            background: `${T.accent.emerald}10`,
            border: `1px solid ${T.accent.emerald}25`,
            color: T.accent.emerald,
            fontSize: 12,
            fontWeight: 700,
          }}
        >
          <CheckCircle2 size={12} />
          Nearby: {selectedChoice.name}
        </div>
        <button
          type="button"
          onClick={() => setStatus("choosing")}
          className="hover-btn"
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            padding: "8px 12px",
            borderRadius: 999,
            background: T.bg.surface,
            border: `1px solid ${T.border.subtle}`,
            color: T.text.secondary,
            fontSize: 12,
            fontWeight: 700,
            cursor: "pointer",
          }}
        >
          Change
        </button>
      </div>
    );
  }

  if (status === "success" && bestCard && selectedChoice) {
    return (
      <SurfaceCard
        variant="glass"
        style={{
          width: "100%",
          padding: "14px",
          borderRadius: 22,
          display: "grid",
          gap: 12,
        }}
      >
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 6 }}>
              <MapPin size={11} color={T.accent.emerald} />
              <span style={{ fontSize: 11, fontWeight: 700, color: T.text.secondary }}>
                {selectedChoice.name}
              </span>
            </div>
            <div style={{ fontSize: 15, fontWeight: 800, color: T.text.primary, letterSpacing: "-0.02em" }}>
              Use {bestCard.name}
            </div>
            <div style={{ fontSize: 11.5, color: T.text.secondary, lineHeight: 1.45, marginTop: 6 }}>
              {selectedChoice.intelligence?.reason || `Best return nearby for ${formatCategoryLabel(category)} at ${formatRewardLabel(bestCard)}.`}
              {selectedChoice.intelligence?.edgeLabel ? ` ${selectedChoice.intelligence.edgeLabel}.` : ""}
            </div>
            {selectedChoice.intelligence?.confidenceReasons?.length ? (
              <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
                {selectedChoice.intelligence.confidenceReasons.slice(0, 3).map((reason) => (
                  <Badge key={reason} variant="outline" style={{ color: T.text.secondary, borderColor: `${T.border.default}`, background: `${T.bg.elevated}` }}>
                    {reason}
                  </Badge>
                ))}
              </div>
            ) : null}
            {selectedChoice.intelligence?.freshness.status === "stale" ? (
              <div style={{ fontSize: 10.5, color: T.text.dim, lineHeight: 1.35, marginTop: 6 }}>
                {selectedChoice.intelligence.freshness.detail}
              </div>
            ) : null}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <button
              type="button"
              aria-label="Refresh nearby result"
              title="Refresh nearby result"
              onClick={handleLocate}
              className="hover-btn"
              style={{ background: "transparent", border: "none", color: T.text.dim, padding: 4, cursor: "pointer" }}
            >
              <RefreshCw size={13} />
            </button>
            <button
              type="button"
              aria-label="Dismiss nearby result"
              title="Dismiss nearby result"
              onClick={resetState}
              className="hover-btn"
              style={{ background: "transparent", border: "none", color: T.text.dim, padding: 4, cursor: "pointer" }}
            >
              <X size={13} />
            </button>
          </div>
        </div>

        <div style={{ width: 220, maxWidth: "100%" }}>
          <RewardCardVisual
            card={bestCard}
            size="compact"
            subtitle={formatCategoryLabel(category)}
            highlight={formatRewardLabel(bestCard)}
          />
        </div>
      </SurfaceCard>
    );
  }

  return null;
}
