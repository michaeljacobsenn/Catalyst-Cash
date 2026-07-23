import { Clock } from "../icons";
import { T } from "../constants.js";
import type { PotentialOpportunityItem } from "./model.js";

function formatReturnDate(value?: string) {
  const raw = String(value || "").trim();
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(raw);
  const date = new Date(dateOnly ? `${raw}T12:00:00` : raw);
  if (!Number.isFinite(date.getTime())) return "its scheduled date";
  return new Intl.DateTimeFormat(undefined, dateOnly
    ? { dateStyle: "medium" }
    : { dateStyle: "medium", timeStyle: "short" }
  ).format(date);
}

function focusRestoredOpportunity(sourceKey?: string) {
  if (typeof document === "undefined") return;
  requestAnimationFrame(() => {
    const rows = Array.from(document.querySelectorAll<HTMLElement>("[data-potential-opportunity-source-key]"));
    const row = sourceKey
      ? rows.find((candidate) => candidate.dataset.potentialOpportunitySourceKey === sourceKey)
      : rows[0];
    row?.querySelector<HTMLButtonElement>("[data-potential-opportunity-primary-action]")?.focus();
  });
}

export default function SnoozedOpportunitiesManager({
  items,
  onRestore,
  onRestoreAll,
}: {
  items: PotentialOpportunityItem[];
  onRestore?: (item: PotentialOpportunityItem) => boolean | void | Promise<boolean | void>;
  onRestoreAll?: () => boolean | void | Promise<boolean | void>;
}) {
  if (items.length === 0) return null;

  return (
    <details data-snoozed-opportunities-manager="true" style={{ borderTop: `1px solid ${T.border.subtle}` }}>
      <summary
        style={{
          minHeight: 44,
          display: "flex",
          alignItems: "center",
          gap: 8,
          color: T.text.secondary,
          fontSize: "0.875rem",
          fontWeight: 800,
          cursor: "pointer",
          listStylePosition: "inside",
        }}
      >
        <Clock aria-hidden="true" size={15} strokeWidth={2.4} />
        Manage Snoozed Opportunities ({items.length})
      </summary>
      <div role="list" aria-label="Snoozed opportunities" style={{ display: "grid", gap: 8, padding: "4px 0 10px" }}>
        {items.map((item) => (
          <div
            key={`${item.sourceKey}:${item.id}`}
            role="listitem"
            style={{
              display: "grid",
              gridTemplateColumns: "minmax(0, 1fr) auto",
              alignItems: "center",
              gap: 10,
              minHeight: 44,
            }}
          >
            <span style={{ minWidth: 0, color: T.text.secondary, fontSize: "0.875rem", lineHeight: 1.45, overflowWrap: "anywhere" }}>
              <strong style={{ display: "block", color: T.text.primary, overflowWrap: "anywhere" }}>{item.title}</strong>
              Returns {formatReturnDate(item.snoozedUntil)}
            </span>
            {onRestore ? (
              <button
                type="button"
                className="hover-btn"
                aria-label={`Restore: ${item.title}`}
                onClick={async () => {
                  const restored = await onRestore(item);
                  if (restored !== false) focusRestoredOpportunity(item.sourceKey);
                }}
                style={{
                  minHeight: 44,
                  padding: "8px 12px",
                  borderRadius: 8,
                  border: `1px solid ${T.border.subtle}`,
                  background: "transparent",
                  color: T.accent.primary,
                  fontSize: "0.875rem",
                  fontWeight: 850,
                  cursor: "pointer",
                }}
              >
                Restore
              </button>
            ) : null}
          </div>
        ))}
        {items.length > 1 && onRestoreAll ? (
          <button
            type="button"
            className="hover-btn"
            onClick={async () => {
              const restored = await onRestoreAll();
              if (restored !== false) focusRestoredOpportunity();
            }}
            style={{
              justifySelf: "start",
              minHeight: 44,
              padding: "8px 12px",
              borderRadius: 8,
              border: `1px solid ${T.border.subtle}`,
              background: "transparent",
              color: T.accent.primary,
              fontSize: "0.875rem",
              fontWeight: 850,
              cursor: "pointer",
            }}
          >
            Restore All
          </button>
        ) : null}
      </div>
    </details>
  );
}

export { formatReturnDate };
