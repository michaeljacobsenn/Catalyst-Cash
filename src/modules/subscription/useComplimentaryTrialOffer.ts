import { useEffect, useState } from "react";

import { SUBSCRIPTION_STATE_CHANGED_EVENT } from "../subscription.js";
import { getDeferredTrialOfferState } from "./trial.js";

export default function useComplimentaryTrialOffer(enabled = true) {
  const [visible, setVisible] = useState<boolean | null>(enabled ? null : false);

  useEffect(() => {
    if (!enabled) {
      setVisible(false);
      return;
    }

    let cancelled = false;
    const refresh = () => {
      void getDeferredTrialOfferState()
        .then((result) => {
          if (!cancelled) setVisible(result.visible);
        })
        .catch(() => {
          if (!cancelled) setVisible(false);
        });
    };
    const handleSubscriptionStateChange = (event: Event) => {
      const tier = (event as CustomEvent<{ tier?: string }>).detail?.tier;
      if (tier === "pro" && !cancelled) setVisible(false);
    };

    refresh();
    window.addEventListener(SUBSCRIPTION_STATE_CHANGED_EVENT, handleSubscriptionStateChange);
    return () => {
      cancelled = true;
      window.removeEventListener(SUBSCRIPTION_STATE_CHANGED_EVENT, handleSubscriptionStateChange);
    };
  }, [enabled]);

  return visible;
}
