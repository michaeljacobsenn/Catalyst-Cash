import { useCallback, useEffect, useState } from "react";

import { haptic } from "../../haptics.js";
import { trackInteraction } from "../../funnelAnalytics.js";
import { log } from "../../logger.js";
import { forget, learn } from "../../merchantMap.js";
import { getCategoryLabel, getNormalizedCategoryKey } from "./helpers";
import {
  MERCHANT_CATEGORY_RULES_UPDATED_EVENT,
  buildMerchantCategoryRuleFromTransaction,
  deleteMerchantCategoryRule,
  isPotentialExclusionRule,
  loadMerchantCategoryRules,
  saveMerchantCategoryRule,
  type MerchantCategoryRule,
  type MerchantCategoryRuleMatchMode,
} from "./merchantCategoryRules";
import type { TransactionRecord } from "./types";

interface MerchantCategoryRuleToast {
  success?: (message: string) => void;
  error?: (message: string) => void;
}

export function useMerchantCategoryRules({
  onRuleSaved,
  toast,
}: {
  onRuleSaved?: () => void;
  toast?: MerchantCategoryRuleToast | undefined;
} = {}) {
  const [merchantCategoryRules, setMerchantCategoryRules] = useState<MerchantCategoryRule[]>([]);

  useEffect(() => {
    let cancelled = false;
    const refreshRules = () => loadMerchantCategoryRules()
      .then(rules => {
        if (!cancelled) setMerchantCategoryRules(rules);
      })
      .catch(() => {
        if (!cancelled) setMerchantCategoryRules([]);
      });
    void refreshRules();
    if (typeof window !== "undefined") {
      window.addEventListener(MERCHANT_CATEGORY_RULES_UPDATED_EVENT, refreshRules);
    }
    return () => {
      cancelled = true;
      if (typeof window !== "undefined") {
        window.removeEventListener(MERCHANT_CATEGORY_RULES_UPDATED_EVENT, refreshRules);
      }
    };
  }, []);

  const handleSaveMerchantCategoryRule = useCallback(async (
    txn: TransactionRecord,
    category: string,
    matchMode: MerchantCategoryRuleMatchMode
  ) => {
    const rule = buildMerchantCategoryRuleFromTransaction(txn, category, matchMode);
    if (!rule) {
      toast?.error?.("Could not create that category rule");
      return;
    }
    try {
      const nextRules = await saveMerchantCategoryRule(rule);
      await learn(rule.pattern, rule.category);
      setMerchantCategoryRules(nextRules);
      onRuleSaved?.();
      void trackInteraction("category_correction_saved", {
        source: "ledger",
        matchMode,
        outcome: getNormalizedCategoryKey(txn.category, txn.description) === rule.category ? "confirmed" : "corrected",
      });
      haptic.light();
      toast?.success?.(`Saved ${getCategoryLabel(rule.category)} rule`);
    } catch (error) {
      log.warn("transactions", "Failed to save merchant category rule", {
        error: error instanceof Error ? error.message : "unknown",
      });
      toast?.error?.("Could not save that category rule");
    }
  }, [onRuleSaved, toast]);

  const handleDeleteMerchantCategoryRule = useCallback(async (ruleId: string) => {
    try {
      const deletedRule = merchantCategoryRules.find(rule => rule.id === ruleId);
      const nextRules = await deleteMerchantCategoryRule(ruleId);
      if (deletedRule && !isPotentialExclusionRule(deletedRule)) await forget(deletedRule.pattern);
      setMerchantCategoryRules(nextRules);
      haptic.light();
      toast?.success?.("Category rule deleted");
    } catch (error) {
      log.warn("transactions", "Failed to delete merchant category rule", {
        error: error instanceof Error ? error.message : "unknown",
      });
      toast?.error?.("Could not delete that category rule");
    }
  }, [merchantCategoryRules, toast]);

  return {
    merchantCategoryRules,
    handleSaveMerchantCategoryRule,
    handleDeleteMerchantCategoryRule,
  };
}
