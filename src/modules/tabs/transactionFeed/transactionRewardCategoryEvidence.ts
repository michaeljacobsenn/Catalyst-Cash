import { inferMerchantIdentity } from "../../../../shared/merchantIdentity.js";
import type { MerchantCategory } from "../../../types/index.js";
import {
  categoryEvidenceQualifies,
  type CategoryEvidenceProvenance,
} from "../../nearbyMerchants.js";

interface TransactionCategoryEvidenceInput {
  id?: string;
  category?: string | null;
  categoryEvidence?: CategoryEvidenceProvenance | null;
  subcategory?: string | null;
  accountName?: string;
  description?: string;
  merchantName?: string | null;
  merchantId?: string | null;
  merchantMcc?: number | string | null;
  name?: string;
}

function applySuperstoreRewardOverride(
  merchantIdentity: ReturnType<typeof inferMerchantIdentity>,
) {
  if (merchantIdentity.merchantBrand === "target" || merchantIdentity.merchantBrand === "walmart") {
    merchantIdentity.rewardCategory = "catch-all";
  }
  return merchantIdentity;
}

export function resolveTransactionRewardCategoryEvidence(
  txn: TransactionCategoryEvidenceInput,
  manualPreview: boolean,
) {
  const inferredMerchantIdentity = applySuperstoreRewardOverride(inferMerchantIdentity({
    merchantId: txn.merchantId,
    merchantName: txn.merchantName || txn.description || txn.name || txn.accountName || "",
    description: txn.description || txn.name || txn.accountName || "",
    category: txn.category || "catch-all",
    subcategory: txn.subcategory || "",
    mcc: txn.merchantMcc,
  }));
  const mccIdentity = txn.merchantMcc == null
    ? null
    : inferMerchantIdentity({ mcc: txn.merchantMcc });
  const categoryIdentity = inferMerchantIdentity({
    category: txn.category || "",
    subcategory: txn.subcategory || "",
  });
  const evidence = txn.categoryEvidence;
  const providerUsesMcc = Boolean(
    evidence?.origin === "provider-receipt"
      && evidence.provider === "plaid"
      && txn.merchantMcc != null,
  );
  const expectedCategory = (providerUsesMcc
    ? mccIdentity?.rewardCategory
    : categoryIdentity.rewardCategory) || "catch-all";
  const categoryEvidenceQualified = categoryEvidenceQualifies(evidence, {
    category: expectedCategory as MerchantCategory,
    recordId: txn.id,
    ...(providerUsesMcc ? { providerCategoryCode: txn.merchantMcc } : {}),
  });
  const qualifiedRewardCategory = categoryEvidenceQualified ? evidence.category : null;
  const mccEvidenceQualified = Boolean(categoryEvidenceQualified && providerUsesMcc);
  const rewardCategory = manualPreview
    ? inferredMerchantIdentity.rewardCategory || txn.category || "catch-all"
    : qualifiedRewardCategory || "catch-all";
  const merchantIdentity = manualPreview
    ? inferredMerchantIdentity
    : {
        ...inferredMerchantIdentity,
        merchantId: null,
        merchantKey: null,
        merchantBrand: null,
        merchantType: mccEvidenceQualified ? mccIdentity?.merchantType || null : null,
        merchantMcc: mccEvidenceQualified ? mccIdentity?.merchantMcc ?? null : null,
        rewardCategory,
        isTravelPortal: false,
        travelPortalBrand: null,
        isDirectTravelMerchant: Boolean(
          mccEvidenceQualified && mccIdentity?.isDirectTravelMerchant,
        ),
      };

  return { merchantIdentity, rewardCategory, categoryEvidenceQualified };
}
