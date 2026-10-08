// D-C7-2 historical prepared correction: exact retained pre-adoption catalog.
// The separate current-catalog assertion preserves the adopted restricted currencies.
import crypto from "node:crypto";
import fs from "node:fs";

import { describe, expect, it } from "vitest";

import { extractVisibleEvidenceText, normalizeEvidenceText } from "./catalog-rewards-evidence-audit.mjs";
import { buildC7CandidateCatalog } from "./rewards-evidence-c7-reconciliation-candidate.mjs";
import { historicalV5PromotionFixture } from "./test-helpers/rewards-history-fixture.mjs";
import {
  formatRestrictedRewardRate,
  restrictedRewardCurrencyForCard,
  withRestrictedRewardCurrency,
} from "../src/modules/restrictedRewardCurrencies.js";
import { RESTRICTED_REWARD_CURRENCIES } from "../shared/restrictedRewardPrograms.js";

const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const CORRECTION = JSON.parse(fs.readFileSync("catalog/prepared-corrections/llbean-restricted-currency.json", "utf8"));
const CATALOG_BYTES = historicalV5PromotionFixture().catalogBytes;
const CATALOG = JSON.parse(CATALOG_BYTES.toString("utf8"));
const CARD = "L.L.Bean Mastercard";

// The correction applied to a copy: exactly the one reviewed field.
function applyCorrection(catalog, correction) {
  const copy = structuredClone(catalog);
  const row = copy[correction.surfaceId][correction.cardName];
  const key = correction.change.field.slice(1);
  if (correction.change.field !== "/currency" || row[key] !== correction.change.from) throw new Error("correction precondition failed");
  row[key] = correction.change.to;
  return copy;
}

describe("the historical prepared L.L.Bean correction (D-C7-2)", () => {
  it("keeps both adopted restricted currencies in the current canonical catalog", () => {
    const current = JSON.parse(fs.readFileSync("public/data/catalog.json"));
    expect(current.REWARDS_CATALOG[CARD].currency).toBe("LLBEAN_BEAN_BUCKS");
    expect(current.REWARDS_CATALOG["T-Mobile Visa"].currency).toBe("TMOBILE_REWARDS");
  });
  it("is prepared, not applied in the exact historical catalog that still says CASH", () => {
    expect(CORRECTION).toMatchObject({ type: "catalog-prepared-row-correction", status: "PREPARED_NOT_APPLIED", cardName: CARD,
      change: { field: "/currency", from: "CASH", to: "LLBEAN_BEAN_BUCKS" } });
    expect(sha256(CATALOG_BYTES)).toBe(CORRECTION.canonicalCatalogSha256Before);
    expect(CATALOG.REWARDS_CATALOG[CARD].currency).toBe("CASH");
  });

  it("changes exactly one field, and gives the same row as the reviewed S3d candidate", () => {
    const corrected = applyCorrection(CATALOG, CORRECTION);
    const differing = Object.keys(corrected.REWARDS_CATALOG).filter((name) =>
      JSON.stringify(corrected.REWARDS_CATALOG[name]) !== JSON.stringify(CATALOG.REWARDS_CATALOG[name]));
    expect(differing).toEqual([CARD]);
    const before = CATALOG.REWARDS_CATALOG[CARD];
    const after = corrected.REWARDS_CATALOG[CARD];
    expect(Object.keys(after).filter((key) => JSON.stringify(after[key]) !== JSON.stringify(before[key]))).toEqual(["currency"]);
    expect(after).toEqual(buildC7CandidateCatalog(CATALOG).catalog.REWARDS_CATALOG[CARD]);
    // T-Mobile is not part of this correction.
    expect(corrected.REWARDS_CATALOG["T-Mobile Visa"].currency).toBe("CASH");
    expect(CORRECTION.tMobile).toMatch(/undecided/u);
  });

  it("uses the admitted program for exactly this card, and the app resolves the corrected row as it resolves today", () => {
    expect(RESTRICTED_REWARD_CURRENCIES.LLBEAN_BEAN_BUCKS.cardKeys).toEqual([CARD]);
    const corrected = applyCorrection(CATALOG, CORRECTION).REWARDS_CATALOG[CARD];
    const parentKeyOf = () => null;
    expect(withRestrictedRewardCurrency(CARD, corrected, parentKeyOf)).toEqual(withRestrictedRewardCurrency(CARD, CATALOG.REWARDS_CATALOG[CARD], parentKeyOf));
    expect(restrictedRewardCurrencyForCard(CARD, corrected.currency)).toBe("LLBEAN_BEAN_BUCKS");
    expect(restrictedRewardCurrencyForCard(CARD, "CASH")).toBe("LLBEAN_BEAN_BUCKS");
    expect(formatRestrictedRewardRate(5, corrected.currency)).toBe("5% in Bean Bucks (L.L.Bean only)");
  });

  it("rests on the retained issuer bytes it names, which state Bean Bucks and never cash back", () => {
    const [retained] = CORRECTION.evidence;
    const fileBytes = fs.readFileSync(retained.fixture);
    expect(sha256(fileBytes)).toBe(retained.fileSha256);
    const response = JSON.parse(fileBytes).captures.find((capture) => capture.status === 200);
    const body = Buffer.from(response.bodyBase64, "base64");
    expect(sha256(body)).toBe(retained.rawSha256);
    expect(response.observedAt).toBe(retained.retrievedAt);
    const text = normalizeEvidenceText(extractVisibleEvidenceText(body, "text/html").text);
    for (const statement of CORRECTION.issuerStatements) expect(text, statement).toContain(normalizeEvidenceText(statement));
    expect(text).not.toContain("cash back");
    // The 09-24 diagnostic files live outside the repository; when present they must still hash as recorded.
    for (const entry of CORRECTION.evidence.slice(1)) {
      const file = "/Users/michaeljacobsen/Desktop/" + entry.file;
      if (fs.existsSync(file)) expect(sha256(fs.readFileSync(file)), entry.file).toBe(entry.fileSha256);
    }
  });
});
