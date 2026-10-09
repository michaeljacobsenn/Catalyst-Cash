// Evidence-bound admission of new canonical fact units into the census chain.
//
// A census migration never admits a new CANONICAL_FACT unit on its own: the builder
// refuses one as UNCLASSIFIED_MIGRATION_ADDITION, and NEW_SUPERSEDING_RECORD covers
// only a record that replaces a tombstoned one. A genuinely new fact enters only as
// NEW_EVIDENCED_FACT_UNIT, and only when this table, for that exact migrationId,
// names the exact endpoint (surface, signal, origin, path, unit identity, role and
// value hash) together with the retained official bytes that state it. The table is
// migration chain policy data, reviewed like the supersession authorization; an
// artifact cannot extend it, and a changed fact value no longer matches it.
//
// Evidence is bound to committed retained-capture fixtures that are byte-identical
// to the retained release evidence package, so the binding is re-verifiable offline:
// the fixture's sha256, the captured response body's sha256, the source URL and, for
// each field of the fact, the quoted issuer wording that states it
// (catalog-evidenced-fact-admission.test.mjs).

function freeze(value) {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

export const EVIDENCED_FACT_ADMISSION_REASON = "NEW_EVIDENCED_FACT_UNIT";

// v34.1: the two merchant-restricted reward programs (shared/restrictedRewardPrograms.js).
// Each program's cards, label, merchant and redemption restriction is stated by its
// issuer page as retained on 2026-09-12; no conversion rate to cash is admitted.
const V34_RESTRICTED_REWARD_PROGRAMS = [
  {
    target: {
      surfaceId: "REWARDS_CATALOG",
      coverageUnitId: "cu:b64faca316086b53c7c1c6ca254e7b19a1ae3561abbb4faa66927001a60b5025",
      signal: "table:shared/restrictedRewardPrograms.js#RESTRICTED_REWARD_CURRENCIES",
      origin: "shared/restrictedRewardPrograms.js",
      entityPath: "$/LLBEAN_BEAN_BUCKS",
      role: "CANONICAL_FACT",
      canonicalSignal: null,
      canonicalUnitId: "cu:b64faca316086b53c7c1c6ca254e7b19a1ae3561abbb4faa66927001a60b5025",
      semanticIdentityHash: "e19a1c2290f010f5531dc66b14f6611001d70c4633fb0336ae0c6b33bde74762",
      valueHash: "56c354dfed9d56cc745da1337ae0f881bf8e0eecbe37982a10b7c79be5990256",
    },
    evidence: {
      kind: "retained-official-source-capture",
      retainedPackage: "Testing and QA/real-source-evidence-20260910/release-evidence-package/capture-9.json",
      fixture: "scripts/test-fixtures/retained-evidence/llbean-capture-9.json",
      fixtureSha256: "b2a191375eac38f7a2417b3c99904d49be7e9b9fbcbcd2bcd3cb00ebd36366f4",
      bodySha256: "49825e92f08bed57046eadad90483c7aee6998717f0f0b198dc144dafedf51f5",
      sourceUrl: "https://www.citi.com/credit-cards/citi-llbean-credit-card",
      observedAt: "2026-09-12T02:08:14.110Z",
      supports: {
        cardKeys: ["Earn Bean Bucks® everywhere you shop with the L.L.Bean® Mastercard®"],
        label: ["Earn Bean Bucks® everywhere you shop with the L.L.Bean® Mastercard®"],
        redeemableAt: ["Bean Bucks may only be used towards the price of merchandise or services purchased from L.L.Bean"],
        restriction: [
          "Bean Bucks may only be used towards the price of merchandise or services purchased from L.L.Bean",
          "nor are they redeemable for cash",
          "1 Bean Buck = $1 savings on your future L.L.Bean purchases",
        ],
      },
    },
  },
  {
    target: {
      surfaceId: "REWARDS_CATALOG",
      coverageUnitId: "cu:212a269cb410b93da8b2b47a18bf95842fd01af966a26345bc9ac4f7a4479390",
      signal: "table:shared/restrictedRewardPrograms.js#RESTRICTED_REWARD_CURRENCIES",
      origin: "shared/restrictedRewardPrograms.js",
      entityPath: "$/TMOBILE_REWARDS",
      role: "CANONICAL_FACT",
      canonicalSignal: null,
      canonicalUnitId: "cu:212a269cb410b93da8b2b47a18bf95842fd01af966a26345bc9ac4f7a4479390",
      semanticIdentityHash: "3122400317a7f466a8ed4882264946fad7df8f43b460afd5039356c19054d366",
      valueHash: "3243b44ca39719e986a881f08b34bef1bcd81c01e2463f97217b5334faecb596",
    },
    evidence: {
      kind: "retained-official-source-capture",
      retainedPackage: "Testing and QA/real-source-evidence-20260910/release-evidence-package/capture-14.json",
      fixture: "scripts/test-fixtures/retained-evidence/t-mobile-visa-capture-14.json",
      fixtureSha256: "71692f466345976451b2df49c1b3579a5181a6b4d505a46b9cccadfce3b1f402",
      bodySha256: "4d3484294d7b9095cf20cd235dda6c31d6e10ef46e672ee8fc2fd075faab343b",
      sourceUrl: "https://www.capitalone.com/credit-cards/t-mobile/",
      observedAt: "2026-09-12T02:08:17.992Z",
      supports: {
        cardKeys: ["T-Mobile Visa Signature® cardholders earn 2% back in T-Mobile Rewards"],
        label: ["2% back in T-Mobile Rewards on all other net purchases"],
        redeemableAt: ["Accumulated T-Mobile Rewards may only be redeemed to pay your T-Mobile wireless bill or for purchases of phones, devices, or accessories"],
        restriction: ["Accumulated T-Mobile Rewards may only be redeemed to pay your T-Mobile wireless bill or for purchases of phones, devices, or accessories"],
      },
    },
  },
];

export const EVIDENCED_FACT_ADMISSIONS = freeze({
  "catalog-census-role-migration-v34.1": V34_RESTRICTED_REWARD_PROGRAMS,
});

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function evidencedFactAdmissionsFor(migrationId) {
  return typeof migrationId === "string" && Object.hasOwn(EVIDENCED_FACT_ADMISSIONS, migrationId)
    ? EVIDENCED_FACT_ADMISSIONS[migrationId] : [];
}

// The additions of an artifact that use the evidenced reason must be exactly the
// authorized endpoints of its own migrationId: none missing, none extra, none altered.
export function validateEvidencedFactAdmission(artifact) {
  const used = (Array.isArray(artifact?.additions) ? artifact.additions : []).filter((addition) => addition?.reason === EVIDENCED_FACT_ADMISSION_REASON);
  const authorized = evidencedFactAdmissionsFor(artifact?.migrationId);
  if (authorized.length === 0) return used.length > 0 ? ["EVIDENCED_FACT_ADMISSION_UNKNOWN"] : [];
  const errors = [];
  if (used.some((addition) => addition.target?.role !== "CANONICAL_FACT")) errors.push("EVIDENCED_FACT_ADMISSION_REQUIRES_CANONICAL_FACT");
  const actual = used.map((addition) => stableJson(addition.target)).sort();
  const expected = authorized.map((entry) => stableJson(entry.target)).sort();
  if (stableJson(actual) !== stableJson(expected)) errors.push("EVIDENCED_FACT_ADMISSION_EXACT_ENDPOINTS_MISMATCH");
  return errors;
}
