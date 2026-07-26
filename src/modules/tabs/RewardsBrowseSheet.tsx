import type { CSSProperties, ReactNode } from "react";

import { T } from "../constants.js";
import { Lock } from "../icons";
import { haptic } from "../haptics.js";
import RewardsEntrySheet from "./RewardsEntrySheet.js";

interface RewardsBrowseSheetProps {
  open: boolean;
  onClose: () => void;
  onBack?: () => void;
  title: string;
  description: string;
  accent: string;
  browseAllowed: boolean;
  onUpgrade?: () => void;
  onAddManually: () => void;
  addManuallyDisabled?: boolean;
  addManuallyDisabledReason?: string;
  children: ReactNode;
}

export default function RewardsBrowseSheet({
  open,
  onClose,
  onBack,
  title,
  description,
  accent,
  browseAllowed,
  onUpgrade,
  onAddManually,
  addManuallyDisabled = false,
  addManuallyDisabledReason = "Add a credit card first.",
  children,
}: RewardsBrowseSheetProps) {
  const goBack = () => {
    if (!onBack) return;
    onClose();
    onBack();
    haptic.selection();
  };

  const openManualEntry = () => {
    if (addManuallyDisabled) return;
    onClose();
    onAddManually();
    haptic.selection();
  };

  const openUpgrade = () => {
    onClose();
    onUpgrade?.();
    haptic.selection();
  };

  const manualOptionLabel = addManuallyDisabled
    ? `Add Manually — ${addManuallyDisabledReason}`
    : "Add Manually (Free)";

  return (
    <RewardsEntrySheet
      open={open}
      onClose={onClose}
      {...(onBack ? { onBack: goBack, backLabel: "Back to reward categories" } : {})}
      eyebrow="Rewards Wallet"
      title={title}
      description={description}
      accent={accent}
      ariaLabel={title}
      closeLabel={`Close ${title}`}
      contentStyle={{ gap: 12 }}
    >
      <div data-rewards-entry-path="true" style={entryPathStyle}>
        <div style={entryPathLabelStyle}>Entry path</div>
        {/* A native select keeps the manual route out of the browse workspace until requested. */}
        <select
          data-rewards-entry-path-select="true"
          aria-label={`${title} entry path`}
          value="browse"
          onChange={(event) => {
            if (event.currentTarget.value === "manual") openManualEntry();
          }}
          style={entryPathSelectStyle(accent)}
        >
          <option value="browse">Browse Verified (Pro)</option>
          <option value="manual" disabled={addManuallyDisabled}>
            {manualOptionLabel}
          </option>
        </select>
      </div>

      <section data-rewards-browse-workspace="true" style={{ display: "grid", gap: 10 }}>
        {browseAllowed ? (
          children
        ) : (
          <div data-rewards-browse-pro-gate="true" style={proGateStyle(accent)}>
            <span aria-hidden="true" style={proGateIconStyle(accent)}>
              <Lock size={16} />
            </span>
            <span style={{ minWidth: 0, display: "grid", gap: 3 }}>
              <strong style={{ color: T.text.primary, fontSize: 12, fontWeight: 900 }}>
                Browse Verified Matches with Pro
              </strong>
              <span style={{ color: T.text.secondary, fontSize: 10.5, lineHeight: 1.4 }}>
                Use Entry path above to choose how you want to continue.
              </span>
            </span>
            {onUpgrade ? (
              <button type="button" onClick={openUpgrade} style={upgradeButtonStyle(accent)}>
                See Pro
              </button>
            ) : null}
          </div>
        )}
      </section>
    </RewardsEntrySheet>
  );
}

const entryPathStyle: CSSProperties = {
  minWidth: 0,
  display: "grid",
  gap: 5,
};

const entryPathLabelStyle: CSSProperties = {
  color: T.text.dim,
  fontFamily: T.font.mono,
  fontSize: 9,
  fontWeight: 900,
  letterSpacing: "0.09em",
  textTransform: "uppercase",
};

function entryPathSelectStyle(accent: string): CSSProperties {
  return {
    width: "100%",
    maxWidth: 420,
    minHeight: 44,
    padding: "10px 36px 10px 12px",
    borderRadius: 14,
    border: `1px solid ${accent}42`,
    background: `linear-gradient(180deg, ${accent}12, ${T.bg.card})`,
    color: T.text.primary,
    fontSize: 12,
    fontWeight: 850,
    lineHeight: 1.2,
    appearance: "auto",
    WebkitAppearance: "menulist",
    boxShadow: "inset 0 1px 0 rgba(255,255,255,0.04)",
  };
}

function proGateStyle(accent: string): CSSProperties {
  return {
    display: "grid",
    gridTemplateColumns: "32px minmax(0, 1fr) auto",
    alignItems: "center",
    gap: 9,
    padding: 10,
    borderRadius: 12,
    border: "1px solid " + accent + "2C",
    background: accent + "09",
  };
}

function proGateIconStyle(accent: string): CSSProperties {
  return {
    width: 32,
    height: 32,
    borderRadius: 10,
    display: "grid",
    placeItems: "center",
    color: accent,
    border: "1px solid " + accent + "2C",
    background: accent + "10",
  };
}

function upgradeButtonStyle(accent: string): CSSProperties {
  return {
    minHeight: 32,
    padding: "0 10px",
    borderRadius: 8,
    border: "1px solid " + accent + "38",
    background: "transparent",
    color: accent,
    fontSize: 10.5,
    fontWeight: 900,
    cursor: "pointer",
    whiteSpace: "nowrap",
  };
}
