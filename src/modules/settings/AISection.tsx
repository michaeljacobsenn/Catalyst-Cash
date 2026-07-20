  import type { Dispatch,SetStateAction } from "react";
  import { Mono } from "../components.js";
  import { APP_BUILD,APP_VERSION,T } from "../constants.js";
  import { haptic } from "../haptics.js";
  import { ArrowUpRight,Bot,ExternalLink,ShieldCheck } from "../icons";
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

      <div
        data-ai-engine-overview="true"
        style={{
          padding: "15px 16px",
          background: `linear-gradient(90deg, ${T.accent.emerald}0D, transparent 76%)`,
          borderTop: `1px solid ${T.accent.emerald}42`,
          borderBottom: `1px solid ${T.border.subtle}`,
          marginBottom: 16,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 7, fontSize: 15, fontWeight: 850, color: T.accent.emerald }}>
            <UiGlyph glyph="✨" size={15} color={T.accent.emerald} />
            Catalyst AI
          </span>
          <span
            style={{
              flexShrink: 0,
              fontSize: 9,
              fontWeight: 850,
              color: T.accent.emerald,
              fontFamily: T.font.mono,
              letterSpacing: "0.06em",
              textTransform: "uppercase",
            }}
          >
            Active
          </span>
        </div>
        <p style={{ margin: "7px 0 0", fontSize: 12, color: T.text.secondary, lineHeight: 1.55 }}>
          Your scrubbed prompt uses Catalyst&apos;s secure backend proxy. Raw financial payloads are not stored on
          our servers.
        </p>
        <div
          aria-label="Catalyst AI privacy protections"
          style={{
            marginTop: 12,
            paddingTop: 10,
            borderTop: `1px solid ${T.border.subtle}`,
            display: "grid",
            gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
            gap: 8,
          }}
        >
          {["Secure routing", "Private by default", "Prompt scrubbed"].map(item => (
            <span
              key={item}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                minWidth: 0,
                color: T.text.dim,
                fontFamily: T.font.mono,
                fontSize: 9.5,
                fontWeight: 700,
                lineHeight: 1.35,
              }}
            >
              <span
                aria-hidden="true"
                style={{ width: 5, height: 5, borderRadius: 999, background: T.accent.emerald, flexShrink: 0 }}
              />
              {item}
            </span>
          ))}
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
          <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 0, borderBottom: `1px solid ${T.border.subtle}` }}>
            {currentProvider.models.map((m, index) => {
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
                    padding: "12px 14px",
                    borderRadius: 0,
                    border: "none",
                    borderTop: `1px solid ${active ? `${T.accent.primary}42` : T.border.subtle}`,
                    borderBottom: index === currentProvider.models.length - 1 ? "none" : undefined,
                    background: active ? T.accent.primaryDim : "transparent",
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
          data-ai-current-engine="true"
          style={{
            padding: "15px 16px 0",
            background: "transparent",
            borderTop: `1px solid ${T.accent.primary}32`,
            borderBottom: `1px solid ${T.border.subtle}`,
            marginBottom: 14,
          }}
        >
          <div
            style={{
              fontSize: 10,
              fontWeight: 800,
              letterSpacing: "0.08em",
              color: T.text.dim,
              fontFamily: T.font.mono,
              textTransform: "uppercase",
              marginBottom: 7,
            }}
          >
            Current engine
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
            <div style={{ fontSize: 14, fontWeight: 850, color: T.text.primary }}>{selectedModel.name}</div>
            <span
              style={{
                fontSize: 8,
                fontWeight: 850,
                padding: "2px 6px",
                borderRadius: 999,
                letterSpacing: "0.06em",
                ...selectedModelTierStyle,
              }}
            >
              {selectedModelTierLabel}
            </span>
          </div>
          <div style={{ fontSize: 11.5, color: T.text.secondary, marginTop: 6, lineHeight: 1.5 }}>
            {showUpgradeCta
              ? "Catalyst AI is included on Free. Catalyst AI CFO adds deeper planning, audit, and follow-up support."
              : "Catalyst AI CFO is active for planning, audits, and follow-up questions."}
          </div>
          {showUpgradeCta ? (
            <button
              type="button"
              data-ai-upgrade-cta="true"
              onClick={() => {
                haptic.light();
                setShowPaywall(true);
              }}
              style={{
                width: "100%",
                minHeight: 48,
                marginTop: 13,
                padding: "10px 0",
                border: "none",
                borderTop: `1px solid ${T.border.subtle}`,
                borderRadius: 0,
                background: "transparent",
                color: T.accent.primary,
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                textAlign: "left",
              }}
            >
              <span>
                <span style={{ display: "block", fontSize: 12, fontWeight: 850 }}>Upgrade to Catalyst AI CFO</span>
                <span style={{ display: "block", marginTop: 2, color: T.text.dim, fontSize: 10.5, lineHeight: 1.35 }}>
                  See Pro access and current purchase options
                </span>
              </span>
              <ArrowUpRight size={16} color={T.accent.primary} strokeWidth={2.2} />
            </button>
          ) : null}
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
                borderRadius: 0,
                border: "none",
                borderTop: `1px solid ${T.border.subtle}`,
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

      <div style={{ paddingTop: 12 }}>
        <Label>System Info</Label>
        <div
          data-ai-system-info="true"
          style={{
            padding: "0 16px",
            borderTop: `1px solid ${T.accent.primary}32`,
            borderBottom: `1px solid ${T.border.subtle}`,
            background: "transparent",
          }}
        >
          {[
            ["Version", APP_VERSION],
            ["Build", APP_BUILD],
          ].map(([label, value]) => (
            <div
              key={label}
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                minHeight: 42,
                padding: "8px 0",
                borderBottom: `1px solid ${T.border.subtle}`,
              }}
            >
              <span style={{ fontSize: 12, fontWeight: 650, color: T.text.primary }}>{label}</span>
              <Mono size={11} color={T.text.dim}>
                {value}
              </Mono>
            </div>
          ))}
          <a
            data-ai-privacy-link="true"
            href={PRIVACY_URL}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              minHeight: 58,
              padding: "10px 0",
              color: T.text.primary,
              cursor: "pointer",
              textDecoration: "none",
              display: "grid",
              gridTemplateColumns: "24px minmax(0, 1fr) 20px",
              alignItems: "center",
              gap: 10,
            }}
          >
            <ShieldCheck size={18} color={T.accent.emerald} strokeWidth={2} />
            <span style={{ minWidth: 0 }}>
              <span style={{ display: "block", fontSize: 12, fontWeight: 800 }}>Privacy Policy</span>
              <span style={{ display: "block", marginTop: 2, fontSize: 10.5, lineHeight: 1.35, color: T.text.dim }}>
                How Catalyst handles and protects your data
              </span>
            </span>
            <ExternalLink size={15} color={T.text.dim} strokeWidth={2} />
          </a>
        </div>
      </div>
    </section>
  );
}
