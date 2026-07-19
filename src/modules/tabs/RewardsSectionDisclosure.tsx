import { useCallback, useState, type CSSProperties, type ReactNode } from "react";

import { T } from "../constants.js";
import { ChevronDown } from "../icons";

export type RewardsSectionId = "welcome-bonuses" | "card-incentives" | "activated-offers" | "loyalty-balances" | "rewards-history";

const STORAGE_PREFIX = "rewards-section-expanded:";

export function getRewardsSectionDisclosureStorageKey(sectionId: RewardsSectionId) {
  return `${STORAGE_PREFIX}${sectionId}`;
}

function readExpanded(sectionId: RewardsSectionId, defaultExpanded: boolean) {
  if (typeof window === "undefined") return defaultExpanded;
  try {
    const stored = window.localStorage.getItem(getRewardsSectionDisclosureStorageKey(sectionId));
    return stored === null ? defaultExpanded : stored !== "false";
  } catch {
    return defaultExpanded;
  }
}

function persistExpanded(sectionId: RewardsSectionId, expanded: boolean) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(getRewardsSectionDisclosureStorageKey(sectionId), String(expanded));
  } catch {
    // The section still works for this session when storage is unavailable.
  }
}

export function useRewardsSectionDisclosure(sectionId: RewardsSectionId, defaultExpanded = true) {
  const [expanded, setExpandedState] = useState(() => readExpanded(sectionId, defaultExpanded));

  const setExpanded = useCallback((nextExpanded: boolean) => {
    setExpandedState(nextExpanded);
    persistExpanded(sectionId, nextExpanded);
  }, [sectionId]);

  const toggleExpanded = useCallback(() => {
    setExpandedState((currentExpanded) => {
      const nextExpanded = !currentExpanded;
      persistExpanded(sectionId, nextExpanded);
      return nextExpanded;
    });
  }, [sectionId]);

  return { expanded, setExpanded, toggleExpanded };
}

const disclosureButtonStyle: CSSProperties = {
  width: "100%",
  minWidth: 0,
  padding: 0,
  border: "none",
  background: "transparent",
  color: "inherit",
  display: "flex",
  alignItems: "center",
  justifyContent: "flex-start",
  gap: 8,
  textAlign: "left",
  cursor: "pointer",
};

interface RewardsSectionDisclosureToggleProps {
  sectionId: RewardsSectionId;
  label: string;
  expanded: boolean;
  onToggle: () => void;
  children: ReactNode;
  disabled?: boolean;
}

export function RewardsSectionDisclosureToggle({
  sectionId,
  label,
  expanded,
  onToggle,
  children,
  disabled = false,
}: RewardsSectionDisclosureToggleProps) {
  return (
    <button
      type="button"
      aria-expanded={disabled ? undefined : expanded}
      aria-controls={disabled ? undefined : `${sectionId}-content`}
      aria-label={disabled ? label : `${expanded ? "Collapse" : "Expand"} ${label}`}
      aria-disabled={disabled || undefined}
      disabled={disabled}
      data-rewards-section-disclosure={sectionId}
      onClick={onToggle}
      style={{ ...disclosureButtonStyle, cursor: disabled ? "default" : "pointer" }}
    >
      {children}
      {!disabled ? (
      <span
        aria-hidden="true"
        data-rewards-section-disclosure-indicator="true"
        style={{
          position: "absolute",
          top: "50%",
          right: 0,
          transform: "translateY(-50%)",
          width: 24,
          height: 24,
          flexShrink: 0,
          display: "grid",
          placeItems: "center",
          borderRadius: 7,
          border: `1px solid ${T.border.subtle}`,
          background: T.bg.elevated,
          color: T.text.dim,
        }}
      >
        <ChevronDown
          size={13}
          style={{
            transform: expanded ? "rotate(180deg)" : "rotate(0deg)",
            transition: "transform .18s ease",
          }}
        />
      </span>
      ) : null}
    </button>
  );
}
