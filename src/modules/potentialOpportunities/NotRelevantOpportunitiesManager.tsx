import { EyeOff } from "../icons.js";
import { T } from "../constants.js";
import type { PotentialOpportunityItem } from "./model.js";

function focusRestoredOpportunity(sourceKey?: string) {
  if (typeof document === "undefined") return;
  const focus = () => {
    const rows = Array.from(document.querySelectorAll<HTMLElement>("[data-potential-opportunity-source-key]"));
    const row = sourceKey
      ? rows.find((candidate) => candidate.dataset.potentialOpportunitySourceKey === sourceKey)
      : rows[0];
    row?.querySelector<HTMLButtonElement>("[data-potential-opportunity-primary-action]")?.focus();
  };
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(focus);
  else setTimeout(focus, 0);
}

export default function NotRelevantOpportunitiesManager({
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
    <details data-not-relevant-opportunities-manager="true" style={{ borderTop: `1px solid ${T.border.subtle}` }}>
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
        <EyeOff aria-hidden="true" size={15} strokeWidth={2.4} />
        Manage Not Relevant Opportunities ({items.length})
      </summary>
      <div role="list" aria-label="Not Relevant opportunities" style={{ display: "grid", gap: 8, padding: "4px 0 10px" }}>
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
              Hidden for this evidence version; a changed signal may return.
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
