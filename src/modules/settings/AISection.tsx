  import type { Dispatch,SetStateAction } from "react";
  import { Mono } from "../components.js";
  import { T } from "../constants.js";
  import { getAiUsageDisplayLabel } from "../aiUsageProfile.js";
  import { haptic } from "../haptics.js";
  import UiGlyph from "../UiGlyph.js";
  import { Card,Label } from "../ui.js";

type ProviderModel = {
  id: string;
  name: string;
  note?: string;
  tier?: string;
  badge?: string;
  disabled?: boolean;
  comingSoon?: boolean;
  poweredBy?: string;
};

type ProviderConfig = {
  id: string;
  name: string;
  models: ProviderModel[];
  [key: string]: unknown;
};

interface AISectionProps {
  activeMenu: string | null;
  aiModel: string;
  setAiModel: Dispatch<SetStateAction<string>>;
  setAiProvider: Dispatch<SetStateAction<string>>;
  currentProvider: ProviderConfig;
  selectedModel: ProviderModel;
  showUpgradeCta: boolean;
  showModelSelector: boolean;
  setShowPaywall: Dispatch<SetStateAction<boolean>>;
  apiKey?: string;
  setApiKey?: Dispatch<SetStateAction<string>>;
  handleProviderSelect?: (provider: ProviderConfig) => void;
  handleKeyChange?: (value: string) => void;
  isNonGemini?: boolean;
  hasApiKey?: boolean;
  showApiSetup?: boolean;
  setShowApiSetup?: Dispatch<SetStateAction<boolean>>;
  personalRules?: string;
  setPersonalRules?: Dispatch<SetStateAction<string>>;
}

const PRIVACY_URL = "https://catalystcash.app/privacy";


export default function AISection({
  activeMenu,
  aiModel,
  setAiModel,
  setAiProvider,
  currentProvider,
  selectedModel,
  showUpgradeCta,
  showModelSelector,
  setShowPaywall
}: AISectionProps) {
  const selectedModelTierLabel = selectedModel.tier === "pro" ? "PRO" : "FREE";
  const selectedModelTierStyle =
    selectedModel.tier === "pro"
      ? {
          color: "#FFD700",
          background: "linear-gradient(135deg, #FFD70020, #FFA50020)",
          border: "1px solid #FFD70030",
        }
      : {
          color: T.status.green,
          background: `${T.status.green}15`,
          border: `1px solid ${T.status.green}30`,
        };

  return (
    <Card
      style={{
        borderLeft: `3px solid ${T.accent.primary}40`,
        display: activeMenu === "ai" ? "block" : "none"
      }}
    >
      <Label>AI Provider</Label>

      {/* Backend info card */}
      <div
        style={{
          padding: "14px 16px",
          background: `${T.accent.emerald}10`,
          border: `1px solid ${T.accent.emerald}30`,
          borderRadius: T.radius.md,
          marginBottom: 14,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 14, fontWeight: 800, color: T.accent.emerald }}>
            <UiGlyph glyph="✨" size={14} color={T.accent.emerald} />
            Catalyst AI
          </span>
          <span
            style={{
              fontSize: 10,
              fontWeight: 700,
              color: T.accent.primary,
              fontFamily: T.font.mono,
              background: T.accent.primaryDim,
              padding: "2px 8px",
              borderRadius: 99,
            }}
          >
            ACTIVE
          </span>
        </div>
        <p style={{ margin: 0, fontSize: 12, color: T.text.secondary, lineHeight: 1.5 }}>
          Your scrubbed prompt is routed through our secure backend proxy and is not stored as a raw financial
          payload on our servers.
        </p>
        <div style={{ marginTop: 10, display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ fontSize: 10, fontFamily: T.font.mono, color: T.text.dim }}>SSE Streaming</span>
          <span style={{ width: 3, height: 3, borderRadius: "50%", background: T.text.muted }} />
          <span style={{ fontSize: 10, fontFamily: T.font.mono, color: T.text.dim }}>Zero Config</span>
          <span style={{ width: 3, height: 3, borderRadius: "50%", background: T.text.muted }} />
          <span style={{ fontSize: 10, fontFamily: T.font.mono, color: T.text.dim }}>PII Scrubbed</span>
        </div>
      </div>

      {showModelSelector ? (
        <>
          <span
            style={{
              fontSize: 11,
              color: T.text.dim,
              fontFamily: T.font.mono,
              fontWeight: 600,
              display: "block",
              marginBottom: 8,
            }}
          >
            AI MODEL
          </span>
          <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 8 }}>
            {currentProvider.models.map(m => {
              const active = aiModel === m.id;
              const isPro = m.tier === "pro";
              const locked = (isPro && !showModelSelector) || m.disabled || m.comingSoon;
              const badgeLabel = m.comingSoon ? "SOON" : m.badge || (isPro ? "PRO" : "FREE");
              const badgeStyle = m.comingSoon
                ? {
                    color: T.text.muted,
                    background: `${T.text.muted}15`,
                    border: `1px solid ${T.text.muted}30`,
                  }
                : badgeLabel === "PREMIUM"
                  ? {
                      color: "#F8E7A1",
                      background: "linear-gradient(135deg, #F8E7A120, #D4AF3720)",
                      border: "1px solid #D4AF3740",
                    }
                  : isPro
                    ? {
                        color: "#FFD700",
                        background: "linear-gradient(135deg, #FFD70020, #FFA50020)",
                        border: "1px solid #FFD70030",
                      }
                    : {
                        color: T.status.green,
                        background: `${T.status.green}15`,
                        border: `1px solid ${T.status.green}30`,
                      };
              return (
                <button type="button"
                  key={m.id}
                  onClick={() => {
                    if (locked) {
                      haptic.medium();
                      setShowPaywall(true);
                    } else {
                      haptic.light();
                      setAiModel(m.id);
                      setAiProvider("backend");
                    }
                  }}
                  style={{
                    padding: "10px 14px",
                    borderRadius: T.radius.md,
                    border: `1.5px solid ${active ? T.accent.primary : T.border.default}`,
                    background: active ? T.accent.primaryDim : T.bg.elevated,
                    textAlign: "left",
                    cursor: "pointer",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    transition: "transform .2s ease, opacity .2s ease, background-color .2s ease, border-color .2s ease, color .2s ease, box-shadow .2s ease",
                  }}
                >
                  <div>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <span
                        style={{
                          fontSize: 13,
                          fontWeight: active ? 700 : 600,
                          color: active ? T.accent.primary : T.text.primary,
                        }}
                      >
                        {m.name}
                      </span>
                      <span
                        style={{
                          fontSize: 8,
                          fontWeight: 800,
                          padding: "1px 6px",
                          borderRadius: 99,
                          letterSpacing: "0.06em",
                          ...badgeStyle,
                        }}
                      >
                        {badgeLabel}
                      </span>
                    </div>
                    <span style={{ fontSize: 10, color: T.text.dim, marginTop: 2, display: "block" }}>
                      {m.comingSoon ? "Coming soon" : m.note}
                    </span>
                    {m.poweredBy && (
                      <span
                        style={{
                          fontSize: 9,
                          color: T.text.muted,
                          marginTop: 1,
                          display: "block",
                          fontFamily: T.font.mono,
                          opacity: 0.7,
                        }}
                      >
                        Powered by {m.poweredBy}
                      </span>
                    )}
                  </div>
                  {active && (
                    <div
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: "50%",
                        background: T.accent.primary,
                        boxShadow: `0 0 8px ${T.accent.primary}80`,
                      }}
                    />
                  )}
                </button>
              );
            })}
          </div>
        </>
      ) : (
        <div
          style={{
            padding: "16px",
            background: `linear-gradient(180deg, ${T.accent.primary}10, ${T.bg.elevated})`,
            border: `1px solid ${T.border.default}`,
            borderRadius: T.radius.md,
            marginBottom: 14,
          }}
        >
          <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div
                style={{
                  fontSize: 10,
                  fontWeight: 700,
                  letterSpacing: "0.08em",
                  color: T.text.dim,
                  fontFamily: T.font.mono,
                  textTransform: "uppercase",
                  marginBottom: 7,
                }}
              >
                CURRENT ENGINE
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                <div style={{ fontSize: 13, fontWeight: 800, color: T.text.primary }}>{selectedModel.name}</div>
                <span
                  style={{
                    fontSize: 8,
                    fontWeight: 800,
                    padding: "1px 6px",
                    borderRadius: 99,
                    letterSpacing: "0.06em",
                    ...selectedModelTierStyle,
                  }}
                >
                  {selectedModelTierLabel}
                </span>
              </div>
              <div style={{ fontSize: 11, color: T.text.dim, marginTop: 6, lineHeight: 1.45 }}>
                {showUpgradeCta
                  ? "Free includes Catalyst AI automatically. Upgrade to unlock Catalyst AI CFO and Boardroom reasoning."
                  : "Pro includes three curated OpenAI engines: Nano for volume, CFO for default planning, and Boardroom for deep reasoning."}
              </div>
            </div>
            {showUpgradeCta ? (
              <button type="button"
                onClick={() => {
                  haptic.light();
                  setShowPaywall(true);
                }}
                style={{
                  border: `1px solid ${T.accent.primary}30`,
                  background: `${T.accent.primary}12`,
                  color: T.accent.primary,
                  borderRadius: 999,
                  padding: "8px 13px",
                  fontSize: 11,
                  fontWeight: 800,
                  cursor: "pointer",
                  whiteSpace: "nowrap",
                  flexShrink: 0,
                }}
              >
                Upgrade
              </button>
            ) : null}
          </div>
          <div
            style={{
              marginTop: 12,
              paddingTop: 10,
              borderTop: `1px solid ${T.border.subtle}`,
              display: "flex",
              flexWrap: "wrap",
              gap: 8,
            }}
          >
            {["Catalyst backend", "JSON output", "Streaming"].map(item => (
              <span
                key={item}
                style={{
                  fontSize: 10,
                  fontWeight: 700,
                  fontFamily: T.font.mono,
                  color: T.text.dim,
                  padding: "4px 8px",
                  borderRadius: 999,
                  border: `1px solid ${T.border.subtle}`,
                  background: `${T.bg.base}55`,
                }}
              >
                {item}
              </span>
            ))}
          </div>
        </div>
      )}
      


      <div style={{ paddingTop: 10 }}>
        <Label>System Info</Label>
        <div
          style={{
            padding: "10px 14px 14px",
            borderRadius: T.radius.md,
            border: `1px solid ${T.border.default}`,
            background: `${T.bg.elevated}d9`,
          }}
        >
          {[
            ["Version", "v1"],
            ["Provider", currentProvider.name],
            ["Model", `${selectedModel.name} · ${selectedModelTierLabel}`],
            ["Tokens", getAiUsageDisplayLabel()],
            ["Output", "JSON · Streaming"],
          ].map(([label, value]) => (
            <div
              key={label}
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                padding: "8px 0",
                borderBottom: `1px solid ${T.border.subtle}`,
              }}
            >
              <span style={{ fontSize: 12, fontWeight: 600 }}>{label}</span>
              <Mono size={11} color={T.text.dim}>
                {value}
              </Mono>
            </div>
          ))}
          <div style={{ paddingTop: 14 }}>
          <a
            href={PRIVACY_URL}
            target="_blank"
            rel="noreferrer"
            style={{
              width: "100%",
              padding: "10px 14px",
              borderRadius: T.radius.md,
              border: `1px solid ${T.border.default}`,
              background: T.bg.elevated,
              color: T.text.secondary,
              fontSize: 11,
              fontWeight: 700,
              cursor: "pointer",
              textDecoration: "none",
              display: "block",
            }}
          >
            Privacy Policy
          </a>
          </div>
        </div>
      </div>
    </Card>
  );
}
