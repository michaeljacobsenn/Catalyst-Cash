import { useEffect, useRef } from "react";

import { T } from "../constants.js";
import { trackPotentialOpportunityCtaTapped } from "../funnelAnalytics.js";
import { Clock, EyeOff } from "../icons";
import type { PotentialOpportunityItem } from "./model.js";
import { formatReturnDate } from "./SnoozedOpportunitiesManager.js";

interface PotentialOpportunityUndoNoticesProps {
  recentlySnoozedItem: PotentialOpportunityItem | null;
  recentlyNotRelevantItem: PotentialOpportunityItem | null;
  tier: "free" | "pro";
  onUndoSnooze?: (item: PotentialOpportunityItem) => boolean | void | Promise<boolean | void>;
  onUndoNotRelevant?: (item: PotentialOpportunityItem) => boolean | void | Promise<boolean | void>;
}

function focusPanelHeading() {
  document.getElementById("potential-opportunities-heading")?.focus({ preventScroll: true });
}

function focusRestoredOpportunity(item: PotentialOpportunityItem) {
  if (typeof document === "undefined") return;
  const focus = () => {
    const row = Array.from(document.querySelectorAll<HTMLElement>("[data-potential-opportunity-source-key]"))
      .find((candidate) => candidate.dataset.potentialOpportunitySourceKey === item.sourceKey);
    row?.querySelector<HTMLButtonElement>("[data-potential-opportunity-primary-action]")?.focus();
  };
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(focus);
  else setTimeout(focus, 0);
}

const noticeStyle = {
  minHeight: 44,
  padding: "8px 10px",
  borderTop: `1px solid ${T.border.subtle}`,
  borderBottom: `1px solid ${T.border.subtle}`,
  color: T.text.secondary,
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 10,
} as const;

const undoButtonStyle = {
  minHeight: 44,
  padding: "8px 11px",
  border: "none",
  background: "transparent",
  color: T.accent.primary,
  fontSize: "0.875rem",
  fontWeight: 850,
  cursor: "pointer",
} as const;

export default function PotentialOpportunityUndoNotices({
  recentlySnoozedItem,
  recentlyNotRelevantItem,
  tier,
  onUndoSnooze,
  onUndoNotRelevant,
}: PotentialOpportunityUndoNoticesProps) {
  const snoozeUndoRef = useRef<HTMLButtonElement | null>(null);
  const notRelevantUndoRef = useRef<HTMLButtonElement | null>(null);
  const previousSnoozedItemRef = useRef<PotentialOpportunityItem | null>(null);
  const previousNotRelevantItemRef = useRef<PotentialOpportunityItem | null>(null);
  const snoozeUndoHeldFocusRef = useRef(false);
  const notRelevantUndoHeldFocusRef = useRef(false);

  useEffect(() => {
    if (recentlySnoozedItem) snoozeUndoRef.current?.focus();
  }, [recentlySnoozedItem]);

  useEffect(() => {
    if (recentlyNotRelevantItem) notRelevantUndoRef.current?.focus();
  }, [recentlyNotRelevantItem]);

  useEffect(() => {
    const previousItem = previousSnoozedItemRef.current;
    previousSnoozedItemRef.current = recentlySnoozedItem;
    if (previousItem && !recentlySnoozedItem && snoozeUndoHeldFocusRef.current) {
      snoozeUndoHeldFocusRef.current = false;
      focusPanelHeading();
    }
  }, [recentlySnoozedItem]);

  useEffect(() => {
    const previousItem = previousNotRelevantItemRef.current;
    previousNotRelevantItemRef.current = recentlyNotRelevantItem;
    if (previousItem && !recentlyNotRelevantItem && notRelevantUndoHeldFocusRef.current) {
      notRelevantUndoHeldFocusRef.current = false;
      focusPanelHeading();
    }
  }, [recentlyNotRelevantItem]);

  return (
    <>
      {recentlySnoozedItem ? (
        <div role="status" data-potential-opportunity-undo="true" style={noticeStyle}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: "0.875rem" }}>
            <Clock size={13} strokeWidth={2.4} />
            Snoozed until {formatReturnDate(recentlySnoozedItem.snoozedUntil)}.
          </span>
          {onUndoSnooze ? (
            <button
              type="button"
              ref={snoozeUndoRef}
              onFocus={() => {
                snoozeUndoHeldFocusRef.current = true;
              }}
              onBlur={(event) => {
                if (event.relatedTarget) snoozeUndoHeldFocusRef.current = false;
              }}
              className="hover-btn"
              onClick={async () => {
                void trackPotentialOpportunityCtaTapped({
                  surface: "dashboard",
                  sourceType: recentlySnoozedItem.sourceType,
                  action: "undo_snooze",
                  tier,
                });
                const restored = await onUndoSnooze(recentlySnoozedItem);
                if (restored !== false) focusRestoredOpportunity(recentlySnoozedItem);
              }}
              style={undoButtonStyle}
            >
              Undo
            </button>
          ) : null}
        </div>
      ) : null}

      {recentlyNotRelevantItem ? (
        <div role="status" data-potential-opportunity-not-relevant-undo="true" style={noticeStyle}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: "0.875rem" }}>
            <EyeOff aria-hidden="true" size={13} strokeWidth={2.4} />
            Marked Not Relevant for this evidence version.
          </span>
          {onUndoNotRelevant ? (
            <button
              type="button"
              ref={notRelevantUndoRef}
              onFocus={() => {
                notRelevantUndoHeldFocusRef.current = true;
              }}
              onBlur={(event) => {
                if (event.relatedTarget) notRelevantUndoHeldFocusRef.current = false;
              }}
              className="hover-btn"
              onClick={async () => {
                void trackPotentialOpportunityCtaTapped({
                  surface: "dashboard",
                  sourceType: recentlyNotRelevantItem.sourceType,
                  action: "undo_not_relevant",
                  tier,
                });
                const restored = await onUndoNotRelevant(recentlyNotRelevantItem);
                if (restored !== false) focusRestoredOpportunity(recentlyNotRelevantItem);
              }}
              style={undoButtonStyle}
            >
              Undo
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
