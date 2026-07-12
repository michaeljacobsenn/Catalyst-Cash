import { useEffect, useState } from "react";

export function useOptimisticTrialOfferVisibility(enabled: boolean) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void import("../../subscription/trial.js")
      .then(async ({
        getOptimisticTrialOfferEligibility,
        getTrialEligibility,
        isDefinitiveTrialIneligibility,
      }) => {
        const optimistic = await getOptimisticTrialOfferEligibility();
        if (cancelled) return;
        setVisible(optimistic.eligible);
        if (!optimistic.eligible) return;

        try {
          const result = await getTrialEligibility();
          if (!cancelled && isDefinitiveTrialIneligibility(result)) {
            setVisible(false);
          }
        } catch {
          // A network, timeout, 404, or 5xx failure must not hide the offer.
        }
      })
      .catch(() => {
        // Keep the current client-derived visibility on unexpected import errors.
      });
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  return visible;
}
