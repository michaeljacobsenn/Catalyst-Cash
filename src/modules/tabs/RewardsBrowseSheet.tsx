import type { CSSProperties, ReactNode } from "react";

import { T } from "../constants.js";
import { ChevronRight, Lock, Plus } from "../icons";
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
      contentStyle={{ gap: 16 }}
    >
      <button
        type="button"
        autoFocus
        data-rewards-add-manually="true"
        disabled={addManuallyDisabled}
        onClick={openManualEntry}
        style={manualButtonStyle(accent, addManuallyDisabled)}
      >
        <span aria-hidden="true" style={manualIconStyle(accent, addManuallyDisabled)}>
          <Plus size={16} strokeWidth={2.4} />
        </span>
        <span style={{ minWidth: 0, display: "grid", gap: 3, textAlign: "left" }}>
          <span style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
            <strong style={{ color: addManuallyDisabled ? T.text.dim : T.text.primary, fontSize: 12.5, fontWeight: 950 }}>
              Add Manually
            </strong>
            <span style={tierBadgeStyle(T.status.green)}>Free</span>
          </span>
          <span style={{ color: T.text.secondary, fontSize: 10.5, fontWeight: 650, lineHeight: 1.4 }}>
            {addManuallyDisabled
              ? addManuallyDisabledReason
              : "Enter the details from your issuer or loyalty account yourself."}
          </span>
        </span>
        <ChevronRight size={15} color={addManuallyDisabled ? T.text.muted : T.text.dim} aria-hidden="true" />
      </button>

      <section data-rewards-browse-workspace="true" style={{ display: "grid", gap: 10 }}>
        <div style={{ display: "grid", gap: 4 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
            <strong style={{ color: T.text.primary, fontSize: 12.5, fontWeight: 950 }}>
              Browse Verified
            </strong>
            <span style={tierBadgeStyle(T.accent.primary)}>Pro</span>
          </div>
          <span style={{ color: T.text.secondary, fontSize: 10.5, fontWeight: 650, lineHeight: 1.4 }}>
            Explore verified matches and narrow the results by card.
          </span>
        </div>

        {browseAllowed ? (
          children
        ) : (
          <div data-rewards-browse-pro-gate="true" style={proGateStyle(accent)}>
            <span aria-hidden="true" style={proGateIconStyle(accent)}>
              <Lock size={16} />
            </span>
            <span style={{ minWidth: 0, display: "grid", gap: 3 }}>
              <strong style={{ color: T.text.primary, fontSize: 12, fontWeight: 900 }}>
                Browse verified matches with Pro
              </strong>
              <span style={{ color: T.text.secondary, fontSize: 10.5, lineHeight: 1.4 }}>
                Manual entry stays available with Free.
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

function manualButtonStyle(accent: string, disabled: boolean): CSSProperties {
  return {
    width: "100%",
    minHeight: 72,
    padding: "11px 10px",
    borderRadius: 12,
    border: "1px solid " + (disabled ? T.border.subtle : accent + "30"),
    background: disabled ? T.bg.surface : accent + "0B",
    display: "grid",
    gridTemplateColumns: "32px minmax(0, 1fr) auto",
    alignItems: "center",
    gap: 9,
    cursor: disabled ? "not-allowed" : "pointer",
    opacity: disabled ? 0.64 : 1,
  };
}

function manualIconStyle(accent: string, disabled: boolean): CSSProperties {
  return {
    width: 32,
    height: 32,
    borderRadius: 10,
    display: "grid",
    placeItems: "center",
    color: disabled ? T.text.dim : accent,
    border: "1px solid " + (disabled ? T.border.subtle : accent + "30"),
    background: disabled ? T.bg.card : accent + "10",
  };
}

function tierBadgeStyle(color: string): CSSProperties {
  return {
    padding: "2px 6px",
    borderRadius: 999,
    border: "1px solid " + color + "34",
    background: color + "0D",
    color,
    fontFamily: T.font.mono,
    fontSize: 8.5,
    fontWeight: 950,
    letterSpacing: "0.06em",
    textTransform: "uppercase",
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
