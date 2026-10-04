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
    "id": "capital-one-ventureone-business-50000-4500-90-bonus-review",
    "cardName": "VentureOne Business",
    "url": "https://www.capitalone.com/small-business/credit-cards/ventureone-business/",
    "hosts": [
      "www.capitalone.com",
      "capitalone.com"
    ]
  },
  {
    "id": "capital-one-spark-cash-1000-10000-90-bonus-review",
    "cardName": "Spark Cash",
    "url": "https://www.capitalone.com/small-business/credit-cards/spark-cash/",
    "hosts": [
      "www.capitalone.com",
      "capitalone.com"
    ]
  },
  {
    "id": "capital-one-spark-cash-select-750-6000-90-bonus-review",
    "cardName": "Spark Cash Select",
    "url": "https://www.capitalone.com/small-business/credit-cards/spark-cash-select/",
    "hosts": [
      "www.capitalone.com",
      "capitalone.com"
    ]
  },
  {
    "id": "capital-one-spark-cash-plus-2000-30000-90-bonus-review",
    "cardName": "Spark Cash Plus",
    "url": "https://www.capitalone.com/small-business/credit-cards/spark-cash-plus/",
    "hosts": [
      "www.capitalone.com",
      "capitalone.com"
    ]
  },
  {
    "id": "capital-one-venture-x-business-150000-30000-90-bonus-review",
    "cardName": "Venture X Business",
    "url": "https://www.capitalone.com/small-business/credit-cards/venture-x-business/",
    "hosts": [
      "www.capitalone.com",
      "capitalone.com"
    ]
  },
  {
    "id": "capital-one-savor-250-500-90-bonus-review",
    "cardName": "Savor Cash Rewards",
    "url": "https://www.capitalone.com/credit-cards/savor/",
    "hosts": [
      "www.capitalone.com",
      "capitalone.com"
    ]
  },
  {
    "id": "capital-one-quicksilver-200-500-90-bonus-review",
    "cardName": "Quicksilver Cash Rewards",
    "url": "https://www.capitalone.com/credit-cards/cash-back/quicksilver/",
    "hosts": [
      "www.capitalone.com",
      "capitalone.com"
    ]
  },
  {
    "id": "amex-platinum-175000-12000-180-bonus-review",
    "cardName": "The Platinum Card from American Express",
    "url": "https://www.americanexpress.com/us/credit-cards/card/platinum/",
    "hosts": [
      "www.americanexpress.com",
      "americanexpress.com"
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
