import { T } from "../constants.js";

function RetryButton({ label, onClick }: { label: string; onClick: () => void | Promise<void> }) {
  return (
    <button
      type="button"
      className="hover-btn"
      onClick={() => void onClick()}
      style={{
        minHeight: 44,
        padding: "8px 11px",
        borderRadius: 8,
        border: `1px solid ${T.border.subtle}`,
        background: "transparent",
        color: T.text.primary,
        fontSize: "0.875rem",
        fontWeight: 850,
        cursor: "pointer",
      }}
    >
      {label}
    </button>
  );
}

const noticeStyle = {
  minHeight: 44,
  padding: "9px 12px",
  borderRadius: T.radius.sm,
  border: `1px solid ${T.border.subtle}`,
  color: T.text.secondary,
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 10,
  flexWrap: "wrap",
} as const;

const RESET_PREFERENCES_CONFIRMATION = "Reset Potential Opportunities display preferences? This restores every Snoozed and Not Relevant opportunity. Your financial data will not be changed.";

export default function PotentialOpportunityNotices({
  unavailable,
  preferenceError,
  onRetryPreferences,
  onResetPreferences,
  sourceError,
  onRetrySources,
}: {
  unavailable: boolean;
  preferenceError: string | null;
  onRetryPreferences?: () => void | Promise<void>;
  onResetPreferences?: () => boolean | void | Promise<boolean | void>;
  sourceError: string | null;
  onRetrySources?: () => void | Promise<void>;
}) {
  const canRetryPreferenceRead = unavailable || Boolean(preferenceError?.startsWith("Opportunity preferences"));
  return (
    <>
      {unavailable || preferenceError ? (
        <div role="alert" data-potential-opportunities-preference-error="true" style={noticeStyle}>
          <span style={{ fontSize: "0.875rem", lineHeight: 1.45 }}>
            {preferenceError || "Opportunities are unavailable because display preferences could not be read."}
          </span>
          {canRetryPreferenceRead ? (
            <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {onRetryPreferences ? <RetryButton label="Retry" onClick={onRetryPreferences} /> : null}
              {onResetPreferences ? (
                <RetryButton
                  label="Reset Opportunity Preferences"
                  onClick={() => {
                    if (window.confirm(RESET_PREFERENCES_CONFIRMATION)) void onResetPreferences();
                  }}
                />
              ) : null}
            </span>
          ) : null}
        </div>
      ) : null}
      {sourceError ? (
        <div role="alert" data-potential-opportunities-source-error="true" style={noticeStyle}>
          <span style={{ fontSize: "0.875rem", lineHeight: 1.45 }}>{sourceError}</span>
          {onRetrySources ? <RetryButton label="Retry sources" onClick={onRetrySources} /> : null}
        </div>
      ) : null}
    </>
  );
}
