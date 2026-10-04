// Fixed, approved issuer-program discovery. Captures are RESEARCH_ONLY, never production
// promotion authority. Every DNS/request hop uses the existing counted admitted transport.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { APPROVED_ACQUISITION_LEDGER } from "./acquisition-approved-extension.mjs";
import { createAccountedRequestScheduler } from "./acquisition-grant-ledger.mjs";
import { ACCOUNTED_CONSUMER_CAMPAIGN_PREFIXES, installSharedAdmittedTransportGuard } from "./acquisition-accounted-consumers.mjs";
import { CATALOG_REFRESH_GRANT_ID, currentRewardsAcquisitionGrant } from "./catalog-refresh-grant-policy.mjs";
import { fetchRewardsEvidenceObservation, stableHash } from "./catalog-rewards-evidence-audit.mjs";
import { scanGeneratedContent } from "./scan-generated-content.mjs";

const sources = [
  { id: "chase-ink-unlimited-bonus", cardName: "Ink Business Unlimited", url: "https://creditcards.chase.com/business-credit-cards/ink/unlimited", hosts: ["creditcards.chase.com", "www.chase.com", "chase.com"] },
  { id: "chase-ink-premier-bonus", cardName: "Ink Business Premier", url: "https://creditcards.chase.com/business-credit-cards/ink/premier", hosts: ["creditcards.chase.com", "www.chase.com", "chase.com"] },
  { id: "chase-reserve-business-bonus", cardName: "Chase Sapphire Reserve for Business", url: "https://creditcards.chase.com/business-credit-cards/sapphire/reserve", hosts: ["creditcards.chase.com", "www.chase.com", "chase.com"] },
  { id: "capital-venture-x-bonus", cardName: "Venture X Rewards", url: "https://www.capitalone.com/credit-cards/venture-x/", hosts: ["www.capitalone.com", "capitalone.com"] },
];
const directory = "/Users/michaeljacobsen/Desktop/CatalystCash Docs/Testing and QA/github-synchronization-20261003/source-bonus-research";
if (currentRewardsAcquisitionGrant(APPROVED_ACQUISITION_LEDGER) !== CATALOG_REFRESH_GRANT_ID) throw new Error("approved source-refresh grant is not active");
fs.mkdirSync(directory, { recursive: true });
for (const source of sources) {
  const attemptId = crypto.randomBytes(16).toString("hex");
  const scheduler = createAccountedRequestScheduler({ ledgerPath: APPROVED_ACQUISITION_LEDGER,
    campaign: ACCOUNTED_CONSUMER_CAMPAIGN_PREFIXES.rewardsEvidence + "quarter-research-" + attemptId,
    attemptId, maximumStarts: 1 });
  try {
    const target = { cardName: source.cardName, cohort: "RESEARCH_ONLY", sourceOrigin: "APPROVED_QUARTER_PROGRAM_RESEARCH",
      sourceUrl: source.url, allowedHosts: source.hosts, claims: [], claimSetHash: stableHash([]),
      rowFactHash: stableHash({ campaign: "approved-bonus-review", program: source.id }), sourcePolicyHash: stableHash(source) };
    const observation = await fetchRewardsEvidenceObservation(target, 8000, { accounted: {
      hop: (host, run) => scheduler(host, () => run(Date.now() + 8000)),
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
