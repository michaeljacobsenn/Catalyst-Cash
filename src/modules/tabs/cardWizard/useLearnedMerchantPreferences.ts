import { useEffect, useState } from "react";

import {
  MERCHANT_CATEGORY_RULES_UPDATED_EVENT,
  loadMerchantCategoryRules,
} from "../transactionFeed/merchantCategoryRules";
import { buildLearnedMerchantOptions } from "./merchantCategorization";
import type { MerchantOption } from "./persistence";

export function useLearnedMerchantPreferences() {
  const [merchants, setMerchants] = useState<MerchantOption[]>([]);

  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      void loadMerchantCategoryRules().then(rules => {
        if (!cancelled) setMerchants(buildLearnedMerchantOptions(rules));
      });
    };
    refresh();
    window.addEventListener(MERCHANT_CATEGORY_RULES_UPDATED_EVENT, refresh);
    return () => {
      cancelled = true;
      window.removeEventListener(MERCHANT_CATEGORY_RULES_UPDATED_EVENT, refresh);
    };
  }, []);

  return merchants;
}
