import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  attributeIssuer,
  extractIndexLinks,
  identityTokens,
  planDiscoveryBatch,
  runDiscoveryBatch,
} from "./freshness-source-discovery.mjs";

const ALLOWLIST = JSON.parse(fs.readFileSync(
  path.resolve("scripts/discovery/official-root-allowlist.json"), "utf8",
));

function cohort(recordIds) {
  return { surfaceId: "REWARDS_CATALOG", records: recordIds.map((recordId) => ({ recordId })) };
}

function indexPage(links) {
  const anchors = links
    .map(([href, text]) => `<a class="tile" href="${href}">${text}</a>`)
    .join("");
  return `<html><body>${anchors}</body></html>`;
}

function transport(pages) {
  const seen = [];
  const fetchIndex = async (url) => {
    seen.push(url);
    const page = pages[url];
    if (!page) return { status: 404, finalUrl: url, redirectChain: [], body: null };
    return { status: 200, finalUrl: page.finalUrl || url, redirectChain: page.redirectChain || [], body: page.body };
  };
  return { fetchIndex, seen };
}

describe("official-index discovery proposes candidates without supplying evidence", () => {
  it("attributes an issuer only from an identity token in the record id", () => {
    expect(attributeIssuer("rewards-card:chase-sapphire-preferred", ALLOWLIST).issuerId).toBe("chase");
    expect(attributeIssuer("rewards-card:american-express-green-card", ALLOWLIST).issuerId)
      .toBe("american-express");
    const guessed = attributeIssuer("rewards-card:cash-magnet-card", ALLOWLIST);
    expect(guessed.issuerId).toBeNull();
    expect(guessed.reasonCode).toBe("ISSUER_IDENTITY_NOT_ESTABLISHED");
  });

  it("keeps unattributed records in the cohort instead of guessing them into a batch", () => {
    const batch = planDiscoveryBatch({
      cohort: cohort([
        "rewards-card:chase-sapphire-preferred",
        "rewards-card:chase-freedom-unlimited",
        "rewards-card:citi-double-cash-card",
        "rewards-card:amazon-visa",
      ]),
      allowlist: ALLOWLIST,
      maxIndexRequests: 8,
    });
    expect(batch.issuers.map((issuer) => issuer.issuerId)).toEqual(["chase", "citi"]);
    expect(batch.unresolved).toEqual([
      { recordId: "rewards-card:amazon-visa", reasonCode: "ISSUER_IDENTITY_NOT_ESTABLISHED" },
    ]);
    expect(batch.live).toBe(false);
    expect(batch.suppliesEvidence).toBe(false);
    // The plan is reproducible from its inputs alone.
    expect(planDiscoveryBatch({
      cohort: cohort([
        "rewards-card:citi-double-cash-card",
        "rewards-card:chase-freedom-unlimited",
        "rewards-card:amazon-visa",
        "rewards-card:chase-sapphire-preferred",
      ]),
      allowlist: ALLOWLIST,
      maxIndexRequests: 8,
    }).batchCanonicalHash).toBe(batch.batchCanonicalHash);
  });

  it("bounds planned index requests and defers the remainder explicitly", () => {
    const batch = planDiscoveryBatch({
      cohort: cohort(["rewards-card:chase-sapphire-preferred", "rewards-card:citi-double-cash-card"]),
      allowlist: ALLOWLIST,
      maxIndexRequests: 2,
    });
    expect(batch.plannedIndexRequests).toBe(2);
    expect(batch.issuers.map((issuer) => issuer.issuerId)).toEqual(["chase"]);
    expect(batch.unresolved).toEqual([
      { recordId: "rewards-card:citi-double-cash-card", reasonCode: "OUTSIDE_BOUNDED_BATCH" },
    ]);
    expect(() => planDiscoveryBatch({
      cohort: cohort(["rewards-card:chase-sapphire-preferred"]),
      allowlist: ALLOWLIST,
      maxIndexRequests: 41,
    })).toThrow(/maxIndexRequests/);
  });

  it("follows only plain public HTTPS links inside the declared authority", () => {
    const links = extractIndexLinks(indexPage([
      ["/personal/credit-cards/sapphire-preferred", "Sapphire Preferred"],
      ["https://www.chase.com/personal/credit-cards/freedom-unlimited", "Freedom Unlimited"],
      ["http://www.chase.com/personal/credit-cards/insecure", "Insecure"],
      ["https://partner.example.com/personal/credit-cards/off-authority", "Off authority"],
      ["https://www.chase.com/personal/checking/not-an-index-root", "Wrong section"],
      ["https://redacted-userinfo@www.chase.com/personal/credit-cards/userinfo", "Userinfo"],
      ["https://www.chase.com:8443/personal/credit-cards/nonstandard-port", "Non-standard port"],
    ]), {
      baseUrl: "https://www.chase.com/personal/credit-cards/",
      allowedHosts: ["www.chase.com", "creditcards.chase.com"],
      rootPrefixes: ["https://www.chase.com/personal/credit-cards/", "https://creditcards.chase.com/"],
    });
    expect(links.map((link) => link.url)).toEqual([
      "https://www.chase.com/personal/credit-cards/sapphire-preferred",
      "https://www.chase.com/personal/credit-cards/freedom-unlimited",
    ]);
  });

  it("emits exactly one attributed proposal per cohort record", async () => {
    const batch = planDiscoveryBatch({
      cohort: cohort([
        "rewards-card:chase-sapphire-preferred",
        "rewards-card:chase-freedom-unlimited",
        "rewards-card:amazon-visa",
      ]),
      allowlist: ALLOWLIST,
      maxIndexRequests: 2,
    });
    const { fetchIndex, seen } = transport({
      "https://www.chase.com/personal/credit-cards/": {
        body: indexPage([
          ["/personal/credit-cards/sapphire-preferred", "Sapphire Preferred Credit Card"],
          ["/personal/credit-cards/freedom-unlimited", "Freedom Unlimited Credit Card"],
        ]),
      },
      "https://creditcards.chase.com/": { body: indexPage([]) },
    });
    const result = await runDiscoveryBatch({ batch, allowlist: ALLOWLIST, fetchIndex });

    expect(seen).toEqual(["https://www.chase.com/personal/credit-cards/", "https://creditcards.chase.com/"]);
    expect(result.indexRequests).toBe(2);
    expect(result.proposals).toHaveLength(3);
    expect(result.counts).toEqual({ CANDIDATE: 2, AMBIGUOUS: 0, UNRESOLVED: 1 });

    const sapphire = result.proposals.find((p) => p.recordId === "rewards-card:chase-sapphire-preferred");
    expect(sapphire.status).toBe("CANDIDATE");
    expect(sapphire.candidateUrls[0].url)
      .toBe("https://www.chase.com/personal/credit-cards/sapphire-preferred");
    expect(sapphire.candidateUrls[0].discoveredFrom)
      .toEqual(["https://www.chase.com/personal/credit-cards/", "https://www.chase.com/personal/credit-cards/"]);
    expect(sapphire.candidateUrls[0].indexContentHash).toMatch(/^[a-f0-9]{64}$/);
    expect(sapphire.attributionBasis).toBe("RECORD_ID_ISSUER_IDENTITY_TOKEN");
    // Discovery proposes; it never claims evidence.
    expect(sapphire.evidence).toBeNull();
    expect(sapphire.verified).toBe(false);
    expect(result.suppliesEvidence).toBe(false);

    const unattributed = result.proposals.find((p) => p.recordId === "rewards-card:amazon-visa");
    expect(unattributed.status).toBe("UNRESOLVED");
    expect(unattributed.reasonCodes).toEqual(["ISSUER_IDENTITY_NOT_ESTABLISHED"]);
  });

  it("never reassigns a URL that already belongs to another record", async () => {
    const batch = planDiscoveryBatch({
      cohort: cohort(["rewards-card:citi-double-cash-card"]),
      allowlist: ALLOWLIST,
      maxIndexRequests: 1,
    });
    const reserved = "https://www.citi.com/credit-cards/citi-double-cash-credit-card";
    const { fetchIndex } = transport({
      "https://www.citi.com/credit-cards/": {
        body: indexPage([[reserved, "Citi Double Cash Card"]]),
      },
    });
    const result = await runDiscoveryBatch({
      batch, allowlist: ALLOWLIST, fetchIndex, reservedUrls: [reserved],
    });
    const proposal = result.proposals[0];
    expect(proposal.status).toBe("UNRESOLVED");
    expect(proposal.candidateUrls).toEqual([]);
    expect(proposal.withheldUrls).toEqual([{ url: reserved, reasonCode: "URL_BOUND_TO_ANOTHER_RECORD" }]);
    expect(proposal.reasonCodes).toEqual(["ONLY_MATCH_BELONGS_TO_ANOTHER_RECORD"]);
  });

  it("counts redirects against the ceiling and refuses an off-authority landing", async () => {
    const batch = planDiscoveryBatch({
      cohort: cohort(["rewards-card:citi-double-cash-card"]),
      allowlist: ALLOWLIST,
      maxIndexRequests: 1,
    });
    const { fetchIndex } = transport({
      "https://www.citi.com/credit-cards/": {
        body: indexPage([["https://www.citi.com/credit-cards/double-cash", "Citi Double Cash Card"]]),
        finalUrl: "https://offers.partner.example/citi",
        redirectChain: ["https://offers.partner.example/citi"],
      },
    });
    const result = await runDiscoveryBatch({ batch, allowlist: ALLOWLIST, fetchIndex });
    expect(result.indexes[0].authorityHeld).toBe(false);
    expect(result.indexes[0].discoveredFrom)
      .toEqual(["https://www.citi.com/credit-cards/", "https://offers.partner.example/citi"]);
    expect(result.indexRequests).toBe(2);
    expect(result.proposals[0].status).toBe("UNRESOLVED");
    expect(result.proposals[0].reasonCodes).toEqual(["NO_MATCHING_OFFICIAL_INDEX_ENTRY"]);
  });

  it("reports more than one official entry as ambiguous rather than choosing", async () => {
    const batch = planDiscoveryBatch({
      cohort: cohort(["rewards-card:citi-double-cash-card"]),
      allowlist: ALLOWLIST,
      maxIndexRequests: 1,
    });
    const { fetchIndex } = transport({
      "https://www.citi.com/credit-cards/": {
        body: indexPage([
          ["/credit-cards/citi-double-cash-card", "Citi Double Cash Card"],
          ["/credit-cards/citi-double-cash-card-offer", "Citi Double Cash Card offer"],
        ]),
      },
    });
    const result = await runDiscoveryBatch({ batch, allowlist: ALLOWLIST, fetchIndex });
    expect(result.proposals[0].status).toBe("AMBIGUOUS");
    expect(result.proposals[0].candidateUrls).toHaveLength(2);
    expect(result.proposals[0].reasonCodes).toEqual(["MULTIPLE_OFFICIAL_INDEX_ENTRIES"]);
  });

  it("requires an injected admitted transport and a complete cohort", async () => {
    const batch = planDiscoveryBatch({
      cohort: cohort(["rewards-card:citi-double-cash-card"]),
      allowlist: ALLOWLIST,
      maxIndexRequests: 1,
    });
    await expect(runDiscoveryBatch({ batch, allowlist: ALLOWLIST }))
      .rejects.toThrow(/admitted fetch/);
    const { fetchIndex } = transport({});
    await expect(runDiscoveryBatch({
      batch: { ...batch, cohortRecordCount: 2 }, allowlist: ALLOWLIST, fetchIndex,
    })).rejects.toThrow(/exactly one proposal/);
  });

  it("keeps identity tokens free of words that would match every product", () => {
    expect(identityTokens("rewards-card:chase-sapphire-preferred-credit-card"))
      .toEqual(["chase", "preferred", "sapphire"]);
  });
});
