import { useEffect, useState } from "react";

import type { TrackedCardIncentive } from "./cardIncentives.js";

export function useTrackedCardIncentives() {
  const [cardIncentives, setCardIncentives] = useState<TrackedCardIncentive[]>([]);

  useEffect(() => {
    let cancelled = false;
    let removeListener = () => {};

    void import("./cardIncentives.js")
      .then(({ CARD_INCENTIVES_UPDATED_EVENT, loadCardIncentives }) => {
        if (cancelled) return;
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
          removeListener = () => {
            window.removeEventListener(CARD_INCENTIVES_UPDATED_EVENT, refresh);
          };
        }
      })
      .catch(() => {
        if (!cancelled) setCardIncentives([]);
      });

    return () => {
      cancelled = true;
      removeListener();
    };
  }, []);

  return cardIncentives;
}
