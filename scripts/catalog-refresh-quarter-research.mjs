// Fixed, approved issuer-program discovery. Captures are RESEARCH_ONLY, never production
// promotion authority. Every DNS/request hop uses the existing counted admitted transport.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { APPROVED_ACQUISITION_LEDGER } from "./acquisition-approved-extension.mjs";
import { createAccountedRequestScheduler, readAcquisitionLedger } from "./acquisition-grant-ledger.mjs";
import { ACCOUNTED_CONSUMER_CAMPAIGN_PREFIXES, installSharedAdmittedTransportGuard } from "./acquisition-accounted-consumers.mjs";
import { CATALOG_REFRESH_GRANT_ID, currentRewardsAcquisitionGrant } from "./catalog-refresh-grant-policy.mjs";
import { fetchRewardsEvidenceObservation, stableHash } from "./catalog-rewards-evidence-audit.mjs";
import { scanGeneratedContent } from "./scan-generated-content.mjs";

const sources = [
  {
    "id": "bofa-customized-cash-200-1000-90-bonus-review",
    "cardName": "Bank of America Customized Cash Rewards credit card",
    "url": "https://www.bankofamerica.com/credit-cards/products/cash-back-credit-card/",
    "hosts": [
      "www.bankofamerica.com"
    ]
  },
  {
    "id": "bofa-unlimited-cash-200-1000-90-bonus-review",
    "cardName": "Bank of America Unlimited Cash Rewards credit card",
    "url": "https://www.bankofamerica.com/credit-cards/products/unlimited-cash-back-credit-card/",
    "hosts": [
      "www.bankofamerica.com"
    ]
  },
  {
    "id": "bofa-premium-rewards-60000-4000-90-bonus-review",
    "cardName": "Bank of America Premium Rewards credit card",
    "url": "https://www.bankofamerica.com/credit-cards/products/premium-rewards-credit-card/",
    "hosts": [
      "www.bankofamerica.com"
    ]
  },
  {
    "id": "bofa-travel-rewards-25000-1000-90-bonus-review",
    "cardName": "Bank of America Travel Rewards credit card",
    "url": "https://www.bankofamerica.com/credit-cards/products/travel-rewards-credit-card/",
    "hosts": [
      "www.bankofamerica.com"
    ]
  },
  {
    "id": "bofa-premium-rewards-elite-75000-5000-90-bonus-review",
    "cardName": "Bank of America Premium Rewards Elite credit card",
    "url": "https://www.bankofamerica.com/credit-cards/products/premium-rewards-elite-credit-card/",
    "hosts": [
      "www.bankofamerica.com"
    ]
  },
  {
    "id": "wells-fargo-active-cash-200-500-90-bonus-review",
    "cardName": "Wells Fargo Active Cash Card",
    "url": "https://www.wellsfargo.com/credit-cards/active-cash/terms/",
    "hosts": [
      "www.wellsfargo.com"
    ]
  },
  {
    "id": "wells-fargo-autograph-20000-1000-90-bonus-review",
    "cardName": "Wells Fargo Autograph Card",
    "url": "https://www.wellsfargo.com/credit-cards/autograph-visa/terms/",
    "hosts": [
      "www.wellsfargo.com"
    ]
  },
  {
    "id": "wells-fargo-autograph-journey-60000-4000-90-bonus-review",
    "cardName": "Wells Fargo Autograph Journey Card",
    "url": "https://www.wellsfargo.com/credit-cards/autograph-journey-visa/terms/",
    "hosts": [
      "www.wellsfargo.com"
    ]
  },
  {
    "id": "wells-fargo-signify-business-cash-500-5000-90-bonus-review",
    "cardName": "Signify Business Cash Card by Wells Fargo",
    "url": "https://www.wellsfargo.com/biz/business-credit/credit-cards/signify-business-cash-credit-card-terms-conditions/",
    "hosts": [
      "www.wellsfargo.com"
    ]
  },
  {
    "id": "bofa-business-advantage-unlimited-cash-500-5000-90-bonus-review",
    "cardName": "Business Advantage Unlimited Cash Rewards Mastercard",
    "url": "https://business.bankofamerica.com/en/credit-cards",
    "hosts": [
      "business.bankofamerica.com"
    ]
  },
  {
    "id": "bofa-atmos-ascent-70000-2500-90-bonus-review",
    "cardName": "Alaska Airlines Visa Signature credit card",
    "url": "https://www.bankofamerica.com/credit-cards/products/alaska-airlines-credit-card/",
    "hosts": [
      "www.bankofamerica.com"
    ]
  },
  {
    "id": "bofa-air-france-klm-50000-2000-90-bonus-review",
    "cardName": "Air France KLM Visa Signature Credit Card",
    "url": "https://www.bankofamerica.com/credit-cards/products/air-france-credit-card/",
    "hosts": [
      "www.bankofamerica.com"
    ]
  },
  {
    "id": "bofa-allways-30000-1500-90-bonus-review",
    "cardName": "Allways Rewards Visa Card",
    "url": "https://www.bankofamerica.com/credit-cards/products/allegiant-credit-card/",
    "hosts": [
      "www.bankofamerica.com"
    ]
  },
  {
    "id": "bofa-ncl-20000-1000-90-bonus-review",
    "cardName": "Norwegian Cruise Line World Mastercard",
    "url": "https://www.bankofamerica.com/credit-cards/products/norwegian-cruise-lines-credit-card/",
    "hosts": [
      "www.bankofamerica.com"
    ]
  },
  {
    "id": "bofa-royal-one-30000-1500-90-bonus-review",
    "cardName": "Royal ONE Visa Signature Credit Card",
    "url": "https://www.bankofamerica.com/credit-cards/products/royal-one-credit-card/",
    "hosts": [
      "www.bankofamerica.com"
    ]
  },
  {
    "id": "bofa-royal-one-plus-60000-2500-90-bonus-review",
    "cardName": "Royal ONE Plus Visa Signature Credit Card",
    "url": "https://www.bankofamerica.com/credit-cards/products/royal-one-plus-credit-card/",
    "hosts": [
      "www.bankofamerica.com"
    ]
  }
];
const directory = "/Users/michaeljacobsen/Desktop/CatalystCash Docs/Testing and QA/github-synchronization-20261003/source-bonus-research";
if (currentRewardsAcquisitionGrant(APPROVED_ACQUISITION_LEDGER) !== CATALOG_REFRESH_GRANT_ID) throw new Error("approved source-refresh grant is not active");
fs.mkdirSync(directory, { recursive: true });
for (const source of sources) {
  const attemptId = crypto.randomBytes(16).toString("hex");
  const scheduler = createAccountedRequestScheduler({ ledgerPath: APPROVED_ACQUISITION_LEDGER,
    campaign: ACCOUNTED_CONSUMER_CAMPAIGN_PREFIXES.rewardsEvidence + "quarter-research-" + attemptId,
    attemptId, maximumStarts: 5 });
  try {
    const target = { cardName: source.cardName, cohort: "RESEARCH_ONLY", sourceOrigin: "APPROVED_CATALOG_SOURCE_RESEARCH",
      sourceUrl: source.url, allowedHosts: source.hosts, claims: [], claimSetHash: stableHash([]),
      rowFactHash: stableHash({ campaign: "approved-bonus-review", program: source.id }), sourcePolicyHash: stableHash(source) };
    const observation = await fetchRewardsEvidenceObservation(target, 8000, { accounted: {
      hop: async (host, run) => {
        const records = readAcquisitionLedger(APPROVED_ACQUISITION_LEDGER).records.filter(row => row.type === "START");
        const wait = Math.max(0, 510 - (Date.now() - Date.parse(records.at(-1)?.at)));
        if (Number.isFinite(wait) && wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
        return scheduler(host, () => run(Date.now() + 8000));
      },
      transportScope: async run => {
        const guard = installSharedAdmittedTransportGuard({ label: "approved quarter research",
          codes: { unadmitted: "ACQUISITION_TRANSPORT_UNADMITTED", concurrent: "ACQUISITION_TRANSPORT_GUARD_CONCURRENT" } });
        try { return await run(); } finally { guard.restore(); }
      },
    } });
    const capture = { schemaVersion: 1, status: "RESEARCH_ONLY_NO_PROMOTION_AUTHORITY", source,
      attemptId, baseline: scheduler.baseline(), startsAdmitted: scheduler.startsAdmitted(), observation };
    const name = source.id + "-" + attemptId + ".json";
    const bytes = JSON.stringify(capture, null, 2) + "\n";
    scanGeneratedContent(name, bytes);
    fs.writeFileSync(path.join(directory, name), bytes, { flag: "wx", mode: 0o600 });
    console.log(JSON.stringify({ file: name, fetch: observation.fetchStatus, httpStatus: observation.httpStatus,
      starts: scheduler.startsAdmitted(), captureHash: observation.evidenceCapture?.captureHash || null }));
  } finally { scheduler.close(); }
}
