import { useEffect, useState } from "react";

import {
  CARD_INCENTIVES_UPDATED_EVENT,
  loadCardIncentives,
  type TrackedCardIncentive,
} from "./cardIncentives.js";

export function useTrackedCardIncentives() {
  const [cardIncentives, setCardIncentives] = useState<TrackedCardIncentive[]>([]);

  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      void loadCardIncentives()
        .then((next) => {
          if (!cancelled) setCardIncentives(next);
        })
        .catch(() => {
          if (!cancelled) setCardIncentives([]);
        });
    };
    refresh();
    if (typeof window !== "undefined") {
      window.addEventListener(CARD_INCENTIVES_UPDATED_EVENT, refresh);
    }
    return () => {
      cancelled = true;
      if (typeof window !== "undefined") {
        window.removeEventListener(CARD_INCENTIVES_UPDATED_EVENT, refresh);
      }
    };
  }, []);

  return cardIncentives;
}
