import crypto from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";
import { historicalV5PromotionFixture } from "./test-helpers/rewards-history-fixture.mjs";

import { installAcquisitionAccounting } from "./acquisition-grant-ledger.mjs";

import {
  REWARDS_EVIDENCE_ALLOWED_HOSTS,
  assertAllowedRewardsEvidenceUrl,
  buildRewardsEvidenceTargets,
  canonicalJson,
  createRewardsEvidencePinnedLookup,
  deriveExactWelcomeBonusCandidates,
  evaluateNormalizedRewardsCapture,
  evaluateRewardsSemanticEvidence,
  extractModeledRewardsClaims,
  extractVisibleEvidenceText,
  fetchRewardsEvidenceObservation,
  getRewardsSurfaceContractHash,
  isPublicRewardsEvidenceAddress,
  normalizeEvidenceText,
  parseRewardsEvidenceAuditArgs,
  redactRewardsObservationUrl,
  replayRewardsEvidenceObservation,
  proveRewardsEvidenceClaim,
  sanitizeRewardsObservationForStorage,
  selectRewardsEvidenceAuditCandidates,
  sha256,
  stableHash,
  validateRewardsEvidenceDebtInvariant,
  validateRewardsEvidenceArtifact,
  runRewardsEvidenceAudit,
  writeRewardsEvidenceArtifactAtomically,
} from "./catalog-rewards-evidence-audit.mjs";
import {
  REWARDS_EVIDENCE_ALGORITHM_VERSION,
  encodeNormalizedEvidenceCapture,
} from "./catalog-rewards-evidence-security.mjs";
import { validateReconciledRewardsEvidenceHistory } from "./rewards-evidence-reconciliation-validation.mjs";

function fixtureCatalog() {
  return {
    version: "test",
    PUBLIC_WELCOME_BONUSES: [
      {
        id: "bonus:candidate",
        issuer: "Chase",
        cardName: "Candidate Card",
        source: "https://creditcards.chase.com/candidate",
        cardMatchers: [{ names: ["Candidate Card", "Candidate Alias"] }],
      },
      {
        id: "bonus:fuzzy-trap",
        issuer: "Chase",
        cardName: "Unmatched Card Plus",
        source: "https://creditcards.chase.com/unmatched-plus",
      },
    ],
    REWARDS_CATALOG: {
      "Candidate Card": {
        currency: "CASH",
        "catch-all": 1.5,
      },
      "Promoted Rewards Card": {
        currency: "CHASE_UR",
        dining: 3,
        source: "https://creditcards.chase.com/promoted",
        lastReviewed: "2026-07-26",
      },
      "Unmatched Card": {
        currency: "CASH",
        "catch-all": 1,
      },
    },
  };
}

function evidenceBody(cardName, sentence) {
  return `
    <html>
      <head><title>${cardName}</title></head>
      <body>
        <main>
          <h1>${cardName}</h1>
          <p>${sentence}</p>
          <p>Review the official rewards program terms, eligibility rules, exclusions,
          purchase definitions, and account disclosures before applying. Rewards are
          subject to the issuer agreement and the account must remain open and in good standing.</p>
        </main>
      </body>
    </html>
  `;
}

function observationFor(target, body, observedAt = "2026-07-26T12:00:00.000Z") {
  const semanticWithCapture = evaluateRewardsSemanticEvidence(
    target.cardName,
    target.claims,
    body,
    "text/html; charset=utf-8",
    { includeNormalizedCapture: true },
  );
  const { normalizedCapture, ...semantic } = semanticWithCapture;
  return {
    cardName: target.cardName,
    cohort: target.cohort,
    sourceOrigin: target.sourceOrigin,
    sourceUrl: target.sourceUrl,
    claimSetHash: target.claimSetHash,
    rowFactHash: target.rowFactHash,
    sourcePolicyHash: target.sourcePolicyHash,
    algorithmVersion: REWARDS_EVIDENCE_ALGORITHM_VERSION,
    observedAt,
    fetchStatus: "OK",
    httpStatus: 200,
    finalUrl: target.sourceUrl,
    finalHost: new URL(target.sourceUrl).hostname,
    redirectCount: 0,
    redirectHosts: [new URL(target.sourceUrl).hostname],
    contentType: "text/html; charset=utf-8",
    contentBytes: Buffer.byteLength(body),
    evidenceCapture: encodeNormalizedEvidenceCapture(normalizedCapture),
    ...semantic,
  };
}

function expectedCatalogDebt(catalog, observations = []) {
  const byName = new Map(observations.map((entry) => [entry.cardName, entry]));
  return buildRewardsEvidenceTargets(catalog)
    .filter((target) => target.cohort !== "PROMOTED_VERIFIED")
    .map((target) => ({
      cardName: target.cardName,
      cohort: target.cohort,
      sourceOrigin: target.sourceOrigin,
      candidateSource: target.sourceUrl,
      exactRawName: target.exactRawName,
      bonusId: target.bonusId,
      urlPolicyStatus: target.urlPolicyStatus,
      semanticStatus: target.cohort === "EXACT_NAME_CANDIDATE_DEBT"
        ? byName.get(target.cardName)?.semanticStatus || "NOT_OBSERVED"
        : "NO_EXACT_RAW_NAME_SOURCE",
      proposal: {
        category: byName.get(target.cardName)?.fetchStatus === "BROKEN"
          ? "REPLACEMENT_SOURCE"
          : "WATCHER_MISS",
        owner: "catalog-daily-investigator",
        workflowPhase: "RESEARCH",
        autoPromotion: false,
      },
      promotionPolicy: "Candidate evidence never mutates or promotes a catalog row automatically",
    }));
}

function artifactFor(catalog, observations) {
  const catalogDebt = expectedCatalogDebt(catalog, observations);
  const targets = buildRewardsEvidenceTargets(catalog);
  return {
    schemaVersion: 2,
    algorithmVersion: REWARDS_EVIDENCE_ALGORITHM_VERSION,
    surfaceContractHash: getRewardsSurfaceContractHash(),
    sourceRegistryHash: stableHash(targets.map((target) => ({
      cardName: target.cardName,
      sourcePolicyHash: target.sourcePolicyHash,
    }))),
    rewardsCatalogHash: stableHash(catalog.REWARDS_CATALOG),
    catalogDebt,
    catalogDebtHash: stableHash(catalogDebt),
    observations,
    observationsHash: stableHash(observations),
  };
}

describe("catalog rewards evidence audit", () => {
  it("defaults to a cheap status read and bounds every network control", () => {
    expect(parseRewardsEvidenceAuditArgs([])).toEqual({
      mode: "status",
      limit: 200,
      only: null,
      cohort: null,
      missingOnly: false,
      concurrency: 3,
      timeoutMs: 8_000,
    });
    expect(parseRewardsEvidenceAuditArgs([
      "--write",
      "--limit", "5",
      "--only", "sapphire",
      "--cohort", "candidate",
      "--missing-only",
      "--concurrency", "2",
      "--timeout-ms", "5000",
    ])).toEqual({
      mode: "write",
      limit: 5,
      only: "sapphire",
      cohort: "candidate",
      missingOnly: true,
      concurrency: 2,
      timeoutMs: 5_000,
    });
    expect(parseRewardsEvidenceAuditArgs(["--replay"]).mode).toBe("replay");
    expect(() => parseRewardsEvidenceAuditArgs(["--check", "--write"])).toThrow(/mutually exclusive/);
    expect(() => parseRewardsEvidenceAuditArgs(["--limit", "501"])).toThrow(/1 to 500/);
    expect(() => parseRewardsEvidenceAuditArgs(["--concurrency", "7"])).toThrow(/1 to 6/);
    expect(() => parseRewardsEvidenceAuditArgs(["--cohort", "unmatched"])).toThrow(/promoted or candidate/);
  });

  it("derives candidates by exact raw-name equality only, including exact declared aliases", () => {
    const rewards = {
      "Candidate Card": {},
      "Candidate Alias": {},
      "candidate card": {},
      "Candidate": {},
    };
    const bonuses = fixtureCatalog().PUBLIC_WELCOME_BONUSES;
    const result = deriveExactWelcomeBonusCandidates(rewards, bonuses);
    expect(result["Candidate Card"]).toHaveLength(1);
    expect(result["Candidate Alias"]).toHaveLength(1);
    expect(result["candidate card"]).toEqual([]);
    expect(result.Candidate).toEqual([]);
    expect(result["Candidate Card"][0]).toMatchObject({
      rawName: "Candidate Card",
      source: "https://creditcards.chase.com/candidate",
    });
  });

  it("keeps promoted, exact-candidate, and unmatched debt cohorts distinct", () => {
    const targets = buildRewardsEvidenceTargets(fixtureCatalog());
    expect(targets.map(({ cardName, cohort, sourceOrigin }) => ({ cardName, cohort, sourceOrigin }))).toEqual([
      {
        cardName: "Candidate Card",
        cohort: "EXACT_NAME_CANDIDATE_DEBT",
        sourceOrigin: "PUBLIC_WELCOME_BONUSES_EXACT_RAW_NAME",
      },
      {
        cardName: "Promoted Rewards Card",
        cohort: "PROMOTED_VERIFIED",
        sourceOrigin: "CATALOG_ROW",
      },
      {
        cardName: "Unmatched Card",
        cohort: "UNMATCHED_EVIDENCE_DEBT",
        sourceOrigin: null,
      },
    ]);
    expect(targets.find((target) => target.cardName === "Unmatched Card").sourceUrl).toBeNull();
  });

  it("extracts conjunctive modeled rules, temporal facts, caps, and fees while excluding valuations", () => {
    const claims = extractModeledRewardsClaims("Modeled Card", {
      currency: "POINTS",
      dining: 3,
      annualFee: 95,
      pointValuation: 1.25,
      rotating: 5,
      bonusRules: [{
        categories: ["travel"],
        merchantTypes: ["hotel"],
        merchantBrands: ["airbnb"],
        portalPrograms: ["issuer travel"],
        multiplier: 5,
      }],
      caps: { rotating: 1500 },
      capPeriods: { rotating: "quarter" },
      rotatingCalendar: {
        "2026-Q3": { categories: ["gas"] },
      },
    });
    expect(claims.map((claim) => claim.id)).toEqual(expect.arrayContaining([
      "rate:dining",
      "rate:rotating",
      "bonus:0:category:0:travel",
      "cap:rotating",
      "annual-fee",
      "rotating:2026-Q3:0:gas",
    ]));
    expect(claims.map((claim) => claim.id)).not.toEqual(expect.arrayContaining([
      "rate:annualFee",
      "rate:pointValuation",
    ]));
    const conjunctive = claims.find((claim) => claim.id === "bonus:0:category:0:travel");
    expect(canonicalJson(conjunctive.anchorGroups)).toContain("airbnb");
    expect(canonicalJson(conjunctive.anchorGroups)).toContain("hotel");
    expect(canonicalJson(conjunctive.anchorGroups)).toContain("issuer travel");
    expect(new Set(claims.map((claim) => claim.id)).size).toBe(claims.length);
  });

  it("requires every modeled rate, category, merchant, and cap to be proved nearby", () => {
    const row = {
      currency: "POINTS",
      dining: 3,
      bonusRules: [{
        categories: ["travel"],
        merchantBrands: ["airbnb"],
        multiplier: 5,
      }],
      caps: { travel: 1500 },
      capPeriods: { travel: "quarter" },
    };
    const claims = extractModeledRewardsClaims("Proof Card", row);
    const complete = evidenceBody(
      "Proof Card",
      "Earn 3x points on dining and restaurants. Earn 5x points on travel purchases, "
      + "including Airbnb purchases. The travel rewards apply to up to $1,500 in purchases per quarter.",
    );
    const verified = evaluateRewardsSemanticEvidence("Proof Card", claims, complete, "text/html");
    expect(verified.semanticStatus).toBe("VERIFIED");
    expect(verified.claimResults.every((claim) => claim.status === "PROVED")).toBe(true);
    expect(verified.claimResults.every((claim) => sha256(claim.excerpt) === claim.excerptHash)).toBe(true);

    const missingMerchant = evidenceBody(
      "Proof Card",
      "Earn 3x points on dining and restaurants. Earn 5x points on travel purchases. "
      + "The travel rewards apply to up to $1,500 in purchases per quarter.",
    );
    const debt = evaluateRewardsSemanticEvidence("Proof Card", claims, missingMerchant, "text/html");
    expect(debt.semanticStatus).toBe("EVIDENCE_DEBT");
    expect(debt.semanticReason).toBe("CLAIM_PROOF_INCOMPLETE");
    expect(debt.claimResults.find((claim) => claim.claimId.startsWith("bonus:")).status).toBe("MISSING");
  });

  it("rejects a nearby rate that belongs to a different category", () => {
    const wrongClaims = extractModeledRewardsClaims("Scoped Card", { currency: "POINTS", dining: 5 });
    const correctClaims = extractModeledRewardsClaims("Scoped Card", { currency: "POINTS", dining: 3 });
    const body = evidenceBody(
      "Scoped Card",
      "Earn 5x points on travel purchases and earn 3x points on dining purchases.",
    );
    const wrong = evaluateRewardsSemanticEvidence("Scoped Card", wrongClaims, body, "text/html");
    const correct = evaluateRewardsSemanticEvidence("Scoped Card", correctClaims, body, "text/html");
    expect(wrong.semanticStatus).toBe("EVIDENCE_DEBT");
    expect(wrong.claimResults[0].status).toBe("MISSING");
    expect(correct.semanticStatus).toBe("VERIFIED");
  });

  it("normalizes issuer number formats and inline text nodes without weakening typed claims", () => {
    const cashClaims = extractModeledRewardsClaims("Inline Cash Card", {
      currency: "CASH",
      "catch-all": 1.5,
      caps: { "catch-all": 50000 },
      capPeriods: { "catch-all": "year" },
    });
    const cashBody = evidenceBody(
      "Inline Cash Card",
      "Earn <strong>1.50</strong><span>%</span> cash back on all other eligible purchases "
      + "on up to $50 k in purchases per year.",
    );
    expect(evaluateRewardsSemanticEvidence(
      "Inline Cash Card",
      cashClaims,
      cashBody,
      "text/html",
    ).semanticStatus).toBe("VERIFIED");

    const milesClaims = extractModeledRewardsClaims("Miles Format Card", {
      currency: "AA_AADVANTAGE",
      dining: 2,
    });
    expect(evaluateRewardsSemanticEvidence(
      "Miles Format Card",
      milesClaims,
      evidenceBody("Miles Format Card", "Earn 2 AAdvantage miles on dining purchases."),
      "text/html",
    ).semanticStatus).toBe("VERIFIED");
  });

  it("rejects non-rate point counts while supporting attached x across denominations", () => {
    for (const { currency, sentence } of [
      { currency: "POINTS", sentence: "Earn 3x points on dining purchases." },
      { currency: "DELTA_SKYMILES", sentence: "Earn 3x Delta miles on dining purchases." },
      { currency: "AVIOS", sentence: "Earn 3x Avios on dining purchases." },
    ]) {
      const claims = extractModeledRewardsClaims("Typed Units Card", { currency, dining: 3 });
      expect(evaluateRewardsSemanticEvidence(
        "Typed Units Card",
        claims,
        evidenceBody("Typed Units Card", sentence),
        "text/html",
      ).semanticStatus, currency).toBe("VERIFIED");
    }

    const pointsClaims = extractModeledRewardsClaims("Not A Rate Card", {
      currency: "POINTS",
      dining: 3,
    });
    for (const sentence of [
      "Earn 3 bonus points on dining purchases after opening the account.",
      "Redeem 3 loyalty points on dining purchases.",
    ]) {
      expect(evaluateRewardsSemanticEvidence(
        "Not A Rate Card",
        pointsClaims,
        evidenceBody("Not A Rate Card", sentence),
        "text/html",
      ).semanticStatus, sentence).toBe("EVIDENCE_DEBT");
    }
  });

  it("binds typed program prefixes and hierarchical reward headings", () => {
    const thankYouClaims = extractModeledRewardsClaims("Program Prefix Card", {
      currency: "CITI_TYP",
      "catch-all": 1,
    });
    expect(evaluateRewardsSemanticEvidence(
      "Program Prefix Card",
      thankYouClaims,
      evidenceBody(
        "Program Prefix Card",
        "Earn 1 ThankYou point for every $1 spent on all other purchases.",
      ),
      "text/html",
    ).semanticStatus).toBe("VERIFIED");

    const headingClaims = extractModeledRewardsClaims("Heading Rate Card", {
      currency: "CASH",
      "catch-all": 1,
    });
    const headingBody = "<html><head><title>Heading Rate Card</title></head><body>"
      + "<h1>Heading Rate Card</h1><h2>1%</h2><h3>on other eligible purchases</h3>"
      + "<p>Cash back is earned on qualifying purchases. Official terms describe exclusions, "
      + "merchant coding, redemptions, account standing, and complete program disclosures.</p>"
      + "</body></html>";
    expect(evaluateRewardsSemanticEvidence(
      "Heading Rate Card",
      headingClaims,
      headingBody,
      "text/html",
    ).semanticStatus).toBe("VERIFIED");
  });

  it("refuses to reconstruct separate nodes from adjacency under the same heading", () => {
    const claims = extractModeledRewardsClaims("Adjacent Nodes Card", {
      currency: "CASH",
      "catch-all": 2,
      caps: { "catch-all": 50000 },
      capPeriods: { "catch-all": "year" },
    });
    const body = "<html><head><title>Adjacent Nodes Card</title></head><body>"
      + "<h1>Adjacent Nodes Card</h1><h2>Cash back</h2>"
      + "<div>2%</div><div>cash back</div><div>on all eligible purchases</div>"
      + "<div>on up to $50,000 in purchases per calendar year</div>"
      + "<p>Official rewards terms describe eligibility, exclusions, purchases, redemptions, "
      + "merchant coding, account standing, and complete program disclosures.</p></body></html>";
    const result = evaluateRewardsSemanticEvidence("Adjacent Nodes Card", claims, body, "text/html");
    expect(result.semanticStatus).toBe("EVIDENCE_DEBT");
    expect(result.claimResults.some((claim) => claim.status === "MISSING")).toBe(true);
  });

  it("rejects negated and conditional rates but accepts the exact asserted rate", () => {
    const wrongClaims = extractModeledRewardsClaims("Negation Card", { currency: "POINTS", dining: 5 });
    const correctClaims = extractModeledRewardsClaims("Negation Card", { currency: "POINTS", dining: 3 });
    const negatedBody = evidenceBody(
      "Negation Card",
      "Dining does not earn 5x points; dining earns 3x points on eligible purchases.",
    );
    expect(evaluateRewardsSemanticEvidence("Negation Card", wrongClaims, negatedBody, "text/html").semanticStatus)
      .toBe("EVIDENCE_DEBT");
    expect(evaluateRewardsSemanticEvidence("Negation Card", correctClaims, negatedBody, "text/html").semanticStatus)
      .toBe("VERIFIED");
    const conditionalBody = evidenceBody(
      "Negation Card",
      "Earn up to 5x points on dining after meeting eligibility requirements.",
    );
    expect(evaluateRewardsSemanticEvidence("Negation Card", wrongClaims, conditionalBody, "text/html").semanticStatus)
      .toBe("EVIDENCE_DEBT");
  });

  it("rejects hidden and sibling-variant proof containers", () => {
    const claims = extractModeledRewardsClaims("Target Card", { currency: "POINTS", dining: 5 });
    const disclosure = "<p>Official rewards terms describe eligibility, exclusions, purchases, redemptions, account standing, merchant coding, billing, and complete program disclosures for cardmembers.</p>";
    const hidden = "<html><head><title>Target Card</title></head><body><h1>Target Card</h1>"
      + "<div hidden>Earn 5x points on dining purchases.</div>" + disclosure + "</body></html>";
    expect(evaluateRewardsSemanticEvidence("Target Card", claims, hidden, "text/html").semanticStatus)
      .toBe("EVIDENCE_DEBT");
    const sibling = "<html><head><title>Target Card</title></head><body><h1>Target Card</h1>"
      + disclosure + "<h2>Target Reserve Card</h2><p>Earn 5x points on dining purchases.</p></body></html>";
    expect(evaluateRewardsSemanticEvidence("Target Card", claims, sibling, "text/html").semanticStatus)
      .toBe("EVIDENCE_DEBT");
  });

  it("rejects alternate negation and exclusion grammar", () => {
    const claims = extractModeledRewardsClaims("Negative Card", { currency: "POINTS", dining: 5 });
    for (const sentence of [
      "No 5x points on dining.",
      "Dining is ineligible for the 5x points rate.",
      "5x points excludes dining.",
    ]) {
      expect(
        evaluateRewardsSemanticEvidence(
          "Negative Card",
          claims,
          evidenceBody("Negative Card", sentence),
          "text/html",
        ).semanticStatus,
        sentence,
      ).toBe("EVIDENCE_DEBT");
    }
  });

  it("accepts modeled portal grammar but requires every conjunctive rule dimension in one relation", () => {
    const portalClaims = extractModeledRewardsClaims("Portal Card", {
      currency: "POINTS",
      bonusRules: [{ categories: ["travel"], portalOnly: true, multiplier: 5 }],
    });
    expect(evaluateRewardsSemanticEvidence(
      "Portal Card",
      portalClaims,
      evidenceBody("Portal Card", "Earn 5x points on travel when you book through the travel portal."),
      "text/html",
    ).semanticStatus).toBe("VERIFIED");

    const universalPortalClaims = extractModeledRewardsClaims("Universal Portal Card", {
      currency: "POINTS",
      bonusRules: [{
        categories: ["travel"],
        merchantTypes: ["hotel", "rental_car"],
        portalPrograms: ["chase_travel"],
        portalOnly: true,
        multiplier: 8,
      }],
    });
    expect(evaluateRewardsSemanticEvidence(
      "Universal Portal Card",
      universalPortalClaims,
      evidenceBody("Universal Portal Card", "Earn 8x points on all purchases through Chase Travel."),
      "text/html",
    ).semanticStatus).toBe("VERIFIED");

    const brandedDirectClaims = extractModeledRewardsClaims("Branded Direct Card", {
      currency: "AA_AADVANTAGE",
      bonusRules: [{
        categories: ["travel"],
        merchantTypes: ["airline"],
        merchantBrands: ["american_airlines"],
        directOnly: true,
        multiplier: 2,
      }],
    });
    expect(evaluateRewardsSemanticEvidence(
      "Branded Direct Card",
      brandedDirectClaims,
      evidenceBody(
        "Branded Direct Card",
        "Earn 2 AAdvantage miles for every dollar spent on eligible American Airlines purchases.",
      ),
      "text/html",
    ).semanticStatus).toBe("VERIFIED");

    const relationalClaims = extractModeledRewardsClaims("Marriott Test Card", {
      currency: "POINTS",
      bonusRules: [{
        categories: ["travel"],
        merchantBrands: ["marriott"],
        merchantTypes: ["hotel"],
        directOnly: true,
        multiplier: 5,
      }],
    });
    const disconnected = evidenceBody(
      "Marriott Test Card",
      "Earn 5x points on travel purchases. Marriott members receive welcome benefits. "
      + "Hotels may be booked directly with each property.",
    );
    expect(evaluateRewardsSemanticEvidence(
      "Marriott Test Card",
      relationalClaims,
      disconnected,
      "text/html",
    ).semanticStatus).toBe("EVIDENCE_DEBT");
    const connected = evidenceBody(
      "Marriott Test Card",
      "Earn 5x points on travel purchases at Marriott hotels booked directly with Marriott.",
    );
    expect(evaluateRewardsSemanticEvidence(
      "Marriott Test Card",
      relationalClaims,
      connected,
      "text/html",
    ).semanticStatus).toBe("VERIFIED");
  });

  it("recognizes governed program and merchant aliases without fuzzy matching", () => {
    const portalClaims = extractModeledRewardsClaims("Alias Portal Card", {
      currency: "CASH",
      bonusRules: [{
        categories: ["travel"],
        merchantTypes: ["hotel"],
        portalPrograms: ["amex_travel"],
        portalOnly: true,
        multiplier: 5,
      }],
    });
    expect(evaluateRewardsSemanticEvidence(
      "Alias Portal Card",
      portalClaims,
      evidenceBody(
        "Alias Portal Card",
        "Earn 5% cash back on flights and prepaid hotels booked through American Express Travel Online.",
      ),
      "text/html",
    ).semanticStatus).toBe("VERIFIED");

    const brandClaims = extractModeledRewardsClaims("Alias Brand Card", {
      currency: "CASH",
      bonusRules: [{
        merchantBrands: ["wholefoods"],
        multiplier: 5,
      }],
    });
    expect(evaluateRewardsSemanticEvidence(
      "Alias Brand Card",
      brandClaims,
      evidenceBody("Alias Brand Card", "Earn 5% cash back at Whole Foods Market."),
      "text/html",
    ).semanticStatus).toBe("VERIFIED");

    const feeClaims = extractModeledRewardsClaims("Zero Fee Card", { annualFee: 0 });
    expect(evaluateRewardsSemanticEvidence(
      "Zero Fee Card",
      feeClaims,
      evidenceBody("Zero Fee Card", "Annual fee: $0."),
      "text/html",
    ).semanticStatus).toBe("VERIFIED");
  });

  it("rejects negated fees and generic account closure as lifecycle proof", () => {
    const feeClaims = extractModeledRewardsClaims("Fee Card", { annualFee: 95 });
    expect(evaluateRewardsSemanticEvidence(
      "Fee Card",
      feeClaims,
      evidenceBody("Fee Card", "The annual fee is not $95; the current annual fee is $695."),
      "text/html",
    ).semanticStatus).toBe("EVIDENCE_DEBT");

    const lifecycleClaims = extractModeledRewardsClaims("Lifecycle Card", { cardStatus: "discontinued" });
    expect(evaluateRewardsSemanticEvidence(
      "Lifecycle Card",
      lifecycleClaims,
      evidenceBody("Lifecycle Card", "Your account may be closed for nonpayment."),
      "text/html",
    ).semanticStatus).toBe("EVIDENCE_DEBT");
  });

  it("uses the non-abstract contract denominator and resolves variant inheritance", () => {
    const catalog = fixtureCatalog();
    catalog.REWARDS_CATALOG["Abstract Family"] = {
      abstract: true,
      currency: "POINTS",
      dining: 3,
    };
    catalog.REWARDS_CATALOG["Resolved Variant"] = {
      variantOf: "Abstract Family",
      annualFee: 95,
    };
    const targets = buildRewardsEvidenceTargets(catalog);
    expect(targets.some((target) => target.cardName === "Abstract Family")).toBe(false);
    const variant = targets.find((target) => target.cardName === "Resolved Variant");
    expect(variant.inheritanceChain).toEqual(["Abstract Family", "Resolved Variant"]);
    expect(variant.claims.map((claim) => claim.id)).toEqual(expect.arrayContaining([
      "rate:dining",
      "annual-fee",
    ]));
  });

  it("binds claims to a product-identity section instead of a sibling product", () => {
    const claims = extractModeledRewardsClaims("Target Card", { currency: "POINTS", dining: 5 });
    const body = "<html><body>"
      + "<h1>Target Card</h1>"
      + "<p>Applications and account servicing details for the base product. The account is subject to terms and eligibility disclosures.</p>"
      + "<h1>Target Premier Card</h1>"
      + "<p>Earn 5x points on dining purchases. Review all rewards exclusions and account disclosures before applying.</p>"
      + "</body></html>";
    const result = evaluateRewardsSemanticEvidence("Target Card", claims, body, "text/html");
    expect(result.semanticStatus).toBe("EVIDENCE_DEBT");
    expect(result.claimResults[0]).toMatchObject({ status: "MISSING" });
  });

  it("ends a target run at any different product marker", () => {
    const claims = extractModeledRewardsClaims("Target Card", { currency: "POINTS", dining: 5 });
    const result = evaluateNormalizedRewardsCapture("Target Card", claims, {
      text: "target card account disclosures unrelated card earn 5x points on dining purchases",
      blocks: [
        { text: "target card", headings: [] },
        { text: "target card account disclosures and eligibility terms", headings: [] },
        { text: "unrelated card", headings: [] },
        { text: "earn 5x points on dining purchases", headings: [] },
      ],
    });
    expect(result.semanticStatus).toBe("EVIDENCE_DEBT");
    expect(result.claimResults[0]).toMatchObject({ status: "MISSING" });
  });

  it("does not use a target page title to inherit a different product heading", () => {
    const claims = extractModeledRewardsClaims("Target Card", { currency: "POINTS", dining: 5 });
    const body = "<html><head><title>Target Card</title></head><body>"
      + "<h1>Target Card</h1><p>Account disclosures, eligibility, exclusions, billing, and redemption terms apply.</p>"
      + "<h2>Other Card</h2><p>Earn 5x points on dining purchases. Review all official terms before applying.</p>"
      + "</body></html>";
    expect(evaluateRewardsSemanticEvidence("Target Card", claims, body, "text/html").semanticStatus)
      .toBe("EVIDENCE_DEBT");
  });

  it("ends a target run at a long different-product heading", () => {
    const claims = extractModeledRewardsClaims("Target Card", { currency: "POINTS", dining: 5 });
    const body = "<html><head><title>Target Card</title></head><body>"
      + "<h1>Target Card</h1><p>Account disclosures, eligibility, exclusions, billing, and redemption terms apply.</p>"
      + "<h2>Issuer Ultra Premium Rewards Signature Travel Dining Mastercard</h2>"
      + "<p>Earn 5x points on dining purchases. Review all official terms before applying.</p>"
      + "</body></html>";
    expect(evaluateRewardsSemanticEvidence("Target Card", claims, body, "text/html").semanticStatus)
      .toBe("EVIDENCE_DEBT");
  });

  it("keeps Chase Sapphire Preferred proof out of the Reserve sibling run", () => {
    const claims = extractModeledRewardsClaims("Chase Sapphire Preferred", {
      currency: "POINTS",
      dining: 5,
    });
    const result = evaluateNormalizedRewardsCapture("Chase Sapphire Preferred", claims, {
      text: "chase sapphire preferred account disclosures chase sapphire reserve earn 5x points on dining purchases",
      blocks: [
        { text: "chase sapphire preferred", headings: [] },
        { text: "account disclosures eligibility exclusions billing and redemption terms apply", headings: [] },
        { text: "chase sapphire reserve", headings: [] },
        { text: "earn 5x points on dining purchases", headings: [] },
      ],
    });
    expect(result.semanticStatus).toBe("EVIDENCE_DEBT");
    expect(result.claimResults[0]).toMatchObject({ status: "MISSING" });
  });

  it("keeps Ink Business Preferred proof out of the Premier sibling run", () => {
    const claims = extractModeledRewardsClaims("Ink Business Preferred", {
      currency: "POINTS",
      travel: 3,
    });
    const result = evaluateNormalizedRewardsCapture("Ink Business Preferred", claims, {
      text: "ink business preferred account disclosures ink business premier earn 3x points on travel purchases",
      blocks: [
        { text: "ink business preferred", headings: [] },
        { text: "account disclosures eligibility exclusions billing and redemption terms apply", headings: [] },
        { text: "ink business premier", headings: [] },
        { text: "earn 3x points on travel purchases", headings: [] },
      ],
    });
    expect(result.semanticStatus).toBe("EVIDENCE_DEBT");
    expect(result.claimResults[0]).toMatchObject({ status: "MISSING" });
  });

  it("uses exact catalog identities to isolate non-allowlisted Marriott siblings", () => {
    const claims = extractModeledRewardsClaims("Marriott Bonvoy Bold", {
      currency: "POINTS",
      "catch-all": 2,
    });
    const result = evaluateNormalizedRewardsCapture("Marriott Bonvoy Bold", claims, {
      text: "marriott bonvoy bold account disclosures marriott bonvoy boundless earn 2x points on all other purchases",
      blocks: [
        { text: "marriott bonvoy bold", headings: [] },
        { text: "account disclosures eligibility exclusions billing and redemption terms apply", headings: [] },
        { text: "marriott bonvoy boundless", headings: [] },
        { text: "earn 2x points on all other purchases", headings: [] },
      ],
    });
    expect(result.semanticStatus).toBe("EVIDENCE_DEBT");
    expect(result.claimResults[0]).toMatchObject({ status: "MISSING" });
  });

  it("uses exact catalog identities to isolate a base product from its suffixed sibling", () => {
    const claims = extractModeledRewardsClaims("Chase Freedom", {
      currency: "POINTS",
      dining: 5,
    });
    const result = evaluateNormalizedRewardsCapture("Chase Freedom", claims, {
      text: "chase freedom account disclosures chase freedom flex earn 5x points on dining purchases",
      blocks: [
        { text: "chase freedom", headings: [] },
        { text: "account disclosures eligibility exclusions billing and redemption terms apply", headings: [] },
        { text: "chase freedom flex", headings: [] },
        { text: "earn 5x points on dining purchases", headings: [] },
      ],
    });
    expect(result.semanticStatus).toBe("EVIDENCE_DEBT");
    expect(result.claimResults[0]).toMatchObject({ status: "MISSING" });
  });

  it("treats World Elite as a network tier so the issuer's short heading stays in the target run", () => {
    const target = "Citi / AAdvantage Platinum Select World Elite Mastercard";
    const claims = extractModeledRewardsClaims(target, { currency: "AA_AADVANTAGE", gas: 2 });
    const capture = {
      text: "citi aadvantage platinum select world elite mastercard citi aadvantage platinum select card earn 2 aadvantage miles for every $1 spent at gas stations citi aadvantage executive world elite mastercard earn 4 aadvantage miles for every $1 spent at gas stations",
      blocks: [
        { text: "citi aadvantage platinum select world elite mastercard | citi.com", headings: ["citi aadvantage platinum select world elite mastercard | citi.com"] },
        { text: "citi aadvantage platinum select card | earn 2 aadvantage miles for every $1 spent at gas stations", headings: ["citi aadvantage platinum select card"] },
        { text: "citi aadvantage executive world elite mastercard | earn 4 aadvantage miles for every $1 spent at gas stations", headings: ["citi aadvantage executive world elite mastercard"] },
      ],
    };
    const result = evaluateNormalizedRewardsCapture(target, claims, capture);
    expect(result.semanticStatus).toBe("VERIFIED");
    expect(result.claimResults[0]).toMatchObject({ status: "PROVED", matchedValueToken: "2 aadvantage miles" });

    const executive = "Citi / AAdvantage Executive World Elite Mastercard";
    const executiveClaims = extractModeledRewardsClaims(executive, { currency: "AA_AADVANTAGE", gas: 2 });
    const sibling = evaluateNormalizedRewardsCapture(executive, executiveClaims, capture);
    expect(sibling.semanticStatus).toBe("EVIDENCE_DEBT");
    expect(sibling.claimResults[0]).toMatchObject({ status: "MISSING" });
  });

  it("keeps Elite as a product variant outside the World Elite tier", () => {
    const claims = extractModeledRewardsClaims("Citi Strata Premier Card", { currency: "POINTS", dining: 3 });
    const result = evaluateNormalizedRewardsCapture("Citi Strata Premier Card", claims, {
      text: "citi strata premier card account disclosures citi strata elite card earn 3x points on dining purchases",
      blocks: [
        { text: "citi strata premier card", headings: [] },
        { text: "account disclosures eligibility exclusions billing and redemption terms apply", headings: [] },
        { text: "citi strata elite card", headings: [] },
        { text: "earn 3x points on dining purchases", headings: [] },
      ],
    });
    expect(result.semanticStatus).toBe("EVIDENCE_DEBT");
    expect(result.claimResults[0]).toMatchObject({ status: "MISSING" });
  });

  it("accepts omitted World Elite network suffix for Prime Business without crossing into Amazon Business", () => {
    const target = "Prime Business Card";
    const claims = extractModeledRewardsClaims(target, {
      currency: "CASH",
      "catch-all": 1,
      bonusRules: [{ merchantBrands: ["amazon", "aws", "wholefoods"], multiplier: 5 }],
      caps: { amazon_business: 150000 },
      capPeriods: { amazon_business: "year" },
    });
    const capture = {
      text: "prime business world elite mastercard amazon business world elite mastercard terms prime business world elite mastercard 5% at amazon-covered sites including amazon.com amazon business aws and whole foods market on the first $150,000 each calendar year thereafter 1% all other net purchases amazon business world elite mastercard 3% at amazon-covered sites",
      blocks: [
        { text: "prime business world elite mastercard or amazon business world elite mastercard rewards summary", headings: ["prime business world elite mastercard or amazon business world elite mastercard rewards summary"] },
        { text: "prime business world elite mastercard", headings: ["prime business world elite mastercard"] },
        { text: "5% at amazon-covered sites including amazon.com amazon business aws and whole foods market on the first $150,000 each calendar year thereafter 1%", headings: ["prime business world elite mastercard"] },
        { text: "amazon business world elite mastercard", headings: ["amazon business world elite mastercard"] },
        { text: "3% at amazon-covered sites", headings: ["amazon business world elite mastercard"] },
      ],
    };
    const result = evaluateNormalizedRewardsCapture(target, claims, capture);
    expect(result.identityProof.status).toBe("PROVED");
    expect(result.claimResults.some((claim) => claim.status === "PROVED")).toBe(true);
    const sibling = evaluateNormalizedRewardsCapture("Amazon Business Prime Card", extractModeledRewardsClaims("Amazon Business Prime Card", {
      currency: "CASH",
      "catch-all": 1,
      bonusRules: [{ merchantBrands: ["amazon"], multiplier: 5 }],
    }), capture);
    expect(sibling.semanticStatus).toBe("EVIDENCE_DEBT");
  });

  it("exposes a pure debt invariant for preparation batches", () => {
    const names = ["BBC", "BBP", "Graphite", "Prime", "Upgrade"];
    expect(validateRewardsEvidenceDebtInvariant(
      names.map((cardName) => ({ cardName, semanticStatus: "EVIDENCE_DEBT" })),
      names,
    )).toMatchObject({ ok: true, missing: [], violations: [] });
    expect(validateRewardsEvidenceDebtInvariant(
      [{ cardName: "BBC", semanticStatus: "VERIFIED" }],
      names,
    )).toMatchObject({
      ok: false,
      missing: ["BBP", "Graphite", "Prime", "Upgrade"],
      violations: [{ cardName: "BBC", semanticStatus: "VERIFIED" }],
    });
  });

  it("refuses an edge-bounded value-then-descriptor run without structural ownership", () => {
    const claims = extractModeledRewardsClaims("Target Cash Card", { currency: "CASH", "catch-all": 2 });
    const headings = ["target cash card", "cash back"];
    const fragment = (text) => ({ text: `target cash card | cash back | ${text}`, headings });
    const result = evaluateNormalizedRewardsCapture("Target Cash Card", claims, {
      text: "target cash card 2% cash back on eligible purchases 2 annual fee $0 other cash card 3% on every purchase",
      blocks: [
        { text: "target cash card", headings: ["target cash card"] },
        fragment("2%"),
        fragment("cash back"),
        fragment("on eligible purchases 2"),
        { text: "target cash card | fees | annual fee $0", headings: ["target cash card", "fees"] },
        { text: "other cash card | 3% on every purchase", headings: ["other cash card"] },
      ],
    });
    expect(result.semanticStatus).toBe("EVIDENCE_DEBT");
    expect(result.claimResults[0]).toMatchObject({ status: "MISSING" });
  });

  it("accepts descriptor-first and value-first wording only when each relation is atomic", () => {
    const claims = extractModeledRewardsClaims("Target Points Card", { currency: "POINTS", groceries: 3, dining: 2 });
    const result = evaluateNormalizedRewardsCapture("Target Points Card", claims, {
      text: "target points card dining earns 2x points earn 3x points at grocery stores 2",
      blocks: [
        { text: "target points card", headings: ["target points card"] },
        { text: "target points card | earn | dining earns 2x points", headings: ["target points card", "earn"] },
        { text: "target points card | earn | earn 3x points at grocery stores 2", headings: ["target points card", "earn"] },
      ],
    });
    expect(result.semanticStatus).toBe("VERIFIED");
    expect(Object.fromEntries(result.claimResults.map((claim) => [claim.claimId, claim.status]))).toEqual({
      "rate:dining": "PROVED",
      "rate:groceries": "PROVED",
    });
  });

  it("refuses a value-then-descriptor run whose far side is a tiered continuation", () => {
    // Amex layout: "2%" / "cash back" / "on eligible purchases" / "on the first
    // $50,000 …" / "1%" / "on purchases thereafter". Structure alone cannot say
    // whether "on eligible purchases" belongs to 2% or to the 1% tier.
    const claims = extractModeledRewardsClaims("Target Cash Card", { currency: "CASH", "catch-all": 2 });
    const headings = ["target cash card", "cash back"];
    const fragment = (text) => ({ text: `target cash card | cash back | ${text}`, headings });
    const result = evaluateNormalizedRewardsCapture("Target Cash Card", claims, {
      text: "target cash card 2% cash back on eligible purchases on the first $50,000 of eligible purchases per calendar year 1% on purchases thereafter other cash card 3% on every purchase",
      blocks: [
        { text: "target cash card", headings: ["target cash card"] },
        fragment("2%"),
        fragment("cash back"),
        fragment("on eligible purchases"),
        fragment("on the first $50,000 of eligible purchases per calendar year."),
        fragment("1%"),
        fragment("on purchases thereafter"),
        { text: "other cash card | 3% on every purchase", headings: ["other cash card"] },
      ],
    });
    expect(result.claimResults[0]).toMatchObject({ status: "MISSING" });
  });

  it("refuses descriptor-first tiles even when adjacency appears to pair each value", () => {
    const claims = extractModeledRewardsClaims("Target Points Card", { currency: "POINTS", groceries: 3, dining: 3 });
    const headings = ["target points card", "earn"];
    const tile = (text) => ({ text: `target points card | earn | ${text}`, headings });
    const capture = {
      text: "target points card dining 3x points grocery stores 2x points other points card 5x points on everything",
      blocks: [
        { text: "target points card", headings: ["target points card"] },
        tile("dining"),
        tile("3x points"),
        tile("grocery stores"),
        tile("2x points"),
        { text: "other points card | 5x points on everything", headings: ["other points card"] },
      ],
    };
    const result = evaluateNormalizedRewardsCapture("Target Points Card", claims, capture);
    expect(result.semanticStatus).toBe("EVIDENCE_DEBT");
    expect(Object.fromEntries(result.claimResults.map((claim) => [claim.claimId, claim.status]))).toEqual({
      "rate:dining": "MISSING",
      "rate:groceries": "MISSING",
    });
  });

  it("refuses same-heading rate and descriptor fragments without a sibling-product marker", () => {
    const claims = extractModeledRewardsClaims("Target Points Card", { currency: "POINTS", dining: 3 });
    const headings = ["target points card", "earn"];
    const result = evaluateNormalizedRewardsCapture("Target Points Card", claims, {
      text: "target points card 3x points on dining",
      blocks: [
        { text: "target points card", headings: ["target points card"] },
        { text: "target points card | earn | 3x points", headings },
        { text: "target points card | earn | on dining", headings },
      ],
    });
    expect(result.semanticStatus).toBe("EVIDENCE_DEBT");
    expect(result.claimResults[0]).toMatchObject({ status: "MISSING" });
  });

  it("keeps caps and thresholds bound to an atomic rate clause", () => {
    const claims = extractModeledRewardsClaims("Target Cash Card", {
      currency: "CASH",
      "catch-all": 2,
      caps: { "catch-all": 50000 },
      capPeriods: { "catch-all": "year" },
    });
    const result = evaluateNormalizedRewardsCapture("Target Cash Card", claims, {
      text: "target cash card earn 2% cash back on eligible purchases on the first $50,000 each year",
      blocks: [
        { text: "target cash card", headings: ["target cash card"] },
        { text: "target cash card | rewards | earn 2% cash back on eligible purchases on the first $50,000 each year", headings: ["target cash card", "rewards"] },
      ],
    });
    expect(result.semanticStatus).toBe("VERIFIED");
    expect(result.claimResults.every((claim) => claim.status === "PROVED")).toBe(true);
  });

  it("refuses a descriptor flanked by two rate fragments, whatever sits at the group edges", () => {
    const tile = (text) => ({ text: `target points card | earn | ${text}`, headings: ["target points card", "earn"] });
    const cases = [
      // Chase Sapphire Preferred shape: leading badge, trailing summary line, wrong value claimed.
      [{ dining: 2 }, ["new", "5x points", "on chase travel", "3x points", "on dining", "2x points", "on all other travel", "and 1 x points on all other purchases"]],
      [{ dining: 3 }, ["new", "5x points", "on chase travel", "3x points", "on dining", "2x points", "on all other travel", "and 1 x points on all other purchases"]],
      [{ groceries: 3 }, ["3x points", "dining", "grocery stores", "2x points"]],
      [{ groceries: 3 }, ["dining", "3x points", "grocery stores", "2x points", "terms apply"]],
      [{ groceries: 3 }, ["3x points", "grocery stores", "1.5 pts", "travel", "2x points"]],
      [{ groceries: 2 }, ["3x points", "grocery stores", "2x points"]],
    ];
    for (const [row, fragments] of cases) {
      const claims = extractModeledRewardsClaims("Target Points Card", { currency: "POINTS", ...row });
      const result = evaluateNormalizedRewardsCapture("Target Points Card", claims, {
        text: `target points card ${fragments.join(" ")} other points card 5x points on everything`,
        blocks: [
          { text: "target points card", headings: ["target points card"] },
          ...fragments.map(tile),
          { text: "other points card | 5x points on everything", headings: ["other points card"] },
        ],
      });
      expect(result.claimResults[0], JSON.stringify([row, fragments])).toMatchObject({ status: "MISSING" });
    }
  });

  it("never lets a merged run read a neighbouring item's value as this anchor's value", () => {
    const claims = extractModeledRewardsClaims("Southwest Rapid Rewards Premier", {
      currency: "POINTS",
      bonusRules: [{ categories: ["travel"], merchantBrands: ["southwest"], multiplier: 2 }],
    });
    const headings = ["southwest rapid rewards premier credit card", "earn points"];
    const fragment = (text) => ({ text: `southwest rapid rewards premier credit card | earn points | ${text}`, headings });
    const result = evaluateNormalizedRewardsCapture("Southwest Rapid Rewards Premier", claims, {
      text: "southwest rapid rewards premier credit card earn 55,000 bonus points 3 x points on southwest airlines purchases 2 x points on the first $8,000 in combined purchases at grocery stores and restaurants per year southwest rapid rewards plus credit card 2 x points on southwest airlines purchases",
      blocks: [
        { text: "southwest rapid rewards premier credit card", headings: ["southwest rapid rewards premier credit card"] },
        fragment("earn 55,000 bonus points"),
        fragment("3 x points on southwest airlines purchases"),
        fragment("2 x points on the first $8,000 in combined purchases at grocery stores and restaurants per year"),
        { text: "southwest rapid rewards plus credit card | 2 x points on southwest airlines purchases", headings: ["southwest rapid rewards plus credit card"] },
      ],
    });
    expect(result.semanticStatus).toBe("EVIDENCE_DEBT");
    expect(result.claimResults[0]).toMatchObject({ status: "MISSING", reason: "CLAIM_NOT_PROVED_IN_PRODUCT_BLOCK" });
  });

  it("binds a category to its preceding rate instead of a later rate for another category", () => {
    const claims = extractModeledRewardsClaims("Southwest Rapid Rewards Priority", {
      currency: "POINTS",
      bonusRules: [{ categories: ["travel"], merchantBrands: ["southwest"], multiplier: 2 }],
    });
    const text = "southwest rapid rewards priority credit card | at a glance | plus, earn 4 x points on southwest airlines purchases and 2 x points at gas stations and restaurants";
    const result = evaluateNormalizedRewardsCapture("Southwest Rapid Rewards Priority", claims, {
      text,
      blocks: [{ text, headings: ["southwest rapid rewards priority credit card", "at a glance"] }],
    });
    expect(result.semanticStatus).toBe("EVIDENCE_DEBT");
    expect(result.claimResults[0]).toMatchObject({ status: "MISSING", reason: "CLAIM_NOT_PROVED_IN_PRODUCT_BLOCK" });
  });

  it("never bridges target fragments across a sibling product block", () => {
    const claims = extractModeledRewardsClaims("Target Cash Card", { currency: "CASH", "catch-all": 2 });
    const headings = ["cash back"];
    const result = evaluateNormalizedRewardsCapture("Target Cash Card", claims, {
      text: "target cash card 2% other cash card on all purchases",
      blocks: [
        { text: "target cash card", headings: ["target cash card"] },
        { text: "cash back | 2%", headings },
        { text: "cash back | other cash card", headings },
        { text: "cash back | on all purchases", headings },
      ],
    });
    expect(result.semanticStatus).toBe("EVIDENCE_DEBT");
    expect(result.claimResults[0]).toMatchObject({ status: "MISSING" });
  });

  it("keeps table cells in one product-scoped evidence block", () => {
    const claims = extractModeledRewardsClaims("Table Card", { currency: "POINTS", dining: 5 });
    const body = "<html><body>"
      + "<h1>Table Card</h1>"
      + "<table><tr><th>Category</th><th>Rate</th></tr><tr><td>Dining</td><td>5x points</td></tr></table>"
      + "<p>Review official eligibility rules, exclusions, purchase definitions, account disclosures, rewards program agreements, billing terms, redemption rules, merchant coding details, and account standing requirements before applying.</p>"
      + "</body></html>";
    expect(evaluateRewardsSemanticEvidence("Table Card", claims, body, "text/html").semanticStatus)
      .toBe("VERIFIED");
  });

  it("does not accept a value elsewhere on the page as nearby claim proof", () => {
    const claim = {
      id: "rate:dining",
      anchorGroups: [["dining"]],
      valueTokens: ["3x"],
    };
    const text = normalizeEvidenceText(`3x points ${"unrelated disclosures ".repeat(40)} dining purchases`);
    expect(proveRewardsEvidenceClaim(text, claim, { nearbyChars: 80 })).toMatchObject({
      claimId: "rate:dining",
      status: "MISSING",
    });
  });

  it("fails closed on PDF, JavaScript shells, bot blocks, and generic reachable pages", () => {
    expect(extractVisibleEvidenceText("%PDF-1.7", "application/pdf", {
      pdfExtractor: () => ({
        status: "PDF_EXTRACTION_FAILED",
        text: "",
        reason: "PDF_EXTRACTION_FAILED",
      }),
    }).status).toBe("PDF_EXTRACTION_FAILED");
    expect(extractVisibleEvidenceText(Buffer.from("%PDF-fixture"), "application/pdf", {
      pdfExtractor: () => ({
        status: "OK",
        text: "PDF Proof Card earns 3x points on dining. Official terms describe eligibility, exclusions, account standing, merchant coding, reward redemption, billing, and purchase definitions in complete detail for cardmembers.",
      }),
    }).status).toBe("OK");
    expect(extractVisibleEvidenceText(
      "<html><body><div id='root'></div><script src='app.js'></script></body></html>",
      "text/html",
    ).status).toBe("JS_SHELL");
    expect(extractVisibleEvidenceText(
      evidenceBody("Blocked Card", "Access denied. Verify you are human before continuing."),
      "text/html",
    ).status).toBe("ACCESS_BLOCKED");

    const claims = extractModeledRewardsClaims("Generic Card", { "catch-all": 2 });
    const semantic = evaluateRewardsSemanticEvidence(
      "Generic Card",
      claims,
      evidenceBody("Generic Card", "This official page describes applications and account servicing only."),
      "text/html",
    );
    expect(semantic.semanticStatus).toBe("EVIDENCE_DEBT");
    expect(semantic.contentHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it("keeps reward denomination in the claim hash and rejects points proof for cash back", () => {
    const cashClaims = extractModeledRewardsClaims("Units Card", { currency: "CASH", dining: 3 });
    const pointsClaims = extractModeledRewardsClaims("Units Card", { currency: "CHASE_UR", dining: 3 });
    expect(stableHash(cashClaims)).not.toBe(stableHash(pointsClaims));
    const pointsBody = evidenceBody("Units Card", "Earn 3x points on dining and restaurant purchases.");
    expect(evaluateRewardsSemanticEvidence("Units Card", cashClaims, pointsBody, "text/html").semanticStatus)
      .toBe("EVIDENCE_DEBT");
    expect(evaluateRewardsSemanticEvidence("Units Card", pointsClaims, pointsBody, "text/html").semanticStatus)
      .toBe("VERIFIED");
  });

  it("requires direct-booking language for direct-only modeled rates", () => {
    const claims = extractModeledRewardsClaims("Direct Hotel Card", {
      currency: "POINTS",
      bonusRules: [{ categories: ["travel"], merchantTypes: ["hotel"], directOnly: true, multiplier: 3 }],
    });
    const portalOnly = evidenceBody(
      "Direct Hotel Card",
      "Earn 3x points on travel and hotel bookings through a travel portal.",
    );
    const result = evaluateRewardsSemanticEvidence("Direct Hotel Card", claims, portalOnly, "text/html");
    expect(result.semanticStatus).toBe("EVIDENCE_DEBT");
    expect(result.claimResults.every((claim) => claim.status === "MISSING")).toBe(true);
  });

  it("requires both meaningful product identity terms when a card has two", () => {
    const claims = extractModeledRewardsClaims("Alpha Horizon Card", { dining: 3 });
    const oneTerm = evaluateRewardsSemanticEvidence(
      "Alpha Horizon Card",
      claims,
      evidenceBody("Alpha Card", "Earn 3x points on dining and restaurant purchases."),
      "text/html",
    );
    expect(oneTerm.semanticStatus).toBe("EVIDENCE_DEBT");
    expect(oneTerm.semanticReason).toBe("PRODUCT_IDENTITY_MISSING");
    expect(oneTerm.identityProof).toMatchObject({ minimumTerms: 2, matchedTerms: ["alpha"] });
  });

  it("does not accept a sibling product when only one distinctive identity term remains", () => {
    const claims = extractModeledRewardsClaims("Disney Visa", { currency: "CASH", "catch-all": 1 });
    const sibling = evaluateRewardsSemanticEvidence(
      "Disney Visa",
      claims,
      evidenceBody("Disney Premier Visa", "Earn 1% cash back on all other purchases."),
      "text/html",
    );
    expect(sibling.semanticStatus).toBe("EVIDENCE_DEBT");
    expect(sibling.semanticReason).toBe("PRODUCT_IDENTITY_MISSING");
    expect(sibling.identityProof).toMatchObject({
      requiresExactPhrase: true,
      exactPhraseProof: { status: "MISSING", phrase: "disney visa" },
    });
  });

  it("changes the immutable content hash when normalized official content changes", () => {
    const claims = extractModeledRewardsClaims("Hash Card", { dining: 3 });
    const first = evaluateRewardsSemanticEvidence(
      "Hash Card",
      claims,
      evidenceBody("Hash Card", "Earn 3x points on dining."),
      "text/html",
    );
    const second = evaluateRewardsSemanticEvidence(
      "Hash Card",
      claims,
      evidenceBody("Hash Card", "Earn 4x points on dining."),
      "text/html",
    );
    expect(first.contentHash).not.toBe(second.contentHash);
  });

  it("uses an exact HTTPS host allowlist and rejects credentials, non-default ports, and subdomain tricks", () => {
    expect(assertAllowedRewardsEvidenceUrl("https://creditcards.chase.com/card").hostname)
      .toBe("creditcards.chase.com");
    expect(() => assertAllowedRewardsEvidenceUrl("http://creditcards.chase.com/card")).toThrow(/HTTPS/);
    expect(() => assertAllowedRewardsEvidenceUrl("https://user:pass@creditcards.chase.com/card")).toThrow(/credential-free/);
    expect(() => assertAllowedRewardsEvidenceUrl("https://creditcards.chase.com:444/card")).toThrow(/default HTTPS port/);
    expect(() => assertAllowedRewardsEvidenceUrl("https://evil.creditcards.chase.com/card")).toThrow(/not explicitly allowed/);
    expect(() => assertAllowedRewardsEvidenceUrl("https://creditcards.chase.com.evil.example/card")).toThrow(/not explicitly allowed/);
  });

  it("redacts final URL query strings and fragments before persistence", () => {
    expect(redactRewardsObservationUrl("https://creditcards.chase.com/card?session=public#rates"))
      .toBe("https://creditcards.chase.com/card");
  });

  it("refuses to replace a symlinked rewards evidence artifact", () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "catalog-rewards-evidence-test-"));
    const realPath = path.join(directory, "real.json");
    const linkPath = path.join(directory, "artifact.json");
    try {
      fs.writeFileSync(realPath, "{}\n");
      fs.symlinkSync(realPath, linkPath);
      expect(() => writeRewardsEvidenceArtifactAtomically(linkPath, { schemaVersion: 1 }))
        .toThrow(/symlinked rewards evidence artifact/);
      expect(fs.readFileSync(realPath, "utf8")).toBe("{}\n");
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it("rejects private, loopback, link-local, documentation, and mapped private addresses", () => {
    expect(isPublicRewardsEvidenceAddress("8.8.8.8")).toBe(true);
    expect(isPublicRewardsEvidenceAddress("10.0.0.1")).toBe(false);
    expect(isPublicRewardsEvidenceAddress("127.0.0.1")).toBe(false);
    expect(isPublicRewardsEvidenceAddress("169.254.169.254")).toBe(false);
    expect(isPublicRewardsEvidenceAddress("192.0.2.20")).toBe(false);
    expect(isPublicRewardsEvidenceAddress("198.51.100.20")).toBe(false);
    expect(isPublicRewardsEvidenceAddress("203.0.113.20")).toBe(false);
    expect(isPublicRewardsEvidenceAddress("::1")).toBe(false);
    expect(isPublicRewardsEvidenceAddress("::ffff:10.0.0.1")).toBe(false);
    expect(isPublicRewardsEvidenceAddress("2001:db8::1")).toBe(false);
    expect(isPublicRewardsEvidenceAddress("2001:4860:4860::8888")).toBe(true);
  });

  it("pins requests to reviewed public DNS results", async () => {
    const lookup = createRewardsEvidencePinnedLookup([{ address: "8.8.8.8", family: 4 }]);
    const result = await new Promise((resolve, reject) => {
      lookup("creditcards.chase.com", { all: true }, (error, addresses) => {
        if (error) reject(error);
        else resolve(addresses);
      });
    });
    expect(result).toEqual([{ address: "8.8.8.8", family: 4 }]);
    expect(() => createRewardsEvidencePinnedLookup([{ address: "127.0.0.1", family: 4 }]))
      .toThrow(/no reviewed public address/);
  });

  it("revalidates unchanged debt captures with conditional headers and no body download", async () => {
    const target = {
      cardName: "Conditional Card",
      cohort: "EXACT_NAME_CANDIDATE_DEBT",
      sourceOrigin: "PUBLIC_WELCOME_BONUSES_EXACT_RAW_NAME",
      sourceUrl: "https://public.example/card",
      allowedHosts: ["public.example"],
      claims: extractModeledRewardsClaims("Conditional Card", { currency: "POINTS", dining: 3 }),
      rowFactHash: "row-hash",
      sourcePolicyHash: "source-policy-hash",
    };
    target.claimSetHash = stableHash(target.claims);
    const previous = {
      ...observationFor(
        target,
        evidenceBody("Conditional Card", "Earn 2x points on dining purchases."),
      ),
      etag: "\"capture-v1\"",
      lastModified: "Sun, 26 Jul 2026 12:00:00 GMT",
    };
    expect(previous.semanticStatus).toBe("EVIDENCE_DEBT");
    let requestHeaders = null;
    const result = await fetchRewardsEvidenceObservation(target, 5_000, {
      previousObservation: previous,
      allowedHosts: new Set(["public.example"]),
      resolver: async () => [{ address: "8.8.8.8", family: 4 }],
      requestImpl: async (_resolution, options) => {
        requestHeaders = options.requestHeaders;
        return { status: 304, headers: {}, body: Buffer.alloc(0) };
      },
      now: () => new Date("2026-07-27T12:00:00.000Z"),
    });
    expect(requestHeaders).toEqual({
      "if-none-match": "\"capture-v1\"",
      "if-modified-since": "Sun, 26 Jul 2026 12:00:00 GMT",
    });
    expect(result).toMatchObject({
      fetchStatus: "OK",
      httpStatus: 304,
      semanticStatus: "EVIDENCE_DEBT",
      conditionalRevalidation: "NOT_MODIFIED",
      observedAt: "2026-07-27T12:00:00.000Z",
    });
    expect(result.evidenceCapture.captureHash).toBe(previous.evidenceCapture.captureHash);
  });

  it("reviews and pins every redirect hop, blocking private and unapproved destinations", async () => {
    const target = {
      cardName: "Redirect Card",
      cohort: "EXACT_NAME_CANDIDATE_DEBT",
      sourceOrigin: "PUBLIC_WELCOME_BONUSES_EXACT_RAW_NAME",
      sourceUrl: "https://public.example/card",
      claims: extractModeledRewardsClaims("Redirect Card", { dining: 3 }),
    };
    target.claimSetHash = stableHash(target.claims);
    const allowedHosts = new Set(["public.example", "private.example"]);
    const privateResult = await fetchRewardsEvidenceObservation(target, 5_000, {
      allowedHosts,
      resolver: async (hostname) => [{
        address: hostname === "private.example" ? "10.0.0.1" : "8.8.8.8",
        family: 4,
      }],
      requestImpl: async () => ({
        status: 302,
        headers: { location: "https://private.example/card" },
        body: Buffer.alloc(0),
      }),
      now: () => new Date("2026-07-26T12:00:00.000Z"),
    });
    expect(privateResult).toMatchObject({
      fetchStatus: "SECURITY_BLOCKED",
      semanticStatus: "EVIDENCE_DEBT",
      contentHash: null,
    });

    const unapprovedResult = await fetchRewardsEvidenceObservation(target, 5_000, {
      allowedHosts: new Set(["public.example"]),
      resolver: async () => [{ address: "8.8.8.8", family: 4 }],
      requestImpl: async () => ({
        status: 302,
        headers: { location: "https://evil.example/card" },
        body: Buffer.alloc(0),
      }),
      now: () => new Date("2026-07-26T12:00:00.000Z"),
    });
    expect(unapprovedResult.fetchStatus).toBe("SECURITY_BLOCKED");
  });

  it("does not equate an HTTP 200 with semantic verification", async () => {
    const target = {
      cardName: "Reachable Card",
      cohort: "PROMOTED_VERIFIED",
      sourceOrigin: "CATALOG_ROW",
      sourceUrl: "https://public.example/card",
      claims: extractModeledRewardsClaims("Reachable Card", { dining: 3 }),
    };
    target.claimSetHash = stableHash(target.claims);
    const observation = await fetchRewardsEvidenceObservation(target, 5_000, {
      allowedHosts: new Set(["public.example"]),
      resolver: async () => [{ address: "8.8.8.8", family: 4 }],
      requestImpl: async (resolution) => ({
        status: 200,
        headers: { "content-type": "text/html" },
        body: Buffer.from(evidenceBody("Reachable Card", "Applications are open to eligible consumers.")),
        finalUrl: resolution.url.toString(),
      }),
      now: () => new Date("2026-07-26T12:00:00.000Z"),
    });
    expect(observation).toMatchObject({
      fetchStatus: "OK",
      httpStatus: 200,
      semanticStatus: "EVIDENCE_DEBT",
    });
    expect(observation.claimResults[0].status).toBe("MISSING");
  });

  it("propagates accounting refusal instead of storing it as evidence debt", async () => {
    const target = {
      cardName: "Refused Card",
      cohort: "PROMOTED_VERIFIED",
      sourceOrigin: "CATALOG_ROW",
      sourceUrl: "https://public.example/card",
      claims: extractModeledRewardsClaims("Refused Card", { dining: 3 }),
    };
    target.claimSetHash = stableHash(target.claims);
    const refused = Object.assign(new Error("grant exhausted"), { code: "ACQUISITION_CEILING_REACHED" });
    await expect(fetchRewardsEvidenceObservation(target, 5_000, {
      allowedHosts: new Set(["public.example"]),
      resolver: async () => [{ address: "8.8.8.8", family: 4 }],
      requestImpl: async () => { throw refused; },
    })).rejects.toBe(refused);
  });

  it("propagates native ledger I/O failure before rewards transport dispatch", async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "rewards-accounting-"));
    const originalRequest = https.request;
    const originalFsync = fs.fsyncSync;
    let dispatches = 0;
    https.request = () => {
      dispatches += 1;
      return {};
    };
    const grant = installAcquisitionAccounting({
      ledgerPath: path.join(directory, "ledger.jsonl"),
      campaign: "rewards-native-failure",
    });
    fs.fsyncSync = () => {
      throw Object.assign(new Error("injected accounting sync failure"), { code: "EIO" });
    };
    const target = {
      cardName: "Refused Card",
      cohort: "PROMOTED_VERIFIED",
      sourceOrigin: "CATALOG_ROW",
      sourceUrl: "https://public.example/card",
      allowedHosts: ["public.example"],
      claims: extractModeledRewardsClaims("Refused Card", { dining: 3 }),
    };
    target.claimSetHash = stableHash(target.claims);
    try {
      await expect(fetchRewardsEvidenceObservation(target, 5_000, {
        resolver: async () => [{ address: "8.8.8.8", family: 4 }],
      })).rejects.toMatchObject({ code: "ACQUISITION_ACCOUNTING_IO_FAILED", nativeCode: "EIO" });
      expect(dispatches).toBe(0);
    } finally {
      fs.fsyncSync = originalFsync;
      grant.restore();
      https.request = originalRequest;
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it("selects unobserved promoted rows first, then unobserved candidates, before oldest rotations", () => {
    const targets = buildRewardsEvidenceTargets(fixtureCatalog()).filter((target) => target.sourceUrl);
    const promoted = targets.find((target) => target.cohort === "PROMOTED_VERIFIED");
    const candidate = targets.find((target) => target.cohort === "EXACT_NAME_CANDIDATE_DEBT");
    const previous = new Map([
      [promoted.cardName, {
        cardName: promoted.cardName,
        sourceUrl: promoted.sourceUrl,
        claimSetHash: promoted.claimSetHash,
        observedAt: "2026-07-01T00:00:00.000Z",
      }],
    ]);
    expect(selectRewardsEvidenceAuditCandidates(targets, previous, {
      only: null,
      limit: 2,
    }).map((target) => target.cardName)).toEqual([
      promoted.cardName,
      candidate.cardName,
    ]);

    previous.clear();
    expect(selectRewardsEvidenceAuditCandidates(targets, previous, {
      only: null,
      limit: 2,
    }).map((target) => target.cardName)).toEqual([
      promoted.cardName,
      candidate.cardName,
    ]);
    expect(selectRewardsEvidenceAuditCandidates(targets, previous, {
      only: null,
      cohort: "candidate",
      limit: 2,
    }).map((target) => target.cardName)).toEqual([candidate.cardName]);
  });

  it("replays compatible immutable captures without advancing observation time", () => {
    const catalog = fixtureCatalog();
    const target = buildRewardsEvidenceTargets(catalog)
      .find((candidate) => candidate.cardName === "Promoted Rewards Card");
    const current = observationFor(
      target,
      evidenceBody("Promoted Rewards Card", "Earn 3x points on dining and restaurant purchases."),
    );
    const { captureVersion: _captureVersion, ...legacyCapture } = current.evidenceCapture;
    const legacy = {
      ...current,
      claimSetHash: "legacy-parser-derived-claim-hash",
      algorithmVersion: "rewards-semantic-evidence-v3",
      evidenceCapture: {
        ...legacyCapture,
        algorithmVersion: "rewards-semantic-evidence-v3",
      },
    };
    const replayed = replayRewardsEvidenceObservation(target, legacy);
    expect(replayed).toMatchObject({
      algorithmVersion: REWARDS_EVIDENCE_ALGORITHM_VERSION,
      observedAt: current.observedAt,
      semanticStatus: "VERIFIED",
      replayedFromAlgorithmVersion: "rewards-semantic-evidence-v3",
    });
    expect(replayed.evidenceCapture.captureVersion).toBe("rewards-normalized-capture-v3");

    const tampered = replayRewardsEvidenceObservation(target, {
      ...legacy,
      evidenceCapture: { ...legacy.evidenceCapture, captureHash: "0".repeat(64) },
    });
    expect(tampered).toMatchObject({
      semanticStatus: "EVIDENCE_DEBT",
      semanticReason: "CAPTURE_REPLAY_FAILED",
      evidenceCapture: null,
    });
    // Refused replays name the record they re-read exactly as successful ones do.
    const tamperedParent = { ...legacy, evidenceCapture: { ...legacy.evidenceCapture, captureHash: "0".repeat(64) } };
    expect(tampered).toMatchObject({ replayedFromAlgorithmVersion: "rewards-semantic-evidence-v3",
      replayedFromObservationHash: stableHash(tamperedParent) });
    const noCapture = { ...legacy, fetchStatus: "BROKEN", evidenceCapture: null };
    expect(replayRewardsEvidenceObservation(target, noCapture)).toMatchObject({ semanticStatus: "EVIDENCE_DEBT",
      replayedFromAlgorithmVersion: "rewards-semantic-evidence-v3", replayedFromObservationHash: stableHash(noCapture) });
    const drifted = { ...legacy, rowFactHash: "0".repeat(64) };
    expect(replayRewardsEvidenceObservation(target, drifted)).toMatchObject({ semanticReason: "TARGET_CONTRACT_DRIFT",
      replayedFromAlgorithmVersion: "rewards-semantic-evidence-v3", replayedFromObservationHash: stableHash(drifted) });
    expect(replayed.replayedFromObservationHash).toBe(stableHash(legacy));
  });

  it("replays the retained product-scoped rewards captures without changing their bytes or time", () => {
    const { parentBytes, catalogBytes } = historicalV5PromotionFixture();
    const catalog = JSON.parse(catalogBytes);
    const retained = JSON.parse(parentBytes);
    const targets = buildRewardsEvidenceTargets(catalog);
    const expectedCaptures = new Map([
      ["American Express Blue Cash Preferred Card", { captureHash: "8ba7e49cfa523e1a8a9e5e92fcc8458a09db603acf570bc2270521d69290d352", semanticStatus: "EVIDENCE_DEBT" }],
      ["Amtrak Guest Rewards Mastercard", { captureHash: "78e2de04848573af2298a41ebf9097d022a24e8270f64193ab31970037cc4144", semanticStatus: "VERIFIED" }],
      ["Amtrak Guest Rewards Preferred Mastercard", { captureHash: "78e2de04848573af2298a41ebf9097d022a24e8270f64193ab31970037cc4144", semanticStatus: "VERIFIED" }],
    ]);

    for (const [cardName, { captureHash, semanticStatus }] of expectedCaptures) {
      const target = targets.find((candidate) => candidate.cardName === cardName);
      const observation = retained.observations.find((candidate) => candidate.cardName === cardName);
      expect(target).toBeTruthy();
      expect(observation).toMatchObject({ evidenceCapture: { captureHash } });

      const replayed = replayRewardsEvidenceObservation(target, observation);
      expect(replayed).toMatchObject({
        cardName,
        observedAt: observation.observedAt,
        semanticStatus,
        evidenceCapture: { captureHash },
      });
      expect(replayed.claimResults.every((claim) => claim.status === "PROVED")).toBe(semanticStatus === "VERIFIED");
      const excerpts = replayed.claimResults.map((claim) => claim.excerpt).join(" ");
      if (cardName === "Amtrak Guest Rewards Mastercard") {
        expect(excerpts).not.toContain("$99 annual fee");
        expect(excerpts).not.toContain("3 points per $1 spent");
      }
      if (cardName === "Amtrak Guest Rewards Preferred Mastercard") {
        expect(excerpts).not.toContain("no annual fee");
      }
    }
  });

  it("gates completeness, freshness, health, and proof only for promoted rows", () => {
    const catalog = fixtureCatalog();
    const targets = buildRewardsEvidenceTargets(catalog);
    const promoted = targets.find((target) => target.cohort === "PROMOTED_VERIFIED");
    const observation = observationFor(
      promoted,
      evidenceBody("Promoted Rewards Card", "Earn 3x points on dining and restaurant purchases."),
    );
    const artifact = artifactFor(catalog, [observation]);
    const result = validateRewardsEvidenceArtifact(artifact, catalog, {
      now: new Date("2026-07-26T18:00:00.000Z"),
      freshnessSlaDays: 1,
      enforcePromotedGate: true,
    });
    expect(result.errors).toEqual([]);
    expect(result).toMatchObject({
      totalRowCount: 3,
      promotedRowCount: 1,
      verifiedPromotedCount: 1,
      promotedDebtCount: 0,
      exactCandidateDebtCount: 1,
      semanticallyVerifiedCandidateDebtCount: 0,
      unmatchedDebtCount: 1,
    });

    const missingPromoted = artifactFor(catalog, []);
    const failed = validateRewardsEvidenceArtifact(missingPromoted, catalog, {
      now: new Date("2026-07-26T18:00:00.000Z"),
      freshnessSlaDays: 1,
      enforcePromotedGate: true,
    });
    expect(failed.errors).toEqual(expect.arrayContaining([
      expect.stringContaining("Promoted Rewards Card: missing observation"),
    ]));
  });

  it("gates release on the receipt-qualified subset while routing reviewed-but-unserved debt", () => {
    const catalog = fixtureCatalog();
    catalog.REWARDS_CATALOG["Reviewed Debt Card"] = {
      currency: "CHASE_UR",
      dining: 2,
      source: "https://creditcards.chase.com/reviewed-debt",
      lastReviewed: "2026-07-26",
    };
    const targets = buildRewardsEvidenceTargets(catalog);
    const served = targets.find((target) => target.cardName === "Promoted Rewards Card");
    const observation = observationFor(
      served,
      evidenceBody("Promoted Rewards Card", "Earn 3x points on dining and restaurant purchases."),
    );
    const artifact = artifactFor(catalog, [observation]);

    const releaseResult = validateRewardsEvidenceArtifact(artifact, catalog, {
      now: new Date("2026-07-26T18:00:00.000Z"),
      freshnessSlaDays: 1,
      enforcePromotedGate: true,
      requiredPromotedCardNames: ["Promoted Rewards Card"],
    });
    expect(releaseResult.errors).toEqual([]);
    expect(releaseResult).toMatchObject({
      promotedRowCount: 2,
      verifiedPromotedCount: 1,
      promotedDebtCount: 1,
      releaseEligibleRowCount: 1,
      releaseEligibleDebtCount: 0,
      nonReleaseEligiblePromotedDebtCount: 1,
    });
    expect(releaseResult.promotedDebt[0]).toMatchObject({
      cardName: "Reviewed Debt Card",
      proposal: {
        category: "WATCHER_MISS",
        owner: "catalog-daily-investigator",
        workflowPhase: "RESEARCH",
        autoPromotion: false,
      },
    });

    const strictResult = validateRewardsEvidenceArtifact(artifact, catalog, {
      now: new Date("2026-07-26T18:00:00.000Z"),
      freshnessSlaDays: 1,
      enforcePromotedGate: true,
    });
    expect(strictResult.errors).toEqual(expect.arrayContaining([
      expect.stringContaining("promoted rewards evidence debt for Reviewed Debt Card"),
    ]));

    const unknownReceiptRow = validateRewardsEvidenceArtifact(artifact, catalog, {
      now: new Date("2026-07-26T18:00:00.000Z"),
      freshnessSlaDays: 1,
      enforcePromotedGate: true,
      requiredPromotedCardNames: ["Unknown Receipt Card"],
    });
    expect(unknownReceiptRow.errors).toContain(
      "release-eligible rewards row is not catalog-reviewed: Unknown Receipt Card",
    );
  });

  it("keeps a semantically proved candidate as explicit debt until a separate promotion", () => {
    const catalog = fixtureCatalog();
    const targets = buildRewardsEvidenceTargets(catalog);
    const promoted = targets.find((target) => target.cohort === "PROMOTED_VERIFIED");
    const candidate = targets.find((target) => target.cohort === "EXACT_NAME_CANDIDATE_DEBT");
    const observations = [
      observationFor(
        promoted,
        evidenceBody("Promoted Rewards Card", "Earn 3x points on dining and restaurant purchases."),
      ),
      observationFor(
        candidate,
        evidenceBody("Candidate Card", "Earn 1.5% cash back on all other purchases."),
      ),
    ];
    const result = validateRewardsEvidenceArtifact(artifactFor(catalog, observations), catalog, {
      now: new Date("2026-07-26T18:00:00.000Z"),
      freshnessSlaDays: 1,
      enforcePromotedGate: true,
    });
    expect(result.errors).toEqual([]);
    expect(result.semanticallyVerifiedCandidateDebtCount).toBe(1);
    expect(result.catalogDebt.find((entry) => entry.cardName === "Candidate Card")).toMatchObject({
      cohort: "EXACT_NAME_CANDIDATE_DEBT",
      candidateStatus: "VERIFIED",
    });
  });

  it("fails the promoted gate for stale, unhealthy, incomplete, or tampered proof", () => {
    const catalog = fixtureCatalog();
    const promoted = buildRewardsEvidenceTargets(catalog)
      .find((target) => target.cohort === "PROMOTED_VERIFIED");
    const stale = observationFor(
      promoted,
      evidenceBody("Promoted Rewards Card", "Earn 3x points on dining and restaurant purchases."),
      "2026-07-20T12:00:00.000Z",
    );
    const staleResult = validateRewardsEvidenceArtifact(artifactFor(catalog, [stale]), catalog, {
      now: new Date("2026-07-26T18:00:00.000Z"),
      freshnessSlaDays: 1,
      enforcePromotedGate: true,
    });
    expect(staleResult.errors).toEqual(expect.arrayContaining([
      expect.stringContaining("exceeds 1-day SLA"),
    ]));

    const unhealthy = {
      ...stale,
      observedAt: "2026-07-26T12:00:00.000Z",
      fetchStatus: "ACCESS_BLOCKED",
      semanticStatus: "EVIDENCE_DEBT",
    };
    const unhealthyResult = validateRewardsEvidenceArtifact(artifactFor(catalog, [unhealthy]), catalog, {
      now: new Date("2026-07-26T18:00:00.000Z"),
      freshnessSlaDays: 1,
      enforcePromotedGate: true,
    });
    expect(unhealthyResult.errors).toEqual(expect.arrayContaining([
      expect.stringContaining("fetch=ACCESS_BLOCKED semantic=EVIDENCE_DEBT"),
    ]));

    const tampered = observationFor(
      promoted,
      evidenceBody("Promoted Rewards Card", "Earn 3x points on dining and restaurant purchases."),
    );
    tampered.claimResults[0].excerpt += " altered";
    const tamperedArtifact = artifactFor(catalog, [tampered]);
    const tamperedResult = validateRewardsEvidenceArtifact(tamperedArtifact, catalog, {
      now: new Date("2026-07-26T18:00:00.000Z"),
      freshnessSlaDays: 1,
      enforcePromotedGate: true,
    });
    expect(tamperedResult.errors).toEqual(expect.arrayContaining([
      expect.stringContaining("differs from immutable capture replay"),
    ]));
  });

  it("re-proves stored excerpts instead of trusting self-consistent VERIFIED labels", () => {
    const catalog = fixtureCatalog();
    const promoted = buildRewardsEvidenceTargets(catalog)
      .find((target) => target.cohort === "PROMOTED_VERIFIED");
    const fabricated = observationFor(
      promoted,
      evidenceBody("Promoted Rewards Card", "Earn 3x points on dining and restaurant purchases."),
    );
    fabricated.claimResults[0] = {
      ...fabricated.claimResults[0],
      status: "PROVED",
      excerpt: "official rewards disclosures without a modeled rate or category",
    };
    fabricated.claimResults[0].excerptHash = sha256(fabricated.claimResults[0].excerpt);
    const result = validateRewardsEvidenceArtifact(artifactFor(catalog, [fabricated]), catalog, {
      now: new Date("2026-07-26T18:00:00.000Z"),
      freshnessSlaDays: 1,
      enforcePromotedGate: true,
    });
    expect(result.errors).toEqual(expect.arrayContaining([
      expect.stringContaining("differs from immutable capture replay"),
    ]));
  });

  it("rejects self-consistent omission of explicit catalog debt and observation hash drift", () => {
    const catalog = fixtureCatalog();
    const promoted = buildRewardsEvidenceTargets(catalog)
      .find((target) => target.cohort === "PROMOTED_VERIFIED");
    const observation = observationFor(
      promoted,
      evidenceBody("Promoted Rewards Card", "Earn 3x points on dining and restaurant purchases."),
    );
    const omittedDebt = artifactFor(catalog, [observation]);
    omittedDebt.catalogDebt = [];
    omittedDebt.catalogDebtHash = stableHash([]);
    const omittedResult = validateRewardsEvidenceArtifact(omittedDebt, catalog, {
      now: new Date("2026-07-26T18:00:00.000Z"),
      freshnessSlaDays: 1,
      enforcePromotedGate: true,
    });
    expect(omittedResult.errors).toEqual(expect.arrayContaining([
      "catalogDebt does not enumerate the current candidate and unmatched debt exactly",
    ]));

    const hashDrift = artifactFor(catalog, [observation]);
    hashDrift.observationsHash = sha256("wrong");
    const hashResult = validateRewardsEvidenceArtifact(hashDrift, catalog, {
      now: new Date("2026-07-26T18:00:00.000Z"),
      freshnessSlaDays: 1,
      enforcePromotedGate: true,
    });
    expect(hashResult.errors).toEqual(expect.arrayContaining([
      "observationsHash does not match observations",
    ]));
  });

  it("derives finalHost from every retained redacted finalUrl, including debt dispositions", () => {
    const sanitized = sanitizeRewardsObservationForStorage({
      cardName: "Blocked Card",
      fetchStatus: "ACCESS_BLOCKED",
      semanticStatus: "EVIDENCE_DEBT",
      finalUrl: "https://creditcards.chase.com/card?session=private#details",
      finalHost: undefined,
    });
    expect(sanitized).toMatchObject({
      fetchStatus: "ACCESS_BLOCKED",
      semanticStatus: "EVIDENCE_DEBT",
      finalUrl: "https://creditcards.chase.com/card",
      finalHost: "creditcards.chase.com",
    });
  });

  it("keeps the explicit host policy synchronized with every current promoted and exact-candidate source", async () => {
    const fs = await import("node:fs");
    const catalog = JSON.parse(fs.readFileSync(
      new URL("../public/data/catalog.json", import.meta.url),
      "utf8",
    ));
    const targets = buildRewardsEvidenceTargets(catalog);
    expect(targets.some((target) => target.cohort === "PROMOTED_VERIFIED")).toBe(true);
    expect(targets.some((target) => target.cohort === "EXACT_NAME_CANDIDATE_DEBT")).toBe(true);
    expect(targets.some((target) => target.cohort === "UNMATCHED_EVIDENCE_DEBT")).toBe(true);
    const allowlist = new Set(REWARDS_EVIDENCE_ALLOWED_HOSTS);
    for (const target of targets.filter((candidate) => candidate.sourceUrl)) {
      expect(
        allowlist.has(new URL(target.sourceUrl).hostname),
        `${target.cardName} source host must be explicitly reviewed`,
      ).toBe(true);
      if (target.cohort === "EXACT_NAME_CANDIDATE_DEBT") {
        const rawNames = catalog.PUBLIC_WELCOME_BONUSES.flatMap((bonus) => [
          bonus.cardName,
          ...(bonus.cardMatchers || []).flatMap((matcher) => matcher.names || []),
        ]);
        expect(rawNames.includes(target.cardName)).toBe(true);
      }
    }
    expect(canonicalJson([...allowlist].sort())).toContain("creditcards.chase.com");
  });
});

describe("catalog rewards evidence audit reconciliation construction; synthetic preparation only", () => {
  it("runs the exported audit prepare path with injected evidence, retains drift, and never writes", async () => {
    const parent = {
      cardName: "Fixture Card", algorithmVersion: REWARDS_EVIDENCE_ALGORITHM_VERSION,
      claimSetHash: "claims-old", rowFactHash: "facts-old", sourcePolicyHash: "policy-old",
      sourceUrl: "https://issuer.example/old", observedAt: "2026-09-15T12:00:00.000Z",
      fetchStatus: "OK", semanticStatus: "EVIDENCE_DEBT", capture: { identity: "retained" },
    };
    const target = {
      cardName: "Fixture Card", claimSetHash: parent.claimSetHash, rowFactHash: parent.rowFactHash,
      sourcePolicyHash: parent.sourcePolicyHash, sourceUrl: parent.sourceUrl,
      cohort: "PROMOTED_VERIFIED",
    };
    const replacement = {
      ...parent, observedAt: "2026-09-16T17:00:00.000Z", capture: { identity: "fresh" },
    };
    const existing = {
      observations: [parent], observationsHash: stableHash([parent]),
    };
    const parentArtifactBytes = JSON.stringify(existing);
    const parentArtifactHash = crypto.createHash("sha256").update(parentArtifactBytes).digest("hex");
    let writeAttempted = false;
    const result = await runRewardsEvidenceAudit({
      mode: "prepare", generatedAt: "2026-09-16T17:00:00.000Z", concurrency: 1, timeoutMs: 1_000,
      reconciliation: {
        parentArtifactHash,
        parentArtifactBytes,
        policy: null,
        newObservations: [replacement],
      },
      preparationInputs: {
        catalog: { version: "fixture", REWARDS_CATALOG: {}, REWARDS_EVIDENCE: { rows: {} } },
        freshnessSlaDays: 1, targets: [target], existing,
        operations: {
          algorithmVersion: REWARDS_EVIDENCE_ALGORITHM_VERSION,
          allowedHosts: [], hostAttestationOwners: [], defaultLimit: 1,
          maxRedirects: 0, maxResponseBytes: 1, maxResponseHeaderBytes: 1,
          stableHash, surfaceContractHash: () => "surface-contract-fixture",
          validateArtifact: (artifact, _catalog, options) => {
            const history = validateReconciledRewardsEvidenceHistory({
              artifact, parentArtifact: options.historyParentArtifact,
              parentArtifactHash: options.historyParentArtifactHash, targets: options.historyTargets,
              // S3h: prepare resolves the referenced parent from memory.
              historyBytesBySha256: options.historyBytesBySha256, historyStorePaths: options.historyStorePaths,
            });
            return {
              errors: history.errors, structuralErrors: history.errors,
              totalRowCount: 1, promotedRowCount: 1, verifiedPromotedCount: 0, promotedDebtCount: 1,
              exactCandidateDebtCount: 0, semanticallyVerifiedCandidateDebtCount: 0,
              unmatchedDebtCount: 0, observedRowCount: artifact.observations.length,
            };
          },
          observationFactSourceMatchesTarget: () => false,
          observationMatchesTarget: () => false,
          replayObservation: () => { throw new Error("replay must not run"); },
          selectCandidates: () => { throw new Error("fetch selection must not run"); },
          fetchObservation: async () => { throw new Error("fetch must not run"); },
          mapWithConcurrency: async () => { throw new Error("fetch must not run"); },
          sanitizeObservation: () => { throw new Error("sanitize must not run"); },
          buildCatalogDebt: () => [],
          writeArtifact: () => { writeAttempted = true; },
          log: () => {}, logError: () => {}, setExitCode: () => {},
        },
      },
    });
    expect(writeAttempted).toBe(false);
    expect(result.structuralErrors).toEqual([]);
    expect(result.artifact.observations).toEqual([]);
    expect(result.artifact.retainedHistory).toHaveLength(1);
    expect(result.artifact.retainedHistory[0]).toMatchObject({
      disposition: "SEMANTIC_SUCCESSOR_REQUIRED", parentArtifactHash, observation: parent,
    });
    expect(result.artifact.policyDebt).toEqual([expect.objectContaining({
      disposition: "SEMANTIC_SUCCESSOR_REQUIRED", observation: replacement,
    })]);
    expect(result.artifact.reconciliationPolicy).toMatchObject({
      schemaVersion: 5,
      parserSourceIdentity: {
        algorithmVersion: REWARDS_EVIDENCE_ALGORITHM_VERSION,
        sourceFiles: expect.arrayContaining([
          expect.objectContaining({ dependencyPath: "scripts/catalog-rewards-evidence-audit.mjs" }),
        ]),
      },
    });
  });
});
