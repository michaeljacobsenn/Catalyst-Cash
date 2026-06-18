import { lazy, Suspense, useCallback, useEffect, useState, type CSSProperties } from "react";
import {
  Bot,
  ChevronRight,
  CloudUpload,
  ExternalLink,
  HelpCircle,
  Landmark,
  Paintbrush,
  Share2,
  Shield,
  ShieldCheck,
  UserCircle,
} from "../icons";
import { getFlag } from "../appConfig.js";
import { buildPromoLine } from "../planCatalog.js";
import { T } from "../constants.js";
import { ListRow, NoticeBanner } from "../ui.js";
import ProBanner from "../tabs/ProBanner.js";
import { haptic } from "../haptics.js";
import UiGlyph from "../UiGlyph.js";
import { usePrivacyMode } from "../privacyDisplay.js";
import type { Card, CatalystCashConfig, Renewal } from "../../types/index.js";

const loadReferral = () => import("../referral.js");
const ReferralOfferCodeClaim = lazy(() => import("./ReferralOfferCodeClaim"));
const DISCORD_SUPPORT_INVITE_URL = "https://discord.gg/uyKGmZj5cE";
const DISCORD_BLURPLE = "#5865F2";
const DISCORD_LIGHT_BLURPLE = "#E0E3FF";
const DISCORD_SYMBOL_PATH = "M37.1937 0C36.6265 1.0071 36.1172 2.04893 35.6541 3.11392C31.2553 2.45409 26.7754 2.45409 22.365 3.11392C21.9136 2.04893 21.3926 1.0071 20.8254 0C16.6928 0.70613 12.6644 1.94475 8.84436 3.69271C1.27372 14.9098 -0.775214 25.8374 0.243466 36.6146C4.67704 39.8906 9.6431 42.391 14.9333 43.9884C16.1256 42.391 17.179 40.6893 18.0819 38.9182C16.3687 38.2815 14.7133 37.4828 13.1274 36.5567C13.5442 36.2557 13.9493 35.9432 14.3429 35.6422C23.6384 40.0179 34.4039 40.0179 43.711 35.6422C44.1046 35.9663 44.5097 36.2789 44.9264 36.5567C43.3405 37.4943 41.6852 38.2815 39.9604 38.9298C40.8633 40.7009 41.9167 42.4025 43.109 44C48.3992 42.4025 53.3653 39.9137 57.7988 36.6377C59.0027 24.1358 55.7383 13.3007 49.1748 3.70429C45.3663 1.95633 41.3379 0.717706 37.2053 0.0231518L37.1937 0ZM19.3784 29.9816C16.5192 29.9816 14.1461 27.3886 14.1461 24.1821C14.1461 20.9755 16.4266 18.371 19.3669 18.371C22.3071 18.371 24.6455 20.9871 24.5992 24.1821C24.5529 27.377 22.2956 29.9816 19.3784 29.9816ZM38.6639 29.9816C35.7931 29.9816 33.4431 27.3886 33.4431 24.1821C33.4431 20.9755 35.7236 18.371 38.6639 18.371C41.6042 18.371 43.9309 20.9871 43.8846 24.1821C43.8383 27.377 41.581 29.9816 38.6639 29.9816Z";
const DISCORD_WORDMARK_PATH = "M230.069 32.2449C206.29 21.5492 177.259 16.2013 142.88 16.2013H0.397217V272.04H132.662C169.906 272.04 201.134 266.31 226.345 254.85C249.36 245.301 268.937 229.066 282.689 208.247C295.008 188.575 301.406 165.751 301.12 142.545C301.502 119.434 295.39 96.706 283.357 76.9379C270.561 56.9789 251.938 41.3172 230.069 32.1494V32.2449ZM184.612 189.625C172.198 201.181 154.435 207.006 131.229 207.006H91.7886V81.3308H136.386C158.733 81.3308 175.54 86.9652 186.713 97.9474C198.078 109.789 204.094 125.833 203.33 142.354C204.19 160.116 197.409 177.306 184.708 189.721L184.612 189.625ZM669.455 161.358C681.106 171.767 686.931 187.047 687.026 207.197C687.408 228.684 676.331 248.834 657.899 260.007C638.704 272.899 611.201 279.393 575.485 279.298C554.953 279.298 534.516 276.719 514.653 271.658C495.84 266.978 477.886 259.434 461.27 249.407V188.766C475.785 199.271 492.02 207.006 509.305 211.59C528.214 217.32 547.886 220.376 567.654 220.471C574.435 220.853 581.31 219.612 587.613 217.033C592.102 214.741 594.298 211.781 594.298 208.82C594.393 205.382 593.057 202.136 590.669 199.653C586.467 196.501 581.597 194.305 576.44 193.445L532.607 183.609C507.491 177.784 489.633 169.666 479.128 159.352C468.432 148.561 462.702 133.759 463.466 118.575C463.275 105.014 468.241 91.8356 477.313 81.7128C488.104 70.2531 501.761 61.9448 516.754 57.4564C536.14 51.3445 556.385 48.4796 576.726 48.8616C595.73 48.6706 614.639 50.867 632.975 55.4509C647.872 58.9843 662.101 64.6187 675.376 72.2585V129.653C662.961 122.49 649.591 116.951 635.744 113.418C620.656 109.407 605.089 107.306 589.523 107.306C566.604 107.306 555.144 111.222 555.144 118.957C555.144 122.49 557.149 125.737 560.396 127.17C566.699 129.844 573.193 131.754 579.878 132.804L616.454 139.393C640.137 143.595 657.899 150.853 669.55 161.358H669.455ZM912.019 203.568C922.715 200.512 932.933 196.119 942.483 190.58V255.328C914.216 271.753 881.937 280.157 849.277 279.489C823.111 280.157 797.04 274.905 773.261 264.018C753.684 255.041 737.258 240.526 725.894 222.286C715.294 204.332 709.85 183.895 710.232 163.077C709.946 142.258 715.676 121.822 726.658 104.25C738.404 86.2967 755.212 72.163 774.884 63.5682C798.854 53.159 824.734 48.0976 850.901 48.7661C887.476 48.7661 917.749 56.4059 941.91 71.781V138.725C932.742 132.518 922.715 127.743 912.115 124.496C900.273 120.771 887.954 118.957 875.539 119.052C852.906 119.052 835.143 123.159 822.347 131.467C804.393 141.494 797.899 164.223 807.927 182.272C811.174 188.097 816.044 192.968 821.774 196.406C834.189 204.809 852.238 209.011 875.826 209.011C888.049 209.011 900.177 207.292 911.828 203.759L912.019 203.568ZM1182.56 63.4727C1134.53 43.9912 1080.76 43.9912 1032.73 63.4727C1013.15 72.0675 996.535 86.1057 984.693 103.868C973.52 121.44 967.694 141.781 968.076 162.599C967.79 183.609 973.615 204.332 984.693 222.19C996.439 240.43 1013.25 254.946 1033.01 263.923C1080.76 284.264 1134.72 284.264 1182.47 263.827C1202.14 254.85 1218.85 240.335 1230.5 222.095C1241.49 204.141 1247.22 183.513 1246.93 162.504C1247.31 141.685 1241.58 121.249 1230.5 103.677C1218.76 86.0102 1202.14 71.972 1182.66 63.4727H1182.56ZM1143.98 199.08C1134.15 208.343 1120.97 213.213 1107.41 212.354C1093.94 213.022 1080.76 208.247 1070.83 199.08C1061.76 189.625 1056.89 176.924 1057.56 163.745C1056.89 150.758 1061.76 138.152 1070.83 128.889C1080.76 119.816 1093.94 115.233 1107.41 115.901C1120.87 115.137 1134.05 119.816 1143.98 128.889C1153.15 138.152 1158.02 150.758 1157.35 163.745C1157.93 176.829 1153.15 189.625 1143.98 199.08ZM1433.25 53.3499C1444.9 53.0635 1456.45 56.0239 1466.48 62.1357V141.208C1455.59 134.714 1442.99 131.563 1430.29 132.04C1410.8 132.04 1395.81 137.961 1385.31 149.803C1374.9 161.644 1369.64 179.98 1369.64 204.809V272.04H1280.07V58.2203H1367.73V126.119C1372.61 101.29 1380.44 82.9543 1391.32 71.1126C1402.02 59.3663 1417.2 52.8725 1433.06 53.3499H1433.25ZM1674.47 8.84799V104.155C1659.86 67.1016 1631.21 48.5751 1588.62 48.5751C1569.14 48.2886 1549.94 53.4455 1533.23 63.5682C1517 73.691 1503.91 88.1111 1495.61 105.301C1486.53 124.114 1482.05 144.741 1482.71 165.56C1482.33 185.71 1486.53 205.573 1494.94 223.909C1502.58 240.43 1514.8 254.564 1530.08 264.496C1545.93 274.523 1564.36 279.68 1583.08 279.298C1603.04 279.871 1622.71 275 1640 265.069C1655.66 255.423 1667.79 241.003 1674.57 223.909V271.944H1764.15V8.84799H1674.57H1674.47ZM1661.3 197.838C1651.36 207.006 1638.18 211.685 1624.72 210.921C1611.54 211.59 1598.65 206.815 1588.91 197.838C1579.74 188.957 1574.77 176.542 1575.25 163.745C1574.77 151.044 1579.64 138.82 1588.81 129.939C1609.92 112.75 1640.19 112.75 1661.3 129.939C1670.46 138.534 1675.43 150.662 1675.05 163.268C1675.52 176.16 1670.56 188.766 1661.3 197.838ZM421.256 40.9352C421.256 63.0907 401.297 81.0443 376.659 81.0443C352.02 81.0443 332.061 63.0907 332.061 40.9352C332.061 18.7798 352.02 0.826172 376.659 0.826172C401.297 0.826172 421.256 18.7798 421.256 40.9352ZM421.256 108.643V273.186H331.966V108.643C360.519 120.676 392.702 120.676 421.256 108.643Z";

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

export type ReferralStatsState = {
  totalReferred: number;
  pendingReferred: number;
  bonusMonthsEarned: number;
  bankedRewardMonths: number;
  issuedRewardMonths: number;
  grantedRewardMonths: number;
  rewardStatus: string | null;
  offerCodeStatus: string | null;
  offerCodePlan: string | null;
  offerCode: string | null;
  offerCodeRedeemUrl: string | null;
};

const EMPTY_REFERRAL_STATS: ReferralStatsState = {
  totalReferred: 0,
  pendingReferred: 0,
  bonusMonthsEarned: 0,
  bankedRewardMonths: 0,
  issuedRewardMonths: 0,
  grantedRewardMonths: 0,
  rewardStatus: null,
  offerCodeStatus: null,
  offerCodePlan: null,
  offerCode: null,
  offerCodeRedeemUrl: null,
};

function toReferralCardStats(stats: Partial<ReferralStatsState> | null | undefined): ReferralStatsState {
  return {
    totalReferred: stats?.totalReferred || 0,
    pendingReferred: stats?.pendingReferred || 0,
    bonusMonthsEarned: stats?.bonusMonthsEarned || 0,
    bankedRewardMonths: stats?.bankedRewardMonths || 0,
    issuedRewardMonths: stats?.issuedRewardMonths || 0,
    grantedRewardMonths: stats?.grantedRewardMonths || 0,
    rewardStatus: stats?.rewardStatus || null,
    offerCodeStatus: stats?.offerCodeStatus || null,
    offerCodePlan: stats?.offerCodePlan || null,
    offerCode: stats?.offerCode || null,
    offerCodeRedeemUrl: stats?.offerCodeRedeemUrl || null,
  };
}

function DiscordSymbol({ width = 22, height = 17 }: { width?: number; height?: number }) {
  return (
    <svg width={width} height={height} viewBox="0 0 59 44" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">
      <path d={DISCORD_SYMBOL_PATH} fill="white" />
    </svg>
  );
}

function DiscordWordmark({ width = 76, height = 12 }: { width?: number; height?: number }) {
  return (
    <svg width={width} height={height} viewBox="0 0 1765 280" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Discord" focusable="false" style={{ display: "block" }}>
      <path d={DISCORD_WORDMARK_PATH} fill={DISCORD_LIGHT_BLURPLE} />
    </svg>
  );
}

export function SupportCommunityCard() {
  const handleJoinDiscord = useCallback(() => {
    haptic.medium();
    try {
      const opened = window.open(DISCORD_SUPPORT_INVITE_URL, "_blank", "noopener,noreferrer");
      if (!opened) {
        window.toast?.info?.("Discord invite copied. Paste it into your browser to join.");
        void navigator.clipboard?.writeText(DISCORD_SUPPORT_INVITE_URL);
      }
    } catch {
      window.toast?.error?.("Could not open Discord right now. Try again in a moment.");
    }
  }, []);

  return (
    <div>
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
        Support & Community
      </span>
      <div
        data-settings-support-community="discord"
        style={{
          borderTop: `1px solid ${settingsColorAlpha(DISCORD_BLURPLE, "42")}`,
          borderBottom: `1px solid ${T.border.subtle}`,
          background: `linear-gradient(135deg, ${settingsColorAlpha(DISCORD_BLURPLE, "16")}, transparent 68%)`,
          padding: "15px 2px",
        }}
      >
        <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
          <div
            style={{
              width: 38,
              height: 38,
              borderRadius: 10,
              background: DISCORD_BLURPLE,
              border: `1px solid ${settingsColorAlpha(DISCORD_LIGHT_BLURPLE, "4D")}`,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            <DiscordSymbol />
          </div>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 9, flexWrap: "wrap" }}>
              <div style={{ fontSize: 15, fontWeight: 900, color: T.text.primary, letterSpacing: 0 }}>
                Need help or have an idea?
              </div>
              <DiscordWordmark />
            </div>
            <div style={{ fontSize: 11.5, color: T.text.secondary, lineHeight: 1.5, marginTop: 4 }}>
              Join the Catalyst Cash Discord for setup help, support questions, product feedback, and release notes.
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginTop: 12 }}>
              <button
                type="button"
                className="hover-btn"
                onClick={handleJoinDiscord}
                aria-label="Join the Catalyst Cash Discord"
                style={{
                  minHeight: 40,
                  borderRadius: 999,
                  border: `1px solid ${settingsColorAlpha(DISCORD_LIGHT_BLURPLE, "66")}`,
                  background: DISCORD_BLURPLE,
                  color: "#FFFFFF",
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "0 14px",
                  fontSize: 12,
                  fontWeight: 900,
                  fontFamily: T.font.mono,
                  letterSpacing: "0.03em",
                  textTransform: "uppercase",
                }}
              >
                Join Discord
                <ExternalLink size={14} color="#FFFFFF" strokeWidth={2.4} />
              </button>
              <span style={{ color: T.text.muted, fontSize: 10.5, lineHeight: 1.35 }}>
                Community support; not affiliated with Discord Inc.
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function ReferralCard() {
  const [code, setCode] = useState<string | null>(null);
  const [stats, setStats] = useState<ReferralStatsState>(EMPTY_REFERRAL_STATS);
  const [copied, setCopied] = useState(false);
  const [redeemCode, setRedeemCode] = useState("");
  const [redeeming, setRedeeming] = useState(false);
  const [redemptionStatus, setRedemptionStatus] = useState<string | null>(null);
  const privacyMode = usePrivacyMode();
  const settingsRowAccent = T.accent.settingsRow || T.status.blue;
  const referralGold = "#F6C86A";
  const referralGreen = T.accent.emerald;
  const referralOfferCodesEnabled = getFlag("referralOfferCodes", false);

  useEffect(() => {
    let active = true;
    loadReferral().then(async (mod) => {
      if (!active) return;

      // Auto-redeem pending referral from deep link when present.
      const pendingCode = await mod.getPendingReferral();
      if (pendingCode) {
        const result = await mod.redeemReferralCode(pendingCode);
        if (result.ok) {
          setRedemptionStatus(result.status || "pending");
          window.toast?.success?.(result.message || "Referral saved. It will qualify after your first eligible Pro purchase.");
        } else if (result.error) {
          window.toast?.error?.(result.error);
        }
      }

      const stats = await mod.getReferralStats();
      setCode(stats.code);
      setRedemptionStatus(stats.ownRedemptionStatus || null);
      setStats(toReferralCardStats(stats));
      // Sync from server in background for fresh counts
      mod.syncReferralStats().then((serverStats) => {
        if (!active || !serverStats) return;
        setRedemptionStatus(serverStats.ownRedemptionStatus || null);
        setStats(toReferralCardStats(serverStats));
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

  const handleRedeem = useCallback(async () => {
    if (redeeming) return;
    setRedeeming(true);
    try {
      const mod = await loadReferral();
      const result = await mod.redeemReferralCode(redeemCode);
      if (!result.ok) {
        window.toast?.error?.(result.error || "Could not redeem that code.");
        return;
      }
      setRedemptionStatus(result.status || "pending");
      setRedeemCode("");
      window.toast?.success?.(result.message || "Referral saved. It will qualify after your first eligible Pro purchase.");
    } finally {
      setRedeeming(false);
    }
  }, [redeemCode, redeeming]);

  const handleReferralStatsResolved = useCallback((nextStats: Partial<ReferralStatsState> & { code?: string | null }) => {
    setCode(nextStats.code || null);
    setStats(toReferralCardStats(nextStats));
  }, []);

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
              Share your code. After their first eligible purchase, you both bank a month of Pro.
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

        {!redemptionStatus && (
          <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
            <input
              aria-label="Referral code"
              autoCapitalize="characters"
              autoCorrect="off"
              inputMode="text"
              maxLength={9}
              placeholder="CC-XXXXXX"
              value={redeemCode}
              onChange={(event) => setRedeemCode(event.target.value.toUpperCase())}
              style={{
                minWidth: 0,
                flex: 1,
                minHeight: 44,
                borderRadius: 12,
                border: `1px solid ${settingsColorAlpha(referralGold, "36")}`,
                background: "transparent",
                color: T.text.primary,
                padding: "0 12px",
                fontFamily: T.font.mono,
                fontWeight: 800,
                letterSpacing: "0.08em",
              }}
            />
            <button
              type="button"
              aria-label="Redeem referral code"
              disabled={redeeming || !/^CC-[A-Z0-9]{6}$/.test(redeemCode.trim())}
              onClick={handleRedeem}
              style={{
                minHeight: 44,
                border: `1px solid ${settingsColorAlpha(referralGold, "36")}`,
                borderRadius: 12,
                padding: "0 14px",
                background: redeeming || !/^CC-[A-Z0-9]{6}$/.test(redeemCode.trim()) ? settingsColorAlpha(referralGold, "08") : settingsColorAlpha(referralGold, "12"),
                color: referralGold,
                fontWeight: 900,
                cursor: "pointer",
                opacity: redeeming || !/^CC-[A-Z0-9]{6}$/.test(redeemCode.trim()) ? 0.55 : 1,
              }}
            >
              {redeeming ? "Saving…" : "Redeem"}
            </button>
          </div>
        )}
        {redemptionStatus && (
          <div style={{ color: T.text.secondary, fontSize: 11, marginBottom: 12 }}>
            Your referral is {redemptionStatus === "confirmed" ? "confirmed" : "saved and pending an eligible Pro purchase"}.
          </div>
        )}

        {referralOfferCodesEnabled && (
          <Suspense fallback={null}>
            <ReferralOfferCodeClaim
              stats={stats}
              privacyMode={privacyMode}
              referralGold={referralGold}
              onStatsResolved={handleReferralStatsResolved}
            />
          </Suspense>
        )}

        {!referralOfferCodesEnabled && stats.bankedRewardMonths > 0 && (
          <div style={{ color: T.status.amber, fontSize: 11, marginBottom: 12 }}>
            {stats.bankedRewardMonths} reward month{stats.bankedRewardMonths === 1 ? "" : "s"} banked. It activates after paid Pro is no longer active.
          </div>
        )}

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
  financialConfig: CatalystCashConfig;
  cards: Card[];
  renewals: Renewal[];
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

      <SupportCommunityCard />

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
