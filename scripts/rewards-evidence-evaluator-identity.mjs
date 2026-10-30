#!/usr/bin/env node
// Rewards-evidence evaluator identities. An identity names one evaluator semantics:
// how claims are built from catalog rows and how a normalized capture proves them.
// Each identity is frozen in an append-only registry with a conformance digest over a
// git-pinned corpus (the retained 09-12 observations and the catalog they were produced
// against) plus named probes. A semantic change to the in-tree evaluator changes the
// digest, and the frozen entry cannot be edited, so the change needs a new identity.
// Nothing here fetches, signs, writes canonical evidence or grants authority.
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildRewardsEvidenceTargets,
  canonicalJson,
  evaluateNormalizedRewardsCapture,
  evaluateRewardsSemanticEvidence,
  extractModeledRewardsClaims,
  stableHash,
} from "./catalog-rewards-evidence-audit.mjs";
import {
  decodeNormalizedEvidenceCapture,
  REWARDS_EVIDENCE_ALGORITHM_VERSION,
  REWARDS_EVIDENCE_V5_ALGORITHM_VERSION,
  REWARDS_EVIDENCE_V6_ALGORITHM_VERSION,
} from "./catalog-rewards-evidence-security.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const REWARDS_EVALUATOR_IDENTITY_REGISTRY = "catalog/evidence/rewards-evaluator-identities.json";
const SANDBOX_EXEC = "/usr/bin/sandbox-exec";
const NO_NETWORK_SANDBOX_PROFILE = "(version 1) (allow default) (deny network*)";

// The corpus is read from git objects, never from the working tree, so later catalog or
// evidence edits cannot move it.
export const CONFORMANCE_CORPUS = Object.freeze({
  commit: "5ebb068906256df478bd9779345ca8ccbf45a808",
  artifact: Object.freeze({ path: "catalog/evidence/rewards-evidence-observations.json",
    sha256: "0d2f74651fe7fde260a9b40e7300284bc3ba2402f19e048a5f2e0d5394a2b909" }),
  catalog: Object.freeze({ path: "public/data/catalog.json",
    sha256: "909f86ea519392f423adff9f5826c0ef00a6753aff1f8c863939e70ba7d026e5" }),
});

// Roots of the in-tree evaluator. The closure is derived from their static imports.
export const V6_EVALUATOR_ROOTS = Object.freeze([
  "scripts/catalog-rewards-evidence-audit.mjs",
  "scripts/catalog-rewards-evidence-security.mjs",
]);
// Files that joined the evaluator's import closure after the v6 freeze, each with the
// reviewed reason it cannot change evaluation. Empty at the freeze.
export const V6_CLOSURE_ADDITIONS = Object.freeze({
  "scripts/acquisition-accounted-consumers.mjs":
    "S3e (D-C7-1): accounted-consumer namespaces and the admitted-transport guard, moved from the registration capture; "
    + "the guard wraps transport entry points during an accounted fetch and is restored before any evaluation, so it "
    + "cannot change a reading",
  "scripts/rewards-evidence-target-context.mjs":
    "S3g (H1): resolves the exact catalog bytes a reconciled generation was written against (content-addressed) and "
    + "derives its targets with the audit's own builder; it selects which targets history is judged against, never how "
    + "a capture is read",
  "scripts/rewards-evidence-accounted-acquisition.mjs":
    "S3e (D-C7-1): accounted-acquisition provenance (ledger attribution, promotion authority, block checks); it decides "
    + "whether a fetched observation may become current, never how a capture is read",
  "shared/a6PilotScopes.js":
    "R2 (two-record pilot): the approved pilot scopes (names, exact record identities, decisions, campaign namespaces), "
    + "imported by the admission and allocation modules already in the closure; it decides which records a bounded pilot "
    + "may admit and meter, never how a capture is read",
  "scripts/acquisition-freshness-reservation.mjs":
    "Freshness accounting (d262ca9d): exact reserved-capacity allocation and request-ledger attribution; "
    + "it constrains admitted acquisition and preserves the pilot reservation, never how a capture is read",
  "shared/a6FreshnessCapacity.js":
    "Freshness accounting (d262ca9d): pure campaign-count and reserved-capacity arithmetic used by admission; "
    + "it changes neither claim extraction nor capture evaluation",
  "shared/catalogValueHash.js":
    "C231 fixed finite-window policy: pure synchronous canonical value hashing, reached only through reserved-capacity "
    + "admission to reconstruct exact programme predecessor hashes; it changes neither claim extraction nor capture evaluation",
  "shared/catalogEnvelopeSignature.js":
    "C231 fixed finite-window policy: supplies canonicalCatalogJson to the value hash used by capacity admission; "
    + "no envelope signing or verification is invoked by that import path, and retained-capture evaluation is unchanged",
  "scripts/catalog-refresh-grant-policy.mjs":
    "Recorded grant policy (0bc10806): reviewed expiry, durable lapse, ceiling and request-scope admission; "
    + "it refuses expired acquisition and never changes how a retained capture is read",
  "scripts/rewards-evidence-history-store.mjs":
    "S3h (H-a): the content-addressed history store (exact-byte put, hash-and-length resolution, the iterative lineage "
    + "walk, the committed-history check); it decides where an earlier generation's bytes come from and whether they "
    + "are the named ones, never how a capture is read",
});

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function fail(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}

function gitBytes(root, spec) {
  return execFileSync("git", ["show", spec], { cwd: root, encoding: "buffer", maxBuffer: 256 << 20, stdio: ["ignore", "pipe", "ignore"] });
}

export function loadConformanceCorpus({ root = ROOT } = {}) {
  const read = (entry) => {
    const bytes = gitBytes(root, CONFORMANCE_CORPUS.commit + ":" + entry.path);
    if (sha256(bytes) !== entry.sha256) fail("CONFORMANCE_CORPUS_PIN_FAILED: " + entry.path);
    return bytes;
  };
  const artifactBytes = read(CONFORMANCE_CORPUS.artifact);
  const catalogBytes = read(CONFORMANCE_CORPUS.catalog);
  return { artifactBytes, catalogBytes, artifact: JSON.parse(artifactBytes), catalog: JSON.parse(catalogBytes) };
}

// ---------------------------------------------------------------------------------------
// Probes: named inputs with a declared outcome, for semantics the retained corpus does not
// exercise. Each one is evaluated from raw HTML, so extraction is inside the digest too.

const page = (title, sections) => "<!doctype html><html><head><title>" + title + "</title></head><body><main><h1>" + title + "</h1>"
  + sections.map(([heading, body]) => (heading ? "<section><h2>" + heading + "</h2>" : "<section>") + "<p>" + body + "</p></section>").join("")
  + "</main><footer><p>Program terms apply. Read the account agreement for complete details about eligibility, "
  + "earning, redemption and account terms before you apply. Offers are subject to approval.</p></footer></body></html>";

const CASH = (extra = {}) => ({ currency: "CASH", ...extra });
const listPage = (title, heading, items) => "<!doctype html><html><head><title>" + title + "</title></head><body><main><h1>" + title
  + "</h1><h2>" + heading + "</h2><ul>" + items.map((item) => "<li>" + item + "</li>").join("") + "</ul></main><footer><p>Program terms apply. "
  + "Read the account agreement for complete details about eligibility, earning, redemption and account terms before you apply.</p></footer></body></html>";

// D5 wording, one probe per reviewed alternative, written out here rather than derived from the
// evaluator's own lists, so dropping any alternative from the evaluator changes the digest.
const TMOBILE_RESTRICTED = { currency: "TMOBILE_REWARDS", "catch-all": 2 };
const LLBEAN_RESTRICTED = { currency: "LLBEAN_BEAN_BUCKS", "catch-all": 1 };
const RESTRICTED_CASH_WORDING_SENTENCES = Object.freeze([
  ["cash", "Earn 2% on every purchase in T-Mobile Rewards, paid in cash."],
  ["cashback", "Earn 2% cashback on every purchase with T-Mobile Rewards."],
  ["cash-back", "Earn 2% cash-back on every purchase with T-Mobile Rewards."],
  ["money-back", "Earn 2% money back on every purchase with T-Mobile Rewards."],
  ["rebate", "Earn a 2% rebate on every purchase with T-Mobile Rewards."],
  ["rebates", "Earn 2% on every purchase as T-Mobile Rewards rebates."],
  ["statement-credit", "Earn 2% on every purchase in T-Mobile Rewards as a statement credit."],
  ["statement-credits", "Earn 2% on every purchase in T-Mobile Rewards as statement credits."],
  ["credit-to-statement", "Earn 2% on every purchase in T-Mobile Rewards as a credit to your statement."],
  ["credit-on-account", "Earn 2% on every purchase in T-Mobile Rewards as a credit on your account."],
  ["credits-toward-statement", "Earn 2% on every purchase in T-Mobile Rewards as credits toward your statement."],
  ["credited-towards-account", "Earn 2% on every purchase in T-Mobile Rewards, credited towards your account."],
  ["credit-against-statement", "Earn 2% on every purchase in T-Mobile Rewards as a credit against your statement."],
  ["deposit-in-account", "Earn 2% on every purchase in T-Mobile Rewards as a deposit in your account."],
  ["deposited-into-bank-account", "Earn 2% on every purchase in T-Mobile Rewards, deposited into your bank account."],
  ["deposits-to-checking-account", "Earn 2% on every purchase in T-Mobile Rewards as deposits to your checking account."],
  ["deposited-into-savings-account", "Earn 2% on every purchase in T-Mobile Rewards, deposited into your savings account."],
  // The exemptions are narrow: other "cash ..." phrases stay cash wording.
  ["cash-like-rewards", "Earn 2% on every purchase in T-Mobile Rewards as cash-like rewards."],
  ["cash-rewards", "Earn 2% cash rewards on every purchase with T-Mobile Rewards."],
  ["cash-value", "Earn 2% on every purchase in T-Mobile Rewards with a cash value of 1 cent each."],
]);
const RESTRICTED_CASH_EXEMPT_SENTENCES = Object.freeze([
  ["cash-advances", "Earn 2% in T-Mobile Rewards on every purchase, excluding cash advances."],
  ["cash-equivalents", "Earn 2% in T-Mobile Rewards on every purchase, excluding balance transfers and cash equivalents."],
  ["cash-like-transactions", "Earn 2% in T-Mobile Rewards on every purchase, excluding cash-like transactions."],
  ["cash-equivalent", "Earn 2% in T-Mobile Rewards on every purchase, excluding any cash equivalent."],
  ["cash-like-transaction", "Earn 2% in T-Mobile Rewards on every purchase, excluding any cash-like transaction."],
]);
const RESTRICTED_UNIT_NEGATION_SENTENCES = Object.freeze([
  ["no", "There are no Bean Bucks with this card."],
  ["not", "Bean Bucks are not earned with this card."],
  ["never", "Bean Bucks are never earned with this card."],
  ["nor", "Gift cards earn points nor Bean Bucks."],
  ["neither", "Neither Bean Bucks apply to this card."],
  ["ineligible", "Bean Bucks are ineligible on this card."],
  ["excludes", "This card excludes Bean Bucks."],
  ["excluded", "Bean Bucks are excluded from this card."],
  ["excluding", "All rewards apply, excluding Bean Bucks."],
  ["except", "All rewards apply except Bean Bucks."],
  ["without", "This card comes without Bean Bucks."],
  ["unavailable", "Bean Bucks are unavailable on this card."],
  ["discontinued", "Bean Bucks were discontinued for this card."],
  ["instead-of", "Earn points instead of Bean Bucks."],
  ["rather-than", "Earn points rather than Bean Bucks."],
  ["cannot", "Bean Bucks cannot be earned with this card."],
  ["can-t", "You can't earn Bean Bucks with this card."],
  ["won-t", "You won't earn Bean Bucks with this card."],
  ["doesn-t", "This card doesn't earn Bean Bucks."],
  ["don-t", "Purchases don't earn Bean Bucks."],
  ["isn-t", "The Bean Bucks program isn't part of this card."],
  ["aren-t", "Bean Bucks aren't offered with this card."],
  ["didn-t", "Purchases didn't earn Bean Bucks."],
  ["hasn-t", "This card hasn't earned Bean Bucks."],
  ["haven-t", "Purchases haven't earned Bean Bucks."],
  ["wasn-t", "The Bean Bucks program wasn't part of this card."],
  ["weren-t", "Bean Bucks weren't offered with this card."],
  ["wouldn-t", "You wouldn't get Bean Bucks here."],
  ["shouldn-t", "You shouldn't expect Bean Bucks here."],
  ["couldn-t", "You couldn't earn Bean Bucks here."],
]);
const D5_WORDING_PROBES = [
  ...RESTRICTED_CASH_WORDING_SENTENCES.map(([id, sentence]) => ({ id: "d5-cash-" + id, cardName: "T-Mobile Visa", row: TMOBILE_RESTRICTED,
    html: page("T-Mobile Visa", [[null, sentence]]), expect: { status: "EVIDENCE_DEBT", claims: { "rate:catch-all": "MISSING" } } })),
  ...RESTRICTED_CASH_EXEMPT_SENTENCES.map(([id, sentence]) => ({ id: "d5-exempt-" + id, cardName: "T-Mobile Visa", row: TMOBILE_RESTRICTED,
    html: page("T-Mobile Visa", [[null, sentence]]), expect: { status: "VERIFIED", claims: { "rate:catch-all": "PROVED" } } })),
  ...RESTRICTED_UNIT_NEGATION_SENTENCES.map(([id, sentence]) => ({ id: "d5-negation-" + id, cardName: "L.L.Bean Mastercard", row: LLBEAN_RESTRICTED,
    html: page("L.L.Bean Mastercard", [[null, "1% on all other purchases. " + sentence]]),
    expect: { status: "EVIDENCE_DEBT", claims: { "rate:catch-all": "RESTRICTED_DENOMINATION_NOT_NAMED" } } })),
  // Structural clauses and declared conservative refusals.
  { id: "d5-percent-only", cardName: "T-Mobile Visa", row: TMOBILE_RESTRICTED,
    html: page("T-Mobile Visa", [[null, "Earn 2x in T-Mobile Rewards on every purchase."]]),
    expect: { status: "EVIDENCE_DEBT", claims: { "rate:catch-all": "MISSING" } } },
  { id: "d5-cash-other-list-item-out-of-scope", cardName: "T-Mobile Visa", row: TMOBILE_RESTRICTED,
    html: listPage("T-Mobile Visa", "T-Mobile Rewards", ["2% in T-Mobile Rewards on every purchase", "Cash back offers from partners"]),
    expect: { status: "VERIFIED", claims: { "rate:catch-all": "PROVED" } } },
  { id: "d5-unit-singular", cardName: "L.L.Bean Mastercard", row: LLBEAN_RESTRICTED,
    html: page("L.L.Bean Mastercard", [[null, "1% on all other purchases. Each Bean Buck is a reward certificate."]]),
    expect: { status: "VERIFIED", claims: { "rate:catch-all": "PROVED" } } },
  { id: "d5-conservative-negation-across-comma", cardName: "L.L.Bean Mastercard", row: LLBEAN_RESTRICTED,
    html: page("L.L.Bean Mastercard", [[null, "1% on all other purchases. Not available in stores, Bean Bucks are earned online."]]),
    expect: { status: "EVIDENCE_DEBT", claims: { "rate:catch-all": "RESTRICTED_DENOMINATION_NOT_NAMED" } } },
  { id: "d5-conservative-negation-other-subject", cardName: "L.L.Bean Mastercard", row: LLBEAN_RESTRICTED,
    html: page("L.L.Bean Mastercard", [[null, "1% on all other purchases. Earn Bean Bucks with no annual fee."]]),
    expect: { status: "EVIDENCE_DEBT", claims: { "rate:catch-all": "RESTRICTED_DENOMINATION_NOT_NAMED" } } },
];

export const V6_PROBES = Object.freeze([
  // D1/D2 identity proof shape and the business-card alias.
  { id: "identity-exact", cardName: "Contoso Business Card", row: CASH({ "catch-all": 2 }),
    html: page("Contoso Business Card", [[null, "Earn 2% cash back on all purchases."]]),
    expect: { status: "VERIFIED", identity: "PROVED", aliasUsed: false } },
  { id: "identity-business-alias", cardName: "Contoso Business Card", row: CASH({ "catch-all": 2 }),
    html: page("Contoso Business World Elite Mastercard", [[null, "Earn 2% cash back on all purchases."]]),
    expect: { status: "VERIFIED", identity: "PROVED", aliasUsed: true } },
  { id: "identity-other-product", cardName: "Contoso Business Card", row: CASH({ "catch-all": 2 }),
    html: page("Tailspin Travel Card", [[null, "Earn 2% cash back on all purchases."]]),
    expect: { status: "EVIDENCE_DEBT", reason: "PRODUCT_IDENTITY_MISSING" } },
  // D3: World Elite is a network tier; Elite alone is still a variant.
  { id: "world-elite-heading", cardName: "Fabrikam Rewards Mastercard", row: CASH({ dining: 3, "catch-all": 1 }),
    html: page("Fabrikam Rewards Mastercard", [["Fabrikam Rewards World Elite Mastercard", "Earn 3% cash back on dining and 1% on all other purchases."]]),
    expect: { status: "VERIFIED" } },
  { id: "elite-variant-heading", cardName: "Fabrikam Rewards Mastercard", row: CASH({ dining: 3, "catch-all": 1 }),
    html: page("Fabrikam Rewards Elite Mastercard", [["Fabrikam Rewards Elite Mastercard", "Earn 3% cash back on dining and 1% on all other purchases."]]),
    expect: { status: "EVIDENCE_DEBT" } },
  // D4 anchors.
  { id: "anchor-aws", cardName: "Northwind Business Card", row: CASH({ "catch-all": 1, bonusRules: [{ merchantBrands: ["aws"], multiplier: 3 }] }),
    html: page("Northwind Business Card", [[null, "Earn 3% back on Amazon Web Services purchases."], [null, "Earn 1% on all other purchases."]]),
    expect: { status: "VERIFIED" } },
  { id: "anchor-amazon", cardName: "Northwind Store Card", row: CASH({ "catch-all": 1, bonusRules: [{ merchantBrands: ["amazon"], multiplier: 5 }] }),
    html: page("Northwind Store Card", [[null, "Earn 5% back at Amazon.com."], [null, "Earn 1% on all other purchases."]]),
    expect: { status: "VERIFIED" } },
  { id: "anchor-calendar-year-cap", cardName: "Northwind Grocery Card", row: CASH({ groceries: 6, "catch-all": 1, caps: { groceries: 6000 }, capPeriods: { groceries: "year" } }),
    html: page("Northwind Grocery Card", [[null, "Earn 6% cash back at U.S. supermarkets on up to $6,000 per calendar year in purchases, then 1%."], [null, "Earn 1% on all other purchases."]]),
    expect: { claims: { "cap:groceries": "PROVED" } } },
  // D5 restricted denomination (real program keys, their own cards).
  { id: "restricted-after-rate", cardName: "T-Mobile Visa", row: { currency: "TMOBILE_REWARDS", "catch-all": 2 },
    html: page("T-Mobile Visa", [[null, "Earn 2% in rewards on every purchase, every day."]]),
    expect: { status: "VERIFIED", claims: { "rate:catch-all": "PROVED" } } },
  { id: "restricted-heading-unit", cardName: "L.L.Bean Mastercard", row: { currency: "LLBEAN_BEAN_BUCKS", "catch-all": 1 },
    html: page("L.L.Bean Mastercard", [["Earn Bean Bucks everywhere you shop", "1% on all other purchases"]]),
    expect: { status: "VERIFIED", claims: { "rate:catch-all": "PROVED" } } },
  { id: "restricted-cash-back-percent", cardName: "T-Mobile Visa", row: { currency: "TMOBILE_REWARDS", "catch-all": 2 },
    html: page("T-Mobile Visa", [[null, "Earn 2% cash back on every purchase. Plus a $100 bonus in rewards."]]),
    expect: { status: "EVIDENCE_DEBT", claims: { "rate:catch-all": "MISSING" } } },
  { id: "restricted-cash-back-word", cardName: "T-Mobile Visa", row: { currency: "TMOBILE_REWARDS", "catch-all": 2 },
    html: page("T-Mobile Visa", [[null, "Earn 2 percent cash back on every purchase in T-Mobile Rewards terms."]]),
    expect: { status: "EVIDENCE_DEBT", claims: { "rate:catch-all": "MISSING" } } },
  { id: "restricted-statement-credit", cardName: "L.L.Bean Mastercard", row: { currency: "LLBEAN_BEAN_BUCKS", "catch-all": 1 },
    html: page("L.L.Bean Mastercard", [["Bean Bucks", "1% back as a statement credit on all other purchases"]]),
    expect: { status: "EVIDENCE_DEBT", claims: { "rate:catch-all": "MISSING" } } },
  { id: "restricted-negated-unit", cardName: "L.L.Bean Mastercard", row: { currency: "LLBEAN_BEAN_BUCKS", "catch-all": 1 },
    html: page("L.L.Bean Mastercard", [[null, "1% on all other purchases. Bean Bucks are not available on this card."]]),
    expect: { status: "EVIDENCE_DEBT", claims: { "rate:catch-all": "RESTRICTED_DENOMINATION_NOT_NAMED" } } },
  { id: "restricted-generic-wording", cardName: "T-Mobile Visa", row: { currency: "TMOBILE_REWARDS", "catch-all": 2 },
    html: page("T-Mobile Visa", [[null, "Earn 2% on every purchase. New cardmembers get a $100 bonus in rewards."]]),
    expect: { status: "EVIDENCE_DEBT", claims: { "rate:catch-all": "RESTRICTED_DENOMINATION_NOT_NAMED" } } },
  { id: "restricted-sibling-only-unit", cardName: "L.L.Bean Mastercard", row: { currency: "LLBEAN_BEAN_BUCKS", "catch-all": 1 },
    html: page("L.L.Bean Mastercard", [["Rates", "1% on all other purchases"], ["Program", "Bean Bucks redeem at L.L.Bean"]]),
    expect: { status: "EVIDENCE_DEBT", claims: { "rate:catch-all": "RESTRICTED_DENOMINATION_NOT_NAMED" } } },
  { id: "restricted-wrong-card", cardName: "Contoso Outdoor Card", row: { currency: "LLBEAN_BEAN_BUCKS", "catch-all": 1 },
    html: page("Contoso Outdoor Card", [["Earn Bean Bucks everywhere you shop", "1% on all other purchases"]]),
    expect: { status: "EVIDENCE_DEBT", claims: { "rate:catch-all": "RESTRICTED_PROGRAM_CARD_MISMATCH" } } },
  { id: "restricted-forged-metadata", cardName: "T-Mobile Visa", row: { currency: "TMOBILE_REWARDS", "catch-all": 2 },
    mutateClaims: "forge-wording", html: page("T-Mobile Visa", [[null, "Earn 2% on every purchase."]]),
    expect: { status: "EVIDENCE_DEBT", claims: { "rate:catch-all": "CLAIM_METADATA_MISMATCH" } } },
  { id: "restricted-stripped-metadata", cardName: "T-Mobile Visa", row: { currency: "TMOBILE_REWARDS", "catch-all": 2 },
    mutateClaims: "strip-wording", html: page("T-Mobile Visa", [[null, "Earn 2% on every purchase."]]),
    expect: { status: "EVIDENCE_DEBT", claims: { "rate:catch-all": "CLAIM_METADATA_MISMATCH" } } },
  { id: "restricted-lowercase-key-is-points", cardName: "T-Mobile Visa", row: { currency: "tmobile_rewards", "catch-all": 2 },
    html: page("T-Mobile Visa", [[null, "Earn 2% in rewards on every purchase."]]),
    expect: { status: "EVIDENCE_DEBT", claims: { "rate:catch-all": "MISSING" } } },
  { id: "restricted-cashback-word", cardName: "T-Mobile Visa", row: { currency: "TMOBILE_REWARDS", "catch-all": 2 },
    html: page("T-Mobile Visa", [[null, "Earn 2% cashback on every purchase in T-Mobile Rewards."]]),
    expect: { status: "EVIDENCE_DEBT", claims: { "rate:catch-all": "MISSING" } } },
  { id: "restricted-cash-before-rate", cardName: "T-Mobile Visa", row: { currency: "TMOBILE_REWARDS", "catch-all": 2 },
    html: page("T-Mobile Visa", [[null, "Earn cash: 2% on every purchase in T-Mobile Rewards."]]),
    expect: { status: "EVIDENCE_DEBT", claims: { "rate:catch-all": "MISSING" } } },
  { id: "restricted-cash-heading", cardName: "T-Mobile Visa", row: { currency: "TMOBILE_REWARDS", "catch-all": 2 },
    html: page("T-Mobile Visa", [["Unlimited cash back", "Earn 2% on every purchase with T-Mobile Rewards."]]),
    expect: { status: "EVIDENCE_DEBT", claims: { "rate:catch-all": "MISSING" } } },
  { id: "restricted-redeemable-as-cash", cardName: "T-Mobile Visa", row: { currency: "TMOBILE_REWARDS", "catch-all": 2 },
    html: page("T-Mobile Visa", [[null, "Earn 2% in rewards on every purchase, redeemable as cash."]]),
    expect: { status: "EVIDENCE_DEBT", claims: { "rate:catch-all": "MISSING" } } },
  { id: "restricted-statement-credit-phrase", cardName: "L.L.Bean Mastercard", row: { currency: "LLBEAN_BEAN_BUCKS", "catch-all": 1 },
    html: page("L.L.Bean Mastercard", [["Bean Bucks", "1% back as a credit to your statement on all other purchases"]]),
    expect: { status: "EVIDENCE_DEBT", claims: { "rate:catch-all": "MISSING" } } },
  { id: "restricted-cash-advance-is-not-cash", cardName: "T-Mobile Visa", row: { currency: "TMOBILE_REWARDS", "catch-all": 2 },
    html: page("T-Mobile Visa", [[null, "Earn 2% in rewards on every purchase; cash advance fees apply."]]),
    expect: { status: "VERIFIED", claims: { "rate:catch-all": "PROVED" } } },
  { id: "restricted-negated-contraction", cardName: "L.L.Bean Mastercard", row: { currency: "LLBEAN_BEAN_BUCKS", "catch-all": 1 },
    html: page("L.L.Bean Mastercard", [[null, "1% on all other purchases. This card doesn't earn Bean Bucks."]]),
    expect: { status: "EVIDENCE_DEBT", claims: { "rate:catch-all": "RESTRICTED_DENOMINATION_NOT_NAMED" } } },
  { id: "restricted-negated-arent", cardName: "L.L.Bean Mastercard", row: { currency: "LLBEAN_BEAN_BUCKS", "catch-all": 1 },
    html: page("L.L.Bean Mastercard", [[null, "1% on all other purchases. Bean Bucks aren't offered with this card."]]),
    expect: { status: "EVIDENCE_DEBT", claims: { "rate:catch-all": "RESTRICTED_DENOMINATION_NOT_NAMED" } } },
  { id: "restricted-negated-isnt", cardName: "L.L.Bean Mastercard", row: { currency: "LLBEAN_BEAN_BUCKS", "catch-all": 1 },
    html: page("L.L.Bean Mastercard", [[null, "1% on all other purchases. The Bean Bucks program isn’t part of this card."]]),
    expect: { status: "EVIDENCE_DEBT", claims: { "rate:catch-all": "RESTRICTED_DENOMINATION_NOT_NAMED" } } },
  { id: "restricted-negated-no-longer", cardName: "L.L.Bean Mastercard", row: { currency: "LLBEAN_BEAN_BUCKS", "catch-all": 1 },
    html: page("L.L.Bean Mastercard", [[null, "1% on all other purchases. Bean Bucks are no longer offered."]]),
    expect: { status: "EVIDENCE_DEBT", claims: { "rate:catch-all": "RESTRICTED_DENOMINATION_NOT_NAMED" } } },
  { id: "restricted-cash-after-semicolon", cardName: "T-Mobile Visa", row: { currency: "TMOBILE_REWARDS", "catch-all": 2 },
    html: page("T-Mobile Visa", [[null, "Earn 2% in rewards on all eligible purchases; rewards are redeemed as cash back."]]),
    expect: { status: "EVIDENCE_DEBT", claims: { "rate:catch-all": "MISSING" } } },
  { id: "restricted-statement-credit-heading", cardName: "T-Mobile Visa", row: { currency: "TMOBILE_REWARDS", "catch-all": 2 },
    html: page("T-Mobile Visa", [["Statement credits", "Earn 2% on all eligible purchases with T-Mobile Rewards."]]),
    expect: { status: "EVIDENCE_DEBT", claims: { "rate:catch-all": "MISSING" } } },
  // Declared scope: cash wording counts in the rate's own sentence and the block's headings only.
  { id: "restricted-cash-other-sentence-out-of-scope", cardName: "T-Mobile Visa", row: { currency: "TMOBILE_REWARDS", "catch-all": 2 },
    html: page("T-Mobile Visa", [[null, "Earn 2% in T-Mobile Rewards on all eligible purchases. Redeem rewards for cash."]]),
    expect: { status: "VERIFIED", claims: { "rate:catch-all": "PROVED" } } },
  { id: "restricted-second-block-unit", cardName: "L.L.Bean Mastercard", row: { currency: "LLBEAN_BEAN_BUCKS", "catch-all": 1 },
    html: page("L.L.Bean Mastercard", [["Rates", "1% on all other purchases"], ["Earn Bean Bucks", "1% on all other purchases"]]),
    expect: { status: "VERIFIED", claims: { "rate:catch-all": "PROVED" } } },
  { id: "restricted-after-rate-not-adjacent", cardName: "T-Mobile Visa", row: { currency: "TMOBILE_REWARDS", "catch-all": 2 },
    html: page("T-Mobile Visa", [[null, "Earn 2% on every purchase, earned in rewards."]]),
    expect: { status: "EVIDENCE_DEBT", claims: { "rate:catch-all": "RESTRICTED_DENOMINATION_NOT_NAMED" } } },
  // Families and relations.
  { id: "family-points-prefix", cardName: "Tailspin Sapphire Card", row: { currency: "CHASE_UR", dining: 3, "catch-all": 1 },
    html: page("Tailspin Sapphire Card", [[null, "Earn 3 Ultimate Rewards points per $1 on dining."], [null, "Earn 1x points on all other purchases."]]),
    expect: { status: "VERIFIED" } },
  { id: "family-miles", cardName: "Tailspin Airline Card", row: { currency: "UNITED_MILES", "catch-all": 2 },
    html: page("Tailspin Airline Card", [[null, "Earn 2 miles per $1 on all purchases."]]),
    expect: { status: "VERIFIED" } },
  { id: "family-avios", cardName: "Tailspin Avios Card", row: { currency: "AVIOS", "catch-all": 1 },
    html: page("Tailspin Avios Card", [[null, "Earn 1 Avios per $1 on all purchases."]]),
    expect: { status: "VERIFIED" } },
  { id: "family-cash-refuses-points", cardName: "Contoso Cash Card", row: CASH({ "catch-all": 2 }),
    html: page("Contoso Cash Card", [[null, "Earn 2x points on all purchases."]]),
    expect: { status: "EVIDENCE_DEBT" } },
  { id: "relation-up-to", cardName: "Contoso Cash Card", row: CASH({ "catch-all": 5 }),
    html: page("Contoso Cash Card", [[null, "Earn up to 5% cash back on all purchases."]]),
    expect: { status: "EVIDENCE_DEBT" } },
  { id: "relation-negated", cardName: "Contoso Cash Card", row: CASH({ dining: 3 }),
    html: page("Contoso Cash Card", [[null, "Dining purchases do not earn 3% cash back."]]),
    expect: { status: "EVIDENCE_DEBT" } },
  { id: "relation-after-meeting", cardName: "Contoso Cash Card", row: CASH({ "catch-all": 5 }),
    html: page("Contoso Cash Card", [[null, "Earn 5% cash back on all purchases after meeting the spending requirement."]]),
    expect: { status: "EVIDENCE_DEBT" } },
  { id: "layout-list", cardName: "Contoso Cash Card", row: CASH({ dining: 2, "catch-all": 1 }),
    html: listPage("Contoso Cash Card", "Rewards", ["2% cash back on dining", "1% cash back on all other purchases"]),
    expect: { status: "VERIFIED" } },
  { id: "lifecycle-discontinued", cardName: "Contoso Legacy Card", row: CASH({ "catch-all": 1, cardStatus: "discontinued", discontinuedAt: "2026-06-30" }),
    html: page("Contoso Legacy Card", [[null, "Earn 1% cash back on all purchases."], [null, "Card discontinued. The program ended June 30, 2026."]]),
    expect: { claims: { "status:discontinued": "PROVED", "lifecycle:discontinued-at": "PROVED" } } },
  { id: "number-decimal", cardName: "Contoso Cash Card", row: CASH({ "catch-all": 1.5 }),
    html: page("Contoso Cash Card", [[null, "Earn unlimited 1.5% cash back on all purchases."]]),
    expect: { status: "VERIFIED" } },
  { id: "annual-fee-nonzero", cardName: "Contoso Premier Card", row: CASH({ "catch-all": 2, annualFee: 1000 }),
    html: page("Contoso Premier Card", [[null, "Earn 2% cash back on all purchases."], [null, "Annual fee: $1,000."]]),
    expect: { claims: { "annual-fee": "PROVED" } } },
  { id: "annual-fee-zero", cardName: "Contoso Cash Card", row: CASH({ "catch-all": 2, annualFee: 0 }),
    html: page("Contoso Cash Card", [[null, "Earn 2% cash back on all purchases."], [null, "$0 annual fee."]]),
    expect: { claims: { "annual-fee": "PROVED" } } },
  // Inherited from v5, recorded rather than changed: the negation rule also refuses the
  // "no annual fee" token, so a zero fee needs "$0" wording.
  { id: "annual-fee-zero-no-wording", cardName: "Contoso Cash Card", row: CASH({ "catch-all": 2, annualFee: 0 }),
    html: page("Contoso Cash Card", [[null, "Earn 2% cash back on all purchases."], [null, "No annual fee."]]),
    expect: { claims: { "annual-fee": "MISSING" } } },
  { id: "rotating-quarter", cardName: "Contoso Quarterly Card", row: CASH({ "catch-all": 1, rotating: 5, rotatingCalendar: { "2026-Q3": { categories: ["gas"] } } }),
    html: page("Contoso Quarterly Card", [[null, "Earn 5% cash back on gas in Q3 2026."], [null, "Earn 1% on all other purchases."]]),
    expect: { claims: { "rotating:2026-Q3:0:gas": "PROVED" } } },
  { id: "rival-product-block", cardName: "Contoso Cash Card", row: CASH({ "catch-all": 2 }),
    html: page("Contoso Cards", [["Contoso Cash Card", "Earn 2% cash back on all purchases."], ["Contoso Travel Card", "Earn 5% cash back on all purchases."]]),
    expect: { status: "VERIFIED" } },
  { id: "catalog-marker-rival", cardName: "Contoso Cash Card", row: CASH({ "catch-all": 5 }),
    html: page("Contoso Cash Card", [["Contoso Cash Card", "Earn 2% cash back on all purchases."], ["Contoso Rewards Plus", "Earn 5% cash back on all purchases."]]),
    expect: { status: "EVIDENCE_DEBT" } },
  { id: "rival-product-only", cardName: "Contoso Cash Card", row: CASH({ "catch-all": 5 }),
    html: page("Contoso Cards", [["Contoso Cash Card", "Earn 2% cash back on all purchases."], ["Contoso Travel Card", "Earn 5% cash back on all purchases."]]),
    expect: { status: "EVIDENCE_DEBT" } },
  ...D5_WORDING_PROBES,
]);

function probeClaims(probe) {
  const claims = extractModeledRewardsClaims(probe.cardName, probe.row);
  if (probe.mutateClaims === "forge-wording") {
    return claims.map((claim) => ({ ...claim, metadata: { ...claim.metadata,
      restrictedDenomination: { ...claim.metadata.restrictedDenomination, inBlock: ["earn"], afterRate: [] } } }));
  }
  if (probe.mutateClaims === "strip-wording") {
    return claims.map((claim) => {
      const { restrictedDenomination: _removed, ...metadata } = claim.metadata;
      return { ...claim, metadata };
    });
  }
  return claims;
}

// Probe catalogs are closed worlds: the product markers are the probe's own card plus the
// rival names the probe pages use, so the live catalog never enters a probe.
const PROBE_MARKER_CATALOG = Object.freeze(Object.fromEntries([
  "Contoso Business Card", "Contoso Cash Card", "Contoso Travel Card", "Contoso Premier Card", "Contoso Quarterly Card",
  "Contoso Outdoor Card", "Contoso Legacy Card", "Fabrikam Rewards Mastercard", "Fabrikam Rewards Elite Mastercard", "Northwind Business Card",
  "Northwind Store Card", "Northwind Grocery Card", "T-Mobile Visa", "L.L.Bean Mastercard", "Tailspin Sapphire Card",
  "Tailspin Airline Card", "Tailspin Avios Card", "Tailspin Travel Card", "Contoso Rewards Plus",
].map((name) => [name, {}])));

export function evaluateV6Probe(probe) {
  return evaluateRewardsSemanticEvidence(probe.cardName, probeClaims(probe), Buffer.from(probe.html, "utf8"),
    "text/html; charset=utf-8", { productMarkerCatalog: PROBE_MARKER_CATALOG });
}

export function probeOutcome(evaluation) {
  const exact = evaluation.identityProof?.exactPhraseProof;
  return {
    status: evaluation.semanticStatus,
    reason: evaluation.semanticReason ?? null,
    identity: evaluation.identityProof?.status || "MISSING",
    aliasUsed: exact?.aliasUsed ?? false,
    claims: Object.fromEntries((evaluation.claimResults || []).map((claim) => [claim.claimId,
      claim.status === "PROVED" ? "PROVED" : claim.reason && claim.reason !== "CLAIM_NOT_PROVED_IN_PRODUCT_BLOCK" ? claim.reason : "MISSING"])),
  };
}

/** Declared expectations a probe outcome violates (empty when it conforms). */
export function probeExpectationViolations(probe, outcome) {
  const violations = [];
  for (const key of ["status", "reason", "identity", "aliasUsed"]) {
    if (Object.hasOwn(probe.expect, key) && probe.expect[key] !== outcome[key]) violations.push(key);
  }
  for (const [claimId, expected] of Object.entries(probe.expect.claims || {})) {
    if (outcome.claims[claimId] !== expected) violations.push("claim:" + claimId);
  }
  return violations;
}

// ---------------------------------------------------------------------------------------
// Conformance vectors and digests.

export function v6ConformanceVector({ root = ROOT, corpus = loadConformanceCorpus({ root }) } = {}) {
  const targets = buildRewardsEvidenceTargets(corpus.catalog);
  const targetByName = new Map(targets.map((target) => [target.cardName, target]));
  const productMarkerCatalog = corpus.catalog.REWARDS_CATALOG;
  const evaluations = corpus.artifact.observations.filter((observation) => observation.evidenceCapture).map((observation) => {
    const target = targetByName.get(observation.cardName);
    if (!target) fail("CONFORMANCE_TARGET_MISSING: " + observation.cardName);
    const evaluation = evaluateNormalizedRewardsCapture(observation.cardName, target.claims,
      decodeNormalizedEvidenceCapture(observation.evidenceCapture), { productMarkerCatalog });
    return [observation.cardName, stableHash(evaluation)];
  });
  return {
    algorithmVersion: REWARDS_EVIDENCE_V6_ALGORITHM_VERSION,
    corpus: { commit: CONFORMANCE_CORPUS.commit, artifactSha256: CONFORMANCE_CORPUS.artifact.sha256, catalogSha256: CONFORMANCE_CORPUS.catalog.sha256 },
    targets: targets.map((target) => [target.cardName, target.claimSetHash, target.rowFactHash]),
    evaluations,
    probes: V6_PROBES.map((probe) => [probe.id, stableHash(evaluateV6Probe(probe))]),
  };
}

function historicalWorker(root, artifactBytes, catalogBytes) {
  if (process.platform !== "darwin" || !fs.existsSync(SANDBOX_EXEC)) fail("V5_INTERPRETER_SANDBOX_UNAVAILABLE");
  const input = JSON.stringify({ artifactBase64: artifactBytes.toString("base64"), artifactSha256: sha256(artifactBytes),
    catalogBase64: catalogBytes.toString("base64"), catalogSha256: sha256(catalogBytes) });
  return JSON.parse(execFileSync(SANDBOX_EXEC, ["-p", NO_NETWORK_SANDBOX_PROFILE, process.execPath, "--experimental-vm-modules",
    "scripts/rewards-semantic-evidence-v6-historical-worker.mjs", "--stdin-snapshot"], { cwd: root, input, encoding: "utf8",
    maxBuffer: 128 << 20, env: { PATH: process.env.PATH, HISTORICAL_NETWORK_SANDBOX: "macos-sandbox-exec-deny-network" },
    stdio: ["pipe", "pipe", "pipe"] }));
}

/** The v5 vector is computed only by the pinned v5 closure, in a network-denied sandbox. */
export function v5ConformanceVector({ root = ROOT, corpus = loadConformanceCorpus({ root }) } = {}) {
  const historical = historicalWorker(root, corpus.artifactBytes, corpus.catalogBytes);
  return {
    algorithmVersion: REWARDS_EVIDENCE_V5_ALGORITHM_VERSION,
    interpreterCommit: historical.parentProfile.commit,
    corpus: { commit: CONFORMANCE_CORPUS.commit, artifactSha256: CONFORMANCE_CORPUS.artifact.sha256, catalogSha256: CONFORMANCE_CORPUS.catalog.sha256 },
    targets: historical.targets.map((target) => [target.cardName, target.claimSetHash]),
    evaluations: Object.entries(historical.evaluations).map(([cardName, evaluation]) => [cardName, stableHash(evaluation)]),
  };
}

export function conformanceDigest(vector) {
  return sha256(canonicalJson(vector));
}

// ---------------------------------------------------------------------------------------
// Import closure of the in-tree evaluator (static relative imports only; packages by name).

export function deriveEvaluatorClosure({ root = ROOT, roots = V6_EVALUATOR_ROOTS } = {}) {
  const files = new Set();
  const packages = new Set();
  const pending = [...roots];
  while (pending.length) {
    const relative = pending.pop();
    if (files.has(relative)) continue;
    files.add(relative);
    const source = fs.readFileSync(path.join(root, relative), "utf8");
    for (const match of source.matchAll(/(?:^|\n)\s*(?:import|export)\s[^;]*?\sfrom\s+"([^"]+)"|(?:^|\n)\s*import\s+"([^"]+)"/g)) {
      const specifier = match[1] || match[2];
      if (specifier.startsWith(".")) {
        pending.push(path.posix.normalize(path.posix.join(path.posix.dirname(relative), specifier)));
      } else if (!specifier.startsWith("node:")) {
        packages.add(specifier);
      }
    }
  }
  return { files: [...files].sort(), packages: [...packages].sort() };
}

export function readEvaluatorIdentityRegistry({ root = ROOT } = {}) {
  const registry = JSON.parse(fs.readFileSync(path.join(root, REWARDS_EVALUATOR_IDENTITY_REGISTRY), "utf8"));
  if (registry?.schemaVersion !== 1 || registry.type !== "rewards-evaluator-identity-registry" || !Array.isArray(registry.identities)) {
    fail("EVALUATOR_IDENTITY_REGISTRY_INVALID");
  }
  const seen = new Set();
  for (const entry of registry.identities) {
    if (typeof entry?.algorithmVersion !== "string" || seen.has(entry.algorithmVersion)
      || !/^[a-f0-9]{64}$/.test(entry.conformance?.digest || "")) fail("EVALUATOR_IDENTITY_ENTRY_INVALID");
    seen.add(entry.algorithmVersion);
  }
  // An IN_TREE identity is pinned to the last commit whose tree carries its evaluator once a
  // successor takes over emission; pins are append-only like the entries.
  if (registry.interpreterPins !== undefined && !Array.isArray(registry.interpreterPins)) fail("EVALUATOR_INTERPRETER_PIN_INVALID");
  const pinned = new Set();
  for (const pin of registry.interpreterPins ?? []) {
    const entry = registry.identities.find((candidate) => candidate.algorithmVersion === pin?.algorithmVersion);
    if (!entry || entry.interpreter?.kind !== "IN_TREE" || pinned.has(pin.algorithmVersion)
      || !/^[a-f0-9]{40}$/.test(pin.commit || "")) fail("EVALUATOR_INTERPRETER_PIN_INVALID");
    pinned.add(pin.algorithmVersion);
  }
  return registry;
}

export function evaluatorIdentity(algorithmVersion, { root = ROOT } = {}) {
  return readEvaluatorIdentityRegistry({ root }).identities.find((entry) => entry.algorithmVersion === algorithmVersion) || null;
}

export const V6_SEMANTIC_CHANGES = Object.freeze([
  "D1 identity-proof record: a proved exact-phrase proof carries matchedPhrase and aliasUsed; a missing one carries aliases",
  "D2 exact-phrase alias: '<name> business card' is also proved by '<name> business world elite mastercard' (aliasUsed recorded)",
  "D3 'World Elite' in a variant heading is a Mastercard network tier, not a product variant",
  "D4 anchors: categories amazon, amazon_business, aws; period 'calendar year'",
  "D5 restricted denomination: an exact RESTRICTED_REWARD_CURRENCIES key is its own family; percent-only rate; a rate never proves when cash wording (cash, cashback, cash-back, money back, rebate(s), statement credit(s), credit(s)/credited to/on/toward(s)/against (your) statement or account, deposit(s)/deposited in/into/to (your) (bank/checking/savings) account; not cash advance(s), cash equivalent(s) or cash-like transaction(s)) appears anywhere in the rate's sentence or in the proving block's heading chain; the proving block (with its headings) names the unit in a clause without negation (no, not, never, nor, neither, ineligible, exclude(s)/excluded/excluding, except, without, unavailable, discontinued, instead of, rather than, cannot and the contractions can't, won't, doesn't, don't, isn't, aren't, didn't, hasn't, haven't, wasn't, weren't, wouldn't, shouldn't, couldn't), or reviewed wording directly follows the rate; other proving blocks are tried before refusing; binding recomputed by the evaluator and refused on mismatch; program must name the card; cash wording in another sentence or list item is out of scope, and so is a sentence that calls the reward itself a cash equivalent (residual); a negation anywhere in the unit's clause refuses (conservative)",
  "D6 product-marker catalog is an explicit evaluator input when supplied (productMarkerCatalog)",
]);

function buildV6Entry(root) {
  const closure = deriveEvaluatorClosure({ root });
  return {
    algorithmVersion: REWARDS_EVIDENCE_V6_ALGORITHM_VERSION,
    predecessor: REWARDS_EVIDENCE_V5_ALGORITHM_VERSION,
    interpreter: { kind: "IN_TREE", roots: [...V6_EVALUATOR_ROOTS] },
    semanticChanges: [...V6_SEMANTIC_CHANGES],
    closureAtFreeze: closure,
    runtimeAtFreeze: { node: process.versions.node, icu: process.versions.icu, unicode: process.versions.unicode },
    conformance: { corpus: v6ConformanceVector({ root }).corpus, probeIds: V6_PROBES.map((probe) => probe.id),
      digest: conformanceDigest(v6ConformanceVector({ root })) },
  };
}

function buildV5Entry(root) {
  const vector = v5ConformanceVector({ root });
  return {
    algorithmVersion: REWARDS_EVIDENCE_V5_ALGORITHM_VERSION,
    interpreter: { kind: "PINNED_GIT_CLOSURE", commit: vector.interpreterCommit,
      worker: "scripts/rewards-semantic-evidence-v6-historical-worker.mjs" },
    conformance: { corpus: vector.corpus, digest: conformanceDigest(vector) },
  };
}

// Append-only: entries are only ever added. Existing entries are never recomputed here.
function freeze(root) {
  const file = path.join(root, REWARDS_EVALUATOR_IDENTITY_REGISTRY);
  const registry = fs.existsSync(file) ? readEvaluatorIdentityRegistry({ root })
    : { schemaVersion: 1, type: "rewards-evaluator-identity-registry", identities: [], interpreterPins: [] };
  const present = new Set(registry.identities.map((entry) => entry.algorithmVersion));
  const additions = [];
  if (!present.has(REWARDS_EVIDENCE_V5_ALGORITHM_VERSION)) additions.push(buildV5Entry(root));
  if (!present.has(REWARDS_EVIDENCE_V6_ALGORITHM_VERSION)) additions.push(buildV6Entry(root));
  if (additions.length === 0) fail("EVALUATOR_IDENTITY_ALREADY_FROZEN");
  const next = { ...registry, identities: [...registry.identities, ...additions], interpreterPins: registry.interpreterPins ?? [] };
  fs.writeFileSync(file, JSON.stringify(next, null, 2) + "\n", { flag: fs.existsSync(file) ? "w" : "wx" });
  return additions.map((entry) => ({ algorithmVersion: entry.algorithmVersion, digest: entry.conformance.digest }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command] = process.argv.slice(2);
  if (command === "--freeze") {
    process.stdout.write(JSON.stringify(freeze(ROOT)) + "\n");
  } else if (command === "--check") {
    const entry = evaluatorIdentity(REWARDS_EVIDENCE_ALGORITHM_VERSION);
    const digest = conformanceDigest(v6ConformanceVector());
    process.stdout.write(JSON.stringify({ algorithmVersion: REWARDS_EVIDENCE_ALGORITHM_VERSION, frozen: entry?.conformance?.digest || null, current: digest }) + "\n");
    if (!entry || entry.conformance.digest !== digest) process.exitCode = 1;
  } else {
    process.stderr.write("usage: rewards-evidence-evaluator-identity.mjs --check | --freeze\n");
    process.exitCode = 2;
  }
}
