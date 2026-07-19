import { lazy, memo, Suspense, useState } from "react";
import { EmptyState, EmptyStateActionButton, EmptyStateActionRail } from "../components.js";
import EmptyStateTopAnchor, {
  EMPTY_STATE_FLUSH_TOP_PADDING,
  EMPTY_STATE_STAGE_MAX_WIDTH,
  EmptyStateDemoAction,
  EmptyStateProBannerFrame,
} from "../components/EmptyStateTopAnchor.js";
import { T } from "../constants.js";
import { useAudit } from "../contexts/AuditContext.js";
import { useNavigation } from "../contexts/NavigationContext.js";
import { haptic } from "../haptics.js";
import { Plus, Zap } from "../icons";
import { deferInputNavigation } from "../navigation/deferredNavigation.js";
import { useOnlineStatus } from "../onlineStatus.js";
import { shouldShowGating } from "../subscription.js";
import "./DashboardTab.css";
import HistoryTab, { getTierVisibleAuditHistory } from "./HistoryTab.js";
import ProBanner from "./ProBanner.js";

const LazyProPaywall = lazy(() => import("./ProPaywall.js"));

const AUDIT_CONTENT_TOP_RESERVE_PX = 48;

function AuditContentTopReserve() {
  return (
    <div
      aria-hidden="true"
      data-audit-content-top-reserve="true"
      style={{
        width: "100%",
        height: AUDIT_CONTENT_TOP_RESERVE_PX,
        flex: `0 0 ${AUDIT_CONTENT_TOP_RESERVE_PX}px`,
      }}
    />
  );
}

interface ToastApi {
  success?: (message: string) => void;
  error?: (message: string) => void;
  info?: (message: string) => void;
}

interface AuditTabProps {
  proEnabled?: boolean;
  privacyMode?: boolean;
  themeTick?: number;
  toast?: ToastApi;
  onDemoAudit?: () => void;
}

export { getTierVisibleAuditHistory };

export default memo(function AuditTab({
  proEnabled = false,
  privacyMode: _privacyModeTick = false,
  themeTick = 0,
  toast,
  onDemoAudit,
}: AuditTabProps) {
  void _privacyModeTick;
  const online = useOnlineStatus();
  const { current, history: audits, quota } = useAudit();
  const { navTo } = useNavigation();
  const [showPaywall, setShowPaywall] = useState(false);

  const onRunAudit = () => {
    haptic.medium();
    deferInputNavigation(navTo);
  };

  if (audits.length > 0) {
    return (
      <div style={{ display: "flex", flexDirection: "column", width: "100%", height: "100%", minHeight: 0 }}>
        <AuditContentTopReserve />
        <div style={{ display: "flex", width: "100%", flex: 1, minHeight: 0 }}>
          <HistoryTab
            isAuditHome
            proEnabled={proEnabled}
            themeTick={themeTick}
            toast={{ error: (message) => toast?.error?.(message) }}
          />
        </div>
      </div>
    );
  }

  const showProUpsell = shouldShowGating() && !proEnabled;
  const quotaState = (quota ?? {}) as { remaining?: number | null; limit?: number | null };
  const remaining = quotaState.remaining ?? null;
  const limit = quotaState.limit ?? null;

  return (
    <div className="page-body" style={{ display: "flex", flexDirection: "column", alignItems: "center", width: "100%", flex: 1, minHeight: 0 }}>
      <AuditContentTopReserve />
      <div style={{ width: "100%", maxWidth: EMPTY_STATE_STAGE_MAX_WIDTH, display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
        {showPaywall && (
          <Suspense fallback={null}>
            <LazyProPaywall onClose={() => setShowPaywall(false)} source="audit" />
          </Suspense>
        )}

        <div style={{ display: "flex", flexDirection: "column", gap: 0, flex: 1, minHeight: 0 }}>
          {showProUpsell && (
            <EmptyStateProBannerFrame data-audit-empty-pro-banner="compact">
              <ProBanner
                compact
                paywallSource="audit"
                onUpgrade={() => setShowPaywall(true)}
                label="Weekly Briefing Pro"
                sublabel="30 audits/month, broader coverage, and a deeper retained archive"
              />
            </EmptyStateProBannerFrame>
          )}

          <EmptyStateTopAnchor>
            <EmptyState
              icon={Zap}
              variant="firstUse"
              glowTone="purple"
              iconFrame={false}
              topPadding={EMPTY_STATE_FLUSH_TOP_PADDING}
              title="No Audits Yet"
              description="Your first briefing becomes the baseline for future trend reads."
              action={(
                <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 9 }}>
                  <EmptyStateActionRail>
                    <EmptyStateActionButton onClick={onRunAudit} icon={<Plus size={15} strokeWidth={2.5} />}>
                      {online ? "Run New Audit" : "Prepare Next Audit"}
                    </EmptyStateActionButton>
                  </EmptyStateActionRail>

                  {current?.isTest ? null : <EmptyStateDemoAction onDemoAudit={onDemoAudit} />}

                  {(remaining != null && limit != null) || !online ? (
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 10, flexWrap: "wrap", textAlign: "center" }}>
                      {remaining != null && limit != null && (
                        <span style={{ fontSize: 10, fontWeight: 700, color: T.text.dim, fontFamily: T.font.mono }}>
                          {remaining} of {limit} audits remaining
                        </span>
                      )}
                      {!online && (
                        <span style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.5 }}>
                          Offline: review history now; running the audit resumes when internet returns.
                        </span>
                      )}
                    </div>
                  ) : null}
                </div>
              )}
            />
          </EmptyStateTopAnchor>
        </div>

        <p style={{ fontSize: 9, color: T.text.muted, textAlign: "center", marginTop: 20, lineHeight: 1.5, opacity: 0.6 }}>
          AI-generated educational content only · Not professional financial advice
        </p>
      </div>
    </div>
  );
});
