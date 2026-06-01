import { useCallback, useEffect, useState, type CSSProperties } from "react";
import {
  Bot,
  ChevronRight,
  CloudUpload,
  HelpCircle,
  Landmark,
  Paintbrush,
  Share2,
  Shield,
  ShieldCheck,
  UserCircle,
} from "../icons";
import { buildPromoLine } from "../planCatalog.js";
import { T } from "../constants.js";
import { ListRow, NoticeBanner } from "../ui.js";
import ProBanner from "../tabs/ProBanner.js";
import { haptic } from "../haptics.js";
import UiGlyph from "../UiGlyph.js";
import { usePrivacyMode } from "../privacyDisplay.js";

const loadReferral = () => import("../referral.js");

function settingsColorAlpha(color: string, alphaHex: string): string {
  if (/^#[0-9a-f]{6}$/i.test(color)) return `${color}${alphaHex}`;
  const alpha = Number.parseInt(alphaHex, 16);
  const percent = Number.isFinite(alpha) ? Math.round((alpha / 255) * 1000) / 10 : 100;
  return `color-mix(in srgb, ${color} ${percent}%, transparent)`;
}

const flatListSectionStyle = (accent: string): CSSProperties => ({
  background: "transparent",
  borderRadius: 0,
  border: "none",
  borderTop: `1px solid ${settingsColorAlpha(accent, "32")}`,
  borderBottom: `1px solid ${T.border.subtle}`,
  overflow: "hidden",
});

export function ReferralCard() {
  const [code, setCode] = useState<string | null>(null);
  const [stats, setStats] = useState({ totalReferred: 0, pendingReferred: 0, bonusMonthsEarned: 0 });
  const [copied, setCopied] = useState(false);
  const privacyMode = usePrivacyMode();
  const settingsRowAccent = T.accent.settingsRow || T.status.blue;
  const referralGold = "#F6C86A";
  const referralGreen = T.accent.emerald;

  useEffect(() => {
    let active = true;
    loadReferral().then(async (mod) => {
      if (!active) return;

      // Auto-redeem pending referral from deep link (if any)
      const pendingCode = await mod.getPendingReferral();
      if (pendingCode) {
        const result = await mod.redeemReferralCode(pendingCode);
        if (result.ok) {
          window.toast?.success?.(result.message || "Referral saved! Your bonus will activate when your friend subscribes.");
        } else if (result.error) {
          window.toast?.error?.(result.error);
        }
      }

      const stats = await mod.getReferralStats();
      setCode(stats.code);
      setStats({
        totalReferred: stats.totalReferred,
        pendingReferred: stats.pendingReferred || 0,
        bonusMonthsEarned: stats.bonusMonthsEarned,
      });
      // Sync from server in background for fresh counts
      mod.syncReferralStats().then((serverStats) => {
        if (!active || !serverStats) return;
        setStats({
          totalReferred: serverStats.totalReferred,
          pendingReferred: serverStats.pendingReferred || 0,
          bonusMonthsEarned: serverStats.bonusMonthsEarned,
        });
      }).catch(() => {});
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  const handleShare = useCallback(async () => {
    if (privacyMode) {
      window.toast?.info?.("Referral code hidden in Privacy Mode");
      return;
    }
    haptic.medium();
    try {
      const mod = await loadReferral();
      await mod.shareReferralLink();
    } catch { /* share not supported on this platform */ }
  }, [privacyMode]);

  const handleCopy = useCallback(async () => {
    if (!code || privacyMode) return;
    haptic.light();
    try {
      await navigator.clipboard.writeText(`https://catalystcash.app/ref/${code}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* clipboard not available */ }
  }, [code, privacyMode]);

  const hasActivity = stats.totalReferred > 0 || stats.pendingReferred > 0;

  return (
    <div>
      <style>{`
        @keyframes catalystReferralGoldGlow {
          0%, 100% { opacity: 0.56; transform: translate3d(-10%, -6%, 0) scale(0.96); }
          50% { opacity: 0.92; transform: translate3d(4%, 5%, 0) scale(1.04); }
        }
        @keyframes catalystReferralGoldSheen {
          0% { transform: translateX(-130%); opacity: 0; }
          35% { opacity: 0.34; }
          70%, 100% { transform: translateX(130%); opacity: 0; }
        }
      `}</style>
      <span
        style={{
          fontSize: 12,
          fontWeight: 800,
          color: T.text.secondary,
          marginLeft: 16,
          marginBottom: 8,
          display: "block",
          letterSpacing: "0.03em",
          textTransform: "uppercase",
        }}
      >
        Refer a Friend
      </span>
      <div
        style={{
          position: "relative",
          overflow: "hidden",
          background: `radial-gradient(circle at 14% 0%, ${settingsColorAlpha(referralGold, "24")}, transparent 34%), radial-gradient(circle at 88% 18%, ${settingsColorAlpha(referralGreen, "18")}, transparent 30%), radial-gradient(circle at 50% 100%, ${settingsColorAlpha(settingsRowAccent, "20")}, transparent 34%)`,
          borderTop: `1px solid ${settingsColorAlpha(referralGold, "54")}`,
          borderBottom: `1px solid ${settingsColorAlpha(referralGold, "2E")}`,
          padding: "16px 2px 14px",
          boxShadow: `0 0 34px ${settingsColorAlpha(referralGold, "14")}`,
        }}
      >
        <div
          aria-hidden="true"
          style={{
            position: "absolute",
            inset: "-35% -20%",
            background: `radial-gradient(circle at 50% 50%, ${settingsColorAlpha(referralGold, "20")}, transparent 40%)`,
            animation: "catalystReferralGoldGlow 4.8s ease-in-out infinite",
            pointerEvents: "none",
          }}
        />
        <div
          aria-hidden="true"
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: 0,
            width: "34%",
            background: `linear-gradient(90deg, transparent, ${settingsColorAlpha(referralGold, "24")}, transparent)`,
            animation: "catalystReferralGoldSheen 5.8s ease-in-out infinite",
            pointerEvents: "none",
          }}
        />
        <div style={{ position: "relative", zIndex: 1 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
          <div
            style={{
              width: 36,
              height: 36,
              borderRadius: 999,
              background: settingsColorAlpha(referralGold, "16"),
              border: "none",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
              boxShadow: `0 0 22px ${settingsColorAlpha(referralGold, "28")}`,
            }}
          >
            <UiGlyph glyph="🎁" size={18} color={referralGold} />
          </div>
          <div>
            <div style={{ fontSize: 15, fontWeight: 900, color: referralGold, letterSpacing: 0 }}>
              Give a month, get a month
            </div>
            <div style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.4, marginTop: 2 }}>
              Share your code. You both earn a free month of Pro.
            </div>
          </div>
        </div>

        {/* Referral code display */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            marginBottom: 12,
          }}
        >
          <button type="button"
            onClick={handleCopy}
            disabled={privacyMode}
            aria-label={privacyMode ? "Referral code hidden in Privacy Mode" : "Copy referral link"}
            style={{
              flex: 1,
              padding: "10px 14px",
              borderRadius: 999,
              border: `1px solid ${settingsColorAlpha(referralGold, "36")}`,
              background: "transparent",
              color: T.text.primary,
              opacity: privacyMode ? 0.72 : 1,
              fontSize: 16,
              fontWeight: 800,
              fontFamily: T.font.mono,
              letterSpacing: "0.1em",
              textAlign: "center",
              cursor: privacyMode ? "not-allowed" : "pointer",
              boxShadow: `inset 0 0 0 1px ${settingsColorAlpha(referralGold, "0F")}`,
              transition: "transform 0.2s, opacity 0.2s, background-color 0.2s, border-color 0.2s, color 0.2s, box-shadow 0.2s",
            }}
          >
            {privacyMode ? "CC-••••••" : copied ? "Copied!" : code || "···"}
          </button>
          <button type="button"
            onClick={handleShare}
            disabled={privacyMode}
            aria-label={privacyMode ? "Referral link hidden in Privacy Mode" : "Share referral link"}
            title={privacyMode ? "Referral link hidden in Privacy Mode" : "Share referral link"}
            className="hover-btn"
            style={{
              width: 44,
              height: 44,
              borderRadius: 999,
              border: "none",
              background: "transparent",
              color: referralGold,
              cursor: privacyMode ? "not-allowed" : "pointer",
              opacity: privacyMode ? 0.55 : 1,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            <Share2 size={18} />
          </button>
        </div>

        {/* Stats */}
        {hasActivity && (
          <div
            style={{
              display: "flex",
              gap: 12,
              padding: "8px 12px",
              background: "transparent",
              borderTop: `1px solid ${settingsColorAlpha(settingsRowAccent, "22")}`,
              borderBottom: `1px solid ${T.border.subtle}`,
            }}
          >
            <div style={{ textAlign: "center", flex: 1 }}>
              <div style={{ fontSize: 18, fontWeight: 800, color: T.status.green, fontFamily: T.font.mono }}>
                {stats.totalReferred}
              </div>
              <div style={{ fontSize: 9, color: T.text.muted, fontWeight: 700, textTransform: "uppercase" }}>
                Confirmed
              </div>
            </div>
            {stats.pendingReferred > 0 && (
              <>
                <div style={{ width: 1, background: `${T.status.green}15` }} />
                <div style={{ textAlign: "center", flex: 1 }}>
                  <div style={{ fontSize: 18, fontWeight: 800, color: T.status.amber, fontFamily: T.font.mono }}>
                    {stats.pendingReferred}
                  </div>
                  <div style={{ fontSize: 9, color: T.text.muted, fontWeight: 700, textTransform: "uppercase" }}>
                    Pending
                  </div>
                </div>
              </>
            )}
            <div style={{ width: 1, background: `${T.status.green}15` }} />
            <div style={{ textAlign: "center", flex: 1 }}>
              <div style={{ fontSize: 18, fontWeight: 800, color: T.status.green, fontFamily: T.font.mono }}>
                {stats.bonusMonthsEarned}
              </div>
              <div style={{ fontSize: 9, color: T.text.muted, fontWeight: 700, textTransform: "uppercase" }}>
                Bonus mo.
              </div>
            </div>
          </div>
        )}
        </div>
      </div>
    </div>
  );
}

type SettingsMenu = "finance" | "profile" | "ai" | "backup" | "dev" | "security" | "plaid" | "trust" | null;
type SetupStep = {
  label: string;
  done: boolean;
  nav?: "input" | "portfolio" | "cashflow";
  menu?: Exclude<SettingsMenu, null>;
  highlight?: string;
};

interface RootSettingsSectionProps {
  enablePlaid: boolean;
  proEnabled: boolean;
  shouldShowGating: boolean;
  activeMenu: SettingsMenu;
  onSelectMenu: (menu: Exclude<SettingsMenu, null>) => void;
  onGuide: () => void;
  onManageSubscription: () => void;
  onUpgrade: () => void;
  financialConfig: Record<string, any>;
  cards: Array<any>;
  renewals: Array<any>;
  navTo: (tab: "input" | "portfolio" | "cashflow") => void;
  setupDismissed: boolean;
  setSetupDismissed: (value: boolean) => void;
  rawTierId: "free" | "pro";
}

interface DeveloperToolsSectionProps {
  visible: boolean;
  onLoadFullProfileQaSeed: () => Promise<void> | void;
  onOpenQaAudit: () => void;
}

export function RootSettingsSection({
  enablePlaid,
  proEnabled,
  shouldShowGating,
  onSelectMenu,
  onGuide,
  onManageSubscription,
  onUpgrade,
  financialConfig,
  cards,
  renewals,
  navTo,
  setupDismissed,
  setSetupDismissed,
}: RootSettingsSectionProps) {
  const settingsRowAccent = T.accent.settingsRow || T.status.blue;
  const rootGroups = [
    {
      heading: "Preferences",
      items: [
        { id: "finance", label: "Financial Profile", icon: UserCircle, desc: "Income, region, housing, demographics" },
        { id: "profile", label: "Appearance", icon: Paintbrush, desc: "Theme mode, light, dark, or auto" },
        { id: "ai", label: "Assistant Style", icon: Bot, desc: "Tone, privacy, and Pro assistant options" },
      ],
    },
    {
      heading: "Data & Security",
      items: [
        ...(enablePlaid ? [{ id: "plaid", label: "Bank Connections", icon: Landmark, desc: "Manage synced accounts" }] : []),
        { id: "backup", label: "Backup & Sync", icon: CloudUpload, desc: "Backup data, restore, export history" },
        { id: "trust", label: "Trust Center", icon: ShieldCheck, desc: "Data handling, recovery readiness, and privacy posture" },
        { id: "security", label: "App Security", icon: Shield, desc: "Passcodes, Face ID" },
        { id: "guide", label: "Help & Guide", icon: HelpCircle, desc: "Learn how Catalyst works" },
      ],
    },
  ] as const;

  const installTs = parseInt(localStorage.getItem("app-install-ts") || "0", 10);
  if (!installTs) localStorage.setItem("app-install-ts", String(Date.now()));
  const daysSinceInstall = installTs ? (Date.now() - installTs) / 86400000 : 0;
  const fc = financialConfig || {};
  const steps: SetupStep[] = [
    { label: "Connect your income", done: !!(fc.paycheckStandard || fc.hourlyRateNet || fc.averagePaycheck), menu: "finance", highlight: "finance-income" },
    { label: "Set weekly spending limit", done: !!fc.weeklySpendAllowance, menu: "finance", highlight: "finance-weekly-spending" },
    { label: "Set liquid cash floor", done: !!fc.emergencyFloor, menu: "finance", highlight: "finance-liquid-cash-floor" },
    { label: "Track your credit cards", done: (cards || []).length > 0, nav: "portfolio" },
    { label: "Add recurring bills", done: (renewals || []).length > 0, nav: "cashflow" },
  ];
  const done = steps.filter((step) => step.done).length;
  const total = steps.length;
  const pct = Math.round((done / total) * 100);
  const showSetupProgress = pct !== 100 && daysSinceInstall < 30 && !setupDismissed;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20, paddingBottom: 28, marginTop: 8 }}>
      {rootGroups.map((group) => (
        <div key={group.heading}>
          <span
            style={{
              fontSize: 12,
              fontWeight: 800,
              color: T.text.secondary,
              marginLeft: 16,
              marginBottom: 8,
              display: "block",
              letterSpacing: "0.03em",
              textTransform: "uppercase",
            }}
          >
            {group.heading}
          </span>
          <div style={flatListSectionStyle(settingsRowAccent)}>
            {group.items.map((item, index) => (
              <ListRow
                key={item.id}
                onClick={() => {
                  if (item.id === "guide") {
                    onGuide();
                    return;
                  }
                  onSelectMenu(item.id as Exclude<SettingsMenu, null>);
                }}
                icon={
                  <div
                    style={{
                      width: 34,
                      height: 34,
                      borderRadius: 8,
                      background: settingsColorAlpha(settingsRowAccent, "18"),
                      border: `1px solid ${settingsColorAlpha(settingsRowAccent, "28")}`,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <item.icon
                      size={21}
                      color={T.text.primary}
                      strokeWidth={2.05}
                    />
                  </div>
                }
                title={item.label}
                description={item.desc}
                action={<ChevronRight className="chevron-icon" size={18} color={T.text.muted} />}
                isLast={index === group.items.length - 1}
              />
            ))}
          </div>
        </div>
      ))}

      {shouldShowGating && (
        <div>
          <span
            style={{
              fontSize: 13,
              fontWeight: 800,
              color: T.text.secondary,
              marginLeft: 16,
              marginBottom: 8,
              display: "block",
              letterSpacing: "0.03em",
              textTransform: "uppercase",
            }}
          >
            Subscription
          </span>
          {proEnabled ? (
            <button type="button"
              className="hover-btn settings-row"
              onClick={onManageSubscription}
              style={{
                width: "100%",
                padding: "14px 16px",
                borderRadius: 0,
                border: "none",
                borderTop: `1px solid ${settingsColorAlpha(settingsRowAccent, "32")}`,
                borderBottom: `1px solid ${T.border.subtle}`,
                background: "transparent",
                color: T.text.primary,
                fontSize: 14,
                fontWeight: 700,
                cursor: "pointer",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
              }}
            >
              <span>Manage Pro Subscription</span>
              <ChevronRight className="chevron-icon" size={18} color={T.text.muted} />
            </button>
          ) : (
            <ProBanner onUpgrade={onUpgrade} label="Upgrade to Pro" sublabel={buildPromoLine(["audits", "models", "plaid"])} />
          )}
        </div>
      )}

      {/* ── Refer a Friend ── */}
      <ReferralCard />

      {showSetupProgress && (
        <div style={{ marginBottom: 4 }}>
          <span
            style={{
              fontSize: 12,
              fontWeight: 800,
              color: T.text.secondary,
              marginLeft: 16,
              marginBottom: 8,
              display: "block",
              letterSpacing: "0.03em",
              textTransform: "uppercase",
            }}
          >
            Setup Progress
          </span>
          <div
            style={{
              background: "transparent",
              borderTop: `1px solid ${settingsColorAlpha(settingsRowAccent, "32")}`,
              borderBottom: `1px solid ${T.border.subtle}`,
              padding: "15px 2px",
              position: "relative",
            }}
          >
            <button type="button"
              onClick={() => {
                localStorage.setItem("setup-progress-dismissed", "1");
                setSetupDismissed(true);
              }}
              className="hover-btn"
              style={{
                position: "absolute",
                top: 6,
                right: 4,
                width: 44,
                height: 44,
                borderRadius: 999,
                border: "none",
                background: "transparent",
                color: T.accent.primary,
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: 18,
                fontWeight: 800,
                lineHeight: 1,
                padding: 0,
                transition: "color 0.18s ease, opacity 0.18s ease, background-color 0.18s ease, transform 0.18s ease",
              }}
            >
              ×
            </button>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12, gap: 12 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <div
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 12,
                    background: settingsColorAlpha(settingsRowAccent, "14"),
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    border: `1px solid ${settingsColorAlpha(settingsRowAccent, "24")}`,
                  }}
                >
                  <UiGlyph glyph={pct === 100 ? "🚀" : "🎯"} size={14} color={settingsRowAccent} />
                </div>
                <div style={{ display: "flex", flexDirection: "column" }}>
                  <span style={{ fontSize: 14, fontWeight: 800, color: pct === 100 ? T.status.green : T.text.primary }}>
                    {pct === 100 ? "You're all set!" : "Let's finish up"}
                  </span>
                  <span style={{ fontSize: 11, color: T.text.muted, fontWeight: 500 }}>
                    Complete the essentials first, then refine later
                  </span>
                </div>
              </div>
              <span style={{ fontSize: 14, fontWeight: 800, color: pct === 100 ? T.status.green : T.accent.primary, fontFamily: T.font.mono }}>
                {pct}%
              </span>
            </div>
            <div style={{ height: 6, borderRadius: 3, background: T.bg.elevated, marginBottom: 16, overflow: "hidden" }}>
              <div
                style={{
                  height: "100%",
                  borderRadius: 3,
                  background: pct === 100 ? T.status.green : T.accent.primary,
                  width: `${pct}%`,
                  transition: "width 0.3s ease",
                }}
              />
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {steps.map((step, index) => (
                <div
                  key={index}
                  className="hover-lift"
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "9px 12px",
                    background: "transparent",
                    borderTop: index === 0 ? `1px solid ${T.border.subtle}` : "none",
                    borderBottom: `1px solid ${T.border.subtle}`,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <div
                      style={{
                        width: 18,
                        height: 18,
                        borderRadius: "50%",
                        background: step.done ? T.status.green : T.bg.surface,
                        border: `1px solid ${step.done ? T.status.green : T.border.subtle}`,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      {step.done && <UiGlyph glyph="✓" size={10} color="#fff" />}
                    </div>
                    <span
                      style={{
                        fontSize: 13,
                        fontWeight: step.done ? 500 : 700,
                        color: step.done ? T.text.dim : T.text.primary,
                        textDecoration: step.done ? "line-through" : "none",
                      }}
                    >
                      {step.label}
                    </span>
                  </div>
                  {!step.done && (step.nav || step.menu) && (
                    <button type="button"
                      onClick={() => {
                        const nextTab = step.nav;
                        if (step.menu) {
                          onSelectMenu(step.menu);
                          if (step.highlight) {
                            window.dispatchEvent(new CustomEvent("catalyst:settings-highlight-target", { detail: step.highlight }));
                          }
                        }
                        if (nextTab) navTo(nextTab);
                      }}
                      className="hover-btn"
                      style={{
                        minHeight: 36,
                        fontSize: 11,
                        fontWeight: 900,
                        color: T.accent.primary,
                        background: "transparent",
                        border: "none",
                        cursor: "pointer",
                        padding: "0 2px",
                        borderRadius: 999,
                        fontFamily: T.font.mono,
                        letterSpacing: "0.04em",
                        textTransform: "uppercase",
                        transition: "color 0.18s ease, opacity 0.18s ease, background-color 0.18s ease, transform 0.18s ease",
                      }}
                    >
                      Set up →
                    </button>
                  )}
                </div>
              ))}
            </div>
            {pct < 100 && (
              <NoticeBanner
                tone="info"
                compact
                style={{ marginTop: 12 }}
                title="Finish The Foundation"
                message="Income, weekly spending, a liquid cash floor, bills, and cards make Catalyst materially sharper. The floor is checking and savings only; investments stay out of protected cash."
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function DeveloperToolsSection({
  visible,
  onLoadFullProfileQaSeed,
  onOpenQaAudit,
}: DeveloperToolsSectionProps) {
  if (!visible) return null;
  return (
    <div
      style={{
        borderLeft: `3px solid ${T.text.dim}40`,
        background: "transparent",
        borderTop: `1px solid ${T.text.dim}32`,
        borderBottom: `1px solid ${T.border.subtle}`,
        padding: "18px 2px",
      }}
    >
      <div style={{ fontSize: 13, fontWeight: 800, color: T.text.secondary, marginBottom: 12 }}>Internal QA</div>
      <p style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.6, marginBottom: 16 }}>
        These controls are only for internal testing. They seed a realistic profile, open the weekly audit flow with that seeded data, and preview local-notification alerts without needing to wait for real-world triggers.
      </p>
      <NoticeBanner
        compact
        tone="info"
        title="Founder telemetry workflow"
        message="Run `ADMIN_TOKEN=... npm run telemetry:summary -- --days=14` for console output, or `ADMIN_TOKEN=... npm run telemetry:report -- --days=14` to save a markdown founder report in `docs/`."
      />
      <button type="button"
        onClick={() => void onLoadFullProfileQaSeed()}
        className="hover-btn"
        style={{
          width: "100%",
          padding: "14px",
          borderRadius: T.radius.md,
          border: `1px solid ${T.border.subtle}`,
          background: T.bg.card,
          color: T.text.primary,
          fontSize: 13,
          fontWeight: 700,
          cursor: "pointer",
          marginBottom: 12,
        }}
      >
        Load Full-Profile QA Seed
      </button>
      <button type="button"
        onClick={onOpenQaAudit}
        className="hover-btn"
        style={{
          width: "100%",
          padding: "14px",
          borderRadius: T.radius.md,
          border: `1px solid ${T.border.subtle}`,
          background: T.bg.card,
          color: T.text.primary,
          fontSize: 13,
          fontWeight: 700,
          cursor: "pointer",
          marginBottom: 12,
        }}
      >
        Open Weekly Audit
      </button>
      {["Whole Foods", "Shell Gas"].map((store) => (
        <button type="button"
          key={store}
          onClick={() => {
            window.dispatchEvent(new CustomEvent("simulate-geo-fence", { detail: { store } }));
          }}
          className="hover-btn"
          style={{
            width: "100%",
            padding: "14px",
            borderRadius: T.radius.md,
            border: `1px solid ${T.border.subtle}`,
            background: T.bg.card,
            color: T.text.primary,
            fontSize: 13,
            fontWeight: 700,
            cursor: "pointer",
            marginBottom: store === "Whole Foods" ? 12 : 0,
          }}
        >
          Preview Local Alert: {store}
        </button>
      ))}
    </div>
  );
}
