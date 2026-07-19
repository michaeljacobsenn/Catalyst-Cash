import type { ReactNode } from "react";

import { ChevronDown } from "../../icons.js";

interface TransactionReviewSectionProps {
  id: string;
  title: string;
  summary: string;
  icon: ReactNode;
  expanded: boolean;
  onToggle: () => void;
  children: ReactNode;
}

export default function TransactionReviewSection({
  id,
  title,
  summary,
  icon,
  expanded,
  onToggle,
  children,
}: TransactionReviewSectionProps) {
  const triggerId = `${id}-trigger`;
  const panelId = `${id}-panel`;

  return (
    <section className="txn-review-section" data-expanded={String(expanded)}>
      <button
        type="button"
        id={triggerId}
        className="txn-review-section-trigger"
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={onToggle}
      >
        <span className="txn-review-section-icon" aria-hidden="true">{icon}</span>
        <span className="txn-review-section-heading">
          <strong>{title}</strong>
          <small>{summary}</small>
        </span>
        <ChevronDown className="txn-review-section-chevron" size={18} aria-hidden="true" />
      </button>
      <div
        id={panelId}
        className="txn-review-section-panel"
        role="region"
        aria-labelledby={triggerId}
        hidden={!expanded}
      >
        {children}
      </div>
    </section>
  );
}
