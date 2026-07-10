import { useEffect, useState } from "react";

import { T } from "../constants.js";
import { refreshRevenueCatCustomerInfo } from "../subscription/revenueCatCustomerInfo.js";
import { getTrialStateFromCustomerInfo } from "../subscription/trial.js";

export default function TrialPlanStatus() {
  const [daysRemaining, setDaysRemaining] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    void refreshRevenueCatCustomerInfo()
      .then((customerInfo) => {
        if (cancelled) return;
        const state = getTrialStateFromCustomerInfo(customerInfo);
        setDaysRemaining(state.status === "active" ? state.daysRemaining : null);
      })
      .catch(() => {
        if (!cancelled) setDaysRemaining(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (daysRemaining == null) return null;
  return (
    <div
      aria-label="Pro trial status"
      style={{
        padding: "8px 16px 12px",
        borderBottom: `1px solid ${T.border.subtle}`,
        color: T.text.secondary,
        fontSize: 12,
      }}
    >
      Pro trial · {daysRemaining} day{daysRemaining === 1 ? "" : "s"} remaining
    </div>
  );
}
