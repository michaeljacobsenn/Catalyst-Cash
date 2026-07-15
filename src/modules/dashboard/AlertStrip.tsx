import { useState } from "react";

import { T } from "../constants.js";
import { titleCaseHeading } from "../textCase.js";

interface FinancialAlert {
  color: string;
  text: string;
  title: string;
}

export default function AlertStrip({ alerts }: { alerts?: FinancialAlert[] | null }) {
  const [expanded, setExpanded] = useState(false);
  if (!Array.isArray(alerts) || alerts.length === 0) return null;
  const visibleAlerts = expanded ? alerts : alerts.slice(0, 3);
  const hiddenCount = Math.max(0, alerts.length - visibleAlerts.length);

  return (
    <div role="status" aria-live="polite" aria-label="Financial alerts" data-signals-list="true">
      <div style={{ marginBottom: 10 }}>
        <div style={{ color: T.text.primary, fontSize: 13.5, fontWeight: 850 }}>What Changed</div>
        <div style={{ marginTop: 3, color: T.text.secondary, fontSize: 10.5 }}>Trends worth keeping in view.</div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 8 }}>
        {visibleAlerts.map((alert, index) => (
          <div
            key={`${alert.title}-${index}`}
            style={{
              minWidth: 0,
              display: "grid",
              gridTemplateColumns: "6px minmax(0, 1fr)",
              gap: 10,
              alignItems: "start",
              padding: "11px 12px",
              borderRadius: T.radius.sm,
              background: T.bg.card,
            }}
          >
            <span aria-hidden="true" style={{ width: 6, height: 6, marginTop: 4, borderRadius: 99, background: alert.color }} />
            <div style={{ minWidth: 0 }}>
              <div style={{ color: alert.color, fontSize: 9.5, fontWeight: 850, fontFamily: T.font.mono }}>
                {titleCaseHeading(alert.title)}
              </div>
              <div style={{ marginTop: 3, color: T.text.secondary, fontSize: 10.5, lineHeight: 1.4 }}>{alert.text}</div>
            </div>
          </div>
        ))}
      </div>
      {alerts.length > 3 ? (
        <button
          type="button"
          onClick={() => setExpanded((current) => !current)}
          aria-expanded={expanded}
          style={{
            marginTop: 8,
            minHeight: 40,
            padding: "0 10px",
            border: "none",
            borderRadius: T.radius.sm,
            background: "transparent",
            color: T.text.secondary,
            fontSize: 10,
            fontWeight: 800,
          }}
        >
          {expanded ? "Show fewer signals" : `Show ${hiddenCount} more`}
        </button>
      ) : null}
    </div>
  );
}
