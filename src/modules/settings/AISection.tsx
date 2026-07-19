  import type { Dispatch,SetStateAction } from "react";
  import { Mono } from "../components.js";
  import { T } from "../constants.js";
  import { haptic } from "../haptics.js";
  import { Bot } from "../icons";
  import UiGlyph from "../UiGlyph.js";
  import { Label } from "../ui.js";

type ProviderModel = {
  id: string;
  name: string;
  note?: string;
  tier?: string;
  badge?: string;
  disabled?: boolean;
  comingSoon?: boolean;
};

type ProviderConfig = {
  id: string;
  name: string;
  models: ProviderModel[];
  [key: string]: unknown;
};

interface AISectionProps {
  activeMenu: string | null;
  aiConsent: boolean;
  setAiConsent: Dispatch<SetStateAction<boolean>>;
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
  aiConsent,
  setAiConsent,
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
          background: "#FFD70014",
          border: "1px solid #FFD70030",
        }
      : {
          color: T.status.green,
          background: `${T.status.green}15`,
          border: `1px solid ${T.status.green}30`,
        };

  return (
    <section
      style={{
        display: activeMenu === "ai" ? "block" : "none",
        padding: "18px 2px 22px",
        borderTop: `1px solid ${T.accent.primary}32`,
        borderBottom: `1px solid ${T.border.subtle}`,
        background: "transparent",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: T.spacing.sm }}>
        <Bot size={16} color={T.text.secondary} strokeWidth={2} />
        <Label style={{ marginBottom: 0 }}>Catalyst AI</Label>
      </div>

      {/* Backend info card */}
      <div
        style={{
          padding: "14px 16px",
          background: "transparent",
          borderTop: `1px solid ${T.accent.emerald}32`,
          borderBottom: `1px solid ${T.border.subtle}`,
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
          <span style={{ fontSize: 10, fontFamily: T.font.mono, color: T.text.dim }}>Secure routing</span>
          <span style={{ width: 3, height: 3, borderRadius: "50%", background: T.text.muted }} />
          <span style={{ fontSize: 10, fontFamily: T.font.mono, color: T.text.dim }}>Private by default</span>
          <span style={{ width: 3, height: 3, borderRadius: "50%", background: T.text.muted }} />
          <span style={{ fontSize: 10, fontFamily: T.font.mono, color: T.text.dim }}>Prompt scrubbed</span>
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
                      background: "#D4AF3714",
                      border: "1px solid #D4AF3740",
                    }
                  : isPro
                    ? {
                        color: "#FFD700",
                        background: "#FFD70014",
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
                  </div>
                  {active && (
                    <div
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: "50%",
                        background: T.accent.primary,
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
            background: "transparent",
            borderTop: `1px solid ${T.accent.primary}32`,
            borderBottom: `1px solid ${T.border.subtle}`,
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
                  ? "Free includes Catalyst AI automatically. Upgrade to unlock Catalyst AI CFO."
                  : "Pro includes one upgraded Catalyst AI CFO model for planning, audits, and follow-up questions."}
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
            {["Catalyst AI", "Private by default", "Pro routing available"].map(item => (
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
        <Label>AI Data Permission</Label>
        <div
          style={{
            padding: "14px 16px",
            borderTop: `1px solid ${T.accent.primary}32`,
            borderBottom: `1px solid ${T.border.subtle}`,
            background: "transparent",
          }}
        >
          <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 800, color: T.text.primary }}>
                OpenAI Permission
              </div>
              <div style={{ marginTop: 5, fontSize: 11.5, color: T.text.secondary, lineHeight: 1.5 }}>
                Controls future AI requests. When permission is off, Catalyst asks again before sending financial context.
              </div>
            </div>
            <span
              style={{
                flexShrink: 0,
                borderRadius: 999,
                padding: "4px 8px",
                border: `1px solid ${aiConsent ? T.accent.emeraldSoft : T.border.default}`,
                background: aiConsent ? T.accent.emeraldDim : T.bg.elevated,
                color: aiConsent ? T.accent.emerald : T.text.dim,
                fontFamily: T.font.mono,
                fontSize: 9,
                fontWeight: 800,
                letterSpacing: "0.06em",
                textTransform: "uppercase",
              }}
            >
              {aiConsent ? "Granted" : "Not Granted"}
            </span>
          </div>
          {aiConsent ? (
            <button
              type="button"
              onClick={() => {
                haptic.light();
                setAiConsent(false);
              }}
              style={{
                width: "100%",
                minHeight: 42,
                marginTop: 14,
                borderRadius: T.radius.md,
                border: `1px solid ${T.border.default}`,
                background: "transparent",
                color: T.text.secondary,
                fontSize: 11.5,
                fontWeight: 800,
                cursor: "pointer",
              }}
            >
              Withdraw AI Permission
            </button>
          ) : null}
        </div>
      </div>

      <div style={{ paddingTop: 10 }}>
        <Label>System Info</Label>
        <div
          style={{
            padding: "10px 14px 14px",
            borderTop: `1px solid ${T.accent.primary}32`,
            borderBottom: `1px solid ${T.border.subtle}`,
            background: "transparent",
          }}
        >
          {[
            ["Version", "v1"],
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
              background: "transparent",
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
    </section>
  );
}
