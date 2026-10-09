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
    "id": "citi-aadvantage-business-65000-4000-120-bonus-review",
    "cardName": "Citi / AAdvantage Business World Elite Mastercard",
    "url": "https://www.citi.com/credit-cards/citi-aadvantage-business-credit-card",
    "hosts": [
      "www.citi.com"
    ]
  },
  {
    "id": "citi-aadvantage-mileup-15000-500-90-bonus-review",
    "cardName": "American Airlines AAdvantage MileUp Card",
    "url": "https://creditcards.aa.com/credit-cards/citi-mileup-card-american-airlines-direct/",
    "hosts": [
      "creditcards.aa.com"
    ]
  },
  {
    "id": "barclays-wyndham-earner-business-45000-3000-90-bonus-review",
    "cardName": "Wyndham Rewards Earner Business Card",
    "url": "https://www.wyndhamrewardscreditcard.com/earner-business-card/",
    "hosts": [
      "www.wyndhamrewardscreditcard.com"
    ]
  },
  {
    "id": "barclays-emirates-premium-70000-3000-90-bonus-review",
    "cardName": "Emirates Skywards Premium World Elite Mastercard",
    "url": "https://cards.barclaycardus.com/banking/cards/emirates-skywards-premium-world-elite-mastercard/",
    "hosts": [
      "cards.barclaycardus.com"
    ]
  },
  {
    "id": "barclays-emirates-rewards-40000-3000-90-bonus-review",
    "cardName": "Emirates Skywards Rewards World Elite Mastercard",
    "url": "https://cards.barclaycardus.com/banking/cards/emirates-skywards-rewards-world-elite-mastercard/",
    "hosts": [
      "cards.barclaycardus.com"
    ]
  },
  {
    "id": "barclays-princess-20000-princess-points-1000-90-bonus-review",
    "cardName": "Princess Cruises Rewards Visa Card",
    "url": "https://cards.barclaycardus.com/banking/credit-card/princess/visa-signature/co-brand-partner-site/fa2c9fe2-570f-4194-83e3-8db3ed2700b7?referrerid=PCLFAQ",
    "hosts": [
      "cards.barclaycardus.com"
    ]
  },
  {
    "id": "barclays-holland-america-20000-1000-90-bonus-review",
    "cardName": "Holland America Line Rewards Visa Card",
    "url": "https://www.hollandamerica.com/en/us/cruise-deals/deals-card-configuration/VISACC",
    "hosts": [
      "www.hollandamerica.com"
    ]
  },
  {
    "id": "barclays-jetblue-10000-1000-90-bonus-review",
    "cardName": "JetBlue Card",
    "url": "https://cards.barclaycardus.com/banking/cards/jetblue-card/",
    "hosts": [
      "cards.barclaycardus.com"
    ]
  },
  {
    "id": "aaa-daily-advantage-100-1000-90-bonus-review",
    "cardName": "AAA Daily Advantage Visa Signature Credit Card",
    "url": "https://www.ace.aaa.com/financial/aaa-credit-card/daily-advantage-card.html",
    "hosts": [
      "www.ace.aaa.com"
    ]
  },
  {
    "id": "aaa-travel-advantage-100-1000-90-bonus-review",
    "cardName": "AAA Travel Advantage Visa Signature Credit Card",
    "url": "https://www.hoosier.aaa.com/financial/visa-credit-card",
    "hosts": [
      "www.hoosier.aaa.com"
    ]
  },
  {
    "id": "penfed-power-cash-100-1500-90-bonus-review",
    "cardName": "PenFed Power Cash Rewards Visa Signature",
    "url": "https://www.penfed.org/credit-cards",
    "hosts": [
      "www.penfed.org"
    ]
  },
  {
    "id": "verizon-visa-150-1500-90-bonus-review",
    "cardName": "Verizon Visa Card",
    "url": "https://www.verizon.com/financial-services/verizon-visa-card/",
    "hosts": [
      "www.verizon.com"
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
