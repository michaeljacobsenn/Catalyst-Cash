#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { discoverSemanticTables } from "./catalog-semantic-table-registry.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REGISTRY_RELATIVE_PATH = "catalog/stale-table-registry.json";
const CONTRACT_RELATIVE_PATH = "catalog/surface-contract.json";
const SEMANTIC_CONTRACT_SIGNAL_PATTERN = /^(?:claim|table):/;
const SEMANTIC_REGISTRY_SIGNAL_PREFIX = "semantic-registry:";
const DEPRECATED_CONTRACT_SIGNALS = new Set([
  "module:src/modules/rewardsEvidenceReceipt.js",
]);
const ALLOWED_DISCOVERY_DRIFT_PREFIXES = Object.freeze([
  "SEMANTIC_REGISTRY_KIND ",
  "SEMANTIC_REGISTRY_LOCATOR ",
  "SEMANTIC_REGISTRY_SCOPE ",
  "STALE_CLAIM_REGISTRY ",
  "STALE_TABLE_REGISTRY_STALE ",
  "UNCLASSIFIED_SEMANTIC_",
]);

export const DEFAULT_SEMANTIC_OWNERSHIP_RULES = Object.freeze([
  { path: "src/modules/demoReset.ts", binding: "DEMO_GUARDED_DB_KEYS", surface: "APP_RUNTIME_CONFIG", coverageRole: "CANONICAL_DETERMINISTIC" },
  { path: "src/modules/demoReset.ts", binding: "DEMO_ONLY_FINANCIAL_CONFIG_KEYS", surface: "APP_RUNTIME_CONFIG", coverageRole: "CANONICAL_DETERMINISTIC" },
  { path: "shared/a6FreshnessCapacity.js", binding: "A6_PROSPECTIVE_WINDOW_DESIGN", surface: "APP_RUNTIME_CONFIG", coverageRole: "CANONICAL_DETERMINISTIC" },
  { path: "shared/a6FreshnessCapacity.js", binding: "A6_FINITE_PILOT_DESIGN", surface: "APP_RUNTIME_CONFIG", coverageRole: "CANONICAL_DETERMINISTIC" },
  { path: "shared/a6FreshnessCapacity.js", binding: "A6_C237_CAPACITY", surface: "APP_RUNTIME_CONFIG", coverageRole: "CANONICAL_DETERMINISTIC" },
  { path: "shared/a6FreshnessCapacity.js", binding: "A6_C249_CAPACITY", surface: "APP_RUNTIME_CONFIG", coverageRole: "CANONICAL_DETERMINISTIC" },
  { path: "shared/a6FreshnessCapacity.js", binding: "A6_C237_EXCLUDED_TARGETS", surface: "APP_RUNTIME_CONFIG", coverageRole: "CANONICAL_DETERMINISTIC" },
  { path: "shared/a6FreshnessCapacity.js", binding: "A6_INTEGRATION_SETTLED_TARGETS", surface: "APP_RUNTIME_CONFIG", coverageRole: "CANONICAL_DETERMINISTIC" },
  { path: "shared/a6FreshnessCapacity.js", binding: "A6_INTEGRATION_SUCCESSOR_STOP_RULE", surface: "APP_RUNTIME_CONFIG", coverageRole: "CANONICAL_DETERMINISTIC" },
  { path: "shared/a6FreshnessCapacity.js", binding: "A6_MAX_DIAGNOSTIC_POLICY", surface: "APP_RUNTIME_CONFIG", coverageRole: "CANONICAL_DETERMINISTIC" },
  { path: "shared/a6FreshnessCapacity.js", binding: "PROGRAMME_KEYS", surface: "APP_RUNTIME_CONFIG", coverageRole: "CANONICAL_DETERMINISTIC" },
  { path: "shared/a6FreshnessCapacity.js", binding: "KEYS", surface: "APP_RUNTIME_CONFIG", coverageRole: "CANONICAL_DETERMINISTIC" },
  { path: "worker/src/routes/catalogControlA6AuthorityWitnessSchema.js", binding: "EXPECTED_KEYS", surface: "APP_RUNTIME_CONFIG", coverageRole: "CANONICAL_DETERMINISTIC" },
  { path: "worker/src/routes/catalogControlA6AuthorityWitnessSchema.js", binding: "KEYS", surface: "APP_RUNTIME_CONFIG", coverageRole: "CANONICAL_DETERMINISTIC" },
  { path: "worker/src/routes/catalogControlA6AuthorityWitnessSchema.js", binding: "REASONS", surface: "APP_RUNTIME_CONFIG", coverageRole: "CANONICAL_DETERMINISTIC" },
  { path: "worker/src/routes/catalogControlA6AuthorityWitness.js", binding: "LIMIT", surface: "APP_RUNTIME_CONFIG", coverageRole: "CANONICAL_DETERMINISTIC" },
  { path: "shared/catalogSigningKeys.js", binding: "PINNED_CATALOG_PUBLIC_KEYS", surface: "FINANCIAL_GUIDANCE_POLICY", coverageRole: "CANONICAL_DETERMINISTIC" },
  { path: "shared/financialSafetySupportResources.js", binding: "GENERIC_US_SAFETY_COPY", surface: "FINANCIAL_GUIDANCE_POLICY", coverageRole: "CANONICAL_DETERMINISTIC" },
  { path: "src/modules/cardIncentiveGeofenceRecommendation.ts", locator: "\"Open Catalyst Cash to review cards after merchant category evidence is verified.\"", surface: "HARDCODED_APP_FACTUAL_CLAIMS", coverageRole: "DERIVED" },
  { path: "src/modules/cardAnnualFeeProvenance.ts", binding: "MAX_ANNUAL_FEE", surface: "FINANCIAL_GUIDANCE_POLICY", coverageRole: "CANONICAL_DETERMINISTIC" },
  { path: "src/modules/catalogCurrentnessEvidence.js", locator: "\"manual benefit review is reusable partial evidence, but no content-bound record receipt proves every monetary and lifecycle field\"", surface: "PUBLIC_OFFERS", coverageRole: "DERIVED" },
  { path: "src/modules/nearbyMerchants.ts", binding: "TRUSTED_CATEGORY_PROVIDERS", surface: "FINANCIAL_GUIDANCE_POLICY", coverageRole: "CANONICAL_DETERMINISTIC" },
  { path: "src/modules/nearbyMerchants.ts", binding: "TRUSTED_REWARD_CATEGORIES", surface: "FINANCIAL_GUIDANCE_POLICY", coverageRole: "CANONICAL_DETERMINISTIC" },
  { path: "src/modules/rewardsBillsIntelligence.ts", locator: "\"Merchant or category inference is not qualified for automatic dollar guidance.\"", surface: "HARDCODED_APP_FACTUAL_CLAIMS", coverageRole: "DERIVED" },
  { path: "src/modules/rewardsBillsIntelligence.ts", locator: "\"Merchant or category inference is not qualified for automatic rewards guidance.\"", surface: "HARDCODED_APP_FACTUAL_CLAIMS", coverageRole: "DERIVED" },
  { path: "src/modules/ota/rewardsCatalogPackage.js", binding: "OTA_REWARDS_PACKAGE_KEY", surface: "REWARDS_CATALOG" },
  { path: "shared/recordCurrentness.js", binding: "DECISION_SECTION_SURFACES", surface: "FINANCIAL_GUIDANCE_POLICY", coverageRole: "CANONICAL_DETERMINISTIC" },
  { path: "shared/restrictedRewardPrograms.js", binding: "RESTRICTED_REWARD_CURRENCIES", surface: "REWARDS_CATALOG", coverageRole: "CANONICAL_FACT" },
  { path: "src/modules/restrictedRewardCurrencies.js", binding: "NESTED_CLAIM_C603EEAC8E458ACB03F3", surface: "HARDCODED_APP_FACTUAL_CLAIMS", coverageRole: "DERIVED" },
  { path: "src/modules/rewardsCatalog.js", binding: "NESTED_CLAIM_4BF4C12E68015500214F", surface: "HARDCODED_APP_FACTUAL_CLAIMS", coverageRole: "DERIVED" },
  { path: "src/modules/tabs/cardWizard/resultSurface.tsx", binding: "NESTED_CLAIM_53F1A4BB2AF32F127686", surface: "HARDCODED_APP_FACTUAL_CLAIMS", coverageRole: "DERIVED" },
  { path: "worker/src/lib/rewardsComparisonGuardrail.js", binding: "NESTED_CLAIM_25D8925283A3B290FDF4", surface: "HARDCODED_APP_FACTUAL_CLAIMS", coverageRole: "DERIVED" },
  { path: "shared/recordAvailability.js", binding: "NESTED_CLAIM_76DC4E99A69FE60A49B0", surface: "REWARDS_CATALOG", coverageRole: "DERIVED" },
  { path: "shared/recordAvailability.js", binding: "NESTED_CLAIM_A97ED7073F09F6D62F76", surface: "REWARDS_CATALOG", coverageRole: "DERIVED" },
  { path: "shared/recordAvailability.js", binding: "REWARDS_CARD_RECORD_DENOMINATOR", surface: "REWARDS_CATALOG", coverageRole: "CANONICAL_DETERMINISTIC" },
  { path: "shared/recordAvailability.js", binding: "REWARDS_RECORD_DENOMINATOR", surface: "REWARDS_CATALOG", coverageRole: "CANONICAL_DETERMINISTIC" },
  { path: "shared/rewardsRecordCapability.js", binding: "CAPABILITY_TYPE", surface: "FINANCIAL_GUIDANCE_POLICY", coverageRole: "CANONICAL_DETERMINISTIC" },
  { path: "shared/rewardsRecordCapability.js", binding: "NESTED_CLAIM_0153A85570F6218F155A", surface: "REWARDS_CATALOG", coverageRole: "DERIVED" },
  { path: "shared/rewardsRecordCapability.js", binding: "NESTED_CLAIM_024602947F4241A2A5CE", surface: "REWARDS_CATALOG", coverageRole: "DERIVED" },
  { path: "shared/rewardsRecordIdentity.js", binding: "NESTED_CLAIM_BCD721BFA1594AEB3A58", surface: "REWARDS_CATALOG", coverageRole: "DERIVED" },
  { path: "src/modules/publicCardIncentiveCatalog.js", locator: "decisionEligible: true", surface: "PUBLIC_CARD_INCENTIVES" },
  { path: "src/modules/publicCardIncentiveCatalog.js", locator: "decisionEligible: false", surface: "PUBLIC_CARD_INCENTIVES" },
  { path: "src/modules/publicWelcomeBonusCatalog.js", locator: "decisionEligible: false", surface: "PUBLIC_WELCOME_BONUSES" },
  { path: "src/modules/rewardOffers.ts", locator: "\"user-confirmed-offer-terms\"", surface: "FINANCIAL_GUIDANCE_POLICY", coverageRole: "CANONICAL_DETERMINISTIC" },
  { path: "src/modules/rewardsEvidenceRuntime.js", binding: "HOME_REWARD_RULE_EVIDENCE_MAX_AGE_DAYS", surface: "REWARDS_CATALOG", coverageRole: "CANONICAL_DETERMINISTIC" },
  // Eligibility results for cards the daily catalog maintains.
  { path: "src/modules/tabs/renewals/NegotiationSheet.tsx", binding: "NESTED_CLAIM_4F073A4CAD7D92F2247C", surface: "NEGOTIATION_TEMPLATES", coverageRole: "DERIVED" },
  { path: "src/modules/dailyRewardRowEvidence.js", binding: "NESTED_CLAIM_05AD99AEA713BF6E97AC", surface: "REWARDS_CATALOG", coverageRole: "DERIVED" },
  { path: "src/modules/dailyRewardRowEvidence.js", binding: "NESTED_CLAIM_31BE224D0023A3FB7E0C", surface: "REWARDS_CATALOG", coverageRole: "DERIVED" },
  { path: "src/modules/dailyRewardRowEvidence.js", binding: "NESTED_CLAIM_A9F0A12323ABFC87C302", surface: "REWARDS_CATALOG", coverageRole: "DERIVED" },
  { path: "src/modules/dailyRewardRowEvidence.js", binding: "NESTED_CLAIM_0E04D625A444152F00CA", surface: "REWARDS_CATALOG", coverageRole: "DERIVED" },
  { path: "src/modules/dailyRewardRowEvidence.js", binding: "NESTED_CLAIM_B4EA40E6EE58F21B21A5", surface: "REWARDS_CATALOG", coverageRole: "DERIVED" },
  // Evaluator-identity acceptance policy (S2e): which receipt identities the runtime admits,
  // the one pinned v5 receipt and its observations, and the provenance type each identity must name.
  { path: "src/modules/rewardsEvidenceRuntime.js", binding: "SUPPORTED_REWARDS_EVIDENCE_ALGORITHM_VERSIONS", surface: "REWARDS_CATALOG", coverageRole: "CANONICAL_DETERMINISTIC" },
  { path: "src/modules/rewardsEvidenceRuntime.js", binding: "HISTORICAL_V5_REWARDS_EVIDENCE_RECEIPT_HASHES", surface: "REWARDS_CATALOG", coverageRole: "CANONICAL_DETERMINISTIC" },
  { path: "src/modules/rewardsEvidenceRuntime.js", binding: "HISTORICAL_V5_REWARDS_EVIDENCE_OBSERVATIONS", surface: "REWARDS_CATALOG", coverageRole: "CANONICAL_DETERMINISTIC" },
  { path: "shared/catalogValueHash.js", binding: "NATIVE_DERIVED_PROVENANCE_TYPES", surface: "REWARDS_CATALOG", coverageRole: "CANONICAL_DETERMINISTIC" },
  { path: "src/modules/rewardsEvidenceRuntime.js", binding: "NESTED_CLAIM_0E5EF4D5424D2A1FFF21", surface: "REWARDS_CATALOG", coverageRole: "DERIVED" },
  { path: "src/modules/rewardsEvidenceRuntime.js", binding: "NESTED_CLAIM_0F0BF5B672B377654E48", surface: "REWARDS_CATALOG", coverageRole: "DERIVED" },
  { path: "src/modules/rewardsEvidenceRuntime.js", binding: "NESTED_CLAIM_0FC6DA71B41F3F70E933", surface: "REWARDS_CATALOG", coverageRole: "DERIVED" },
  { path: "src/modules/rewardsEvidenceRuntime.js", binding: "NESTED_CLAIM_15B0FAFB1C8B4759B64C", surface: "REWARDS_CATALOG", coverageRole: "DERIVED" },
  { path: "src/modules/rewardsEvidenceRuntime.js", binding: "NESTED_CLAIM_1E8AEBA4E20376E6F508", surface: "REWARDS_CATALOG", coverageRole: "DERIVED" },
  { path: "src/modules/rewardsEvidenceRuntime.js", binding: "NESTED_CLAIM_23CAE01F4202F35E2ADD", surface: "REWARDS_CATALOG", coverageRole: "DERIVED" },
  { path: "src/modules/rewardsEvidenceRuntime.js", binding: "NESTED_CLAIM_25727DD2F57ADFCC7D81", surface: "REWARDS_CATALOG", coverageRole: "DERIVED" },
  { path: "src/modules/rewardsEvidenceRuntime.js", binding: "NESTED_CLAIM_25D688EC8DF7E754170E", surface: "REWARDS_CATALOG", coverageRole: "DERIVED" },
  { path: "src/modules/rewardsEvidenceRuntime.js", binding: "NESTED_CLAIM_36C15F4AE3EC7142CCA6", surface: "REWARDS_CATALOG", coverageRole: "DERIVED" },
  { path: "src/modules/rewardsEvidenceRuntime.js", binding: "NESTED_CLAIM_44A797A9DAD2530CF257", surface: "REWARDS_CATALOG", coverageRole: "DERIVED" },
  { path: "src/modules/rewardsEvidenceRuntime.js", binding: "NESTED_CLAIM_51F542405B6CA26A0A63", surface: "REWARDS_CATALOG", coverageRole: "DERIVED" },
  { path: "src/modules/rewardsEvidenceRuntime.js", binding: "NESTED_CLAIM_6C7515E82EBDA098AF04", surface: "REWARDS_CATALOG", coverageRole: "DERIVED" },
  { path: "src/modules/rewardsEvidenceRuntime.js", binding: "NESTED_CLAIM_9EDF4EF51CF777C8C7CB", surface: "REWARDS_CATALOG", coverageRole: "DERIVED" },
  { path: "src/modules/rewardsEvidenceRuntime.js", binding: "NESTED_CLAIM_C31044194576DAC30C09", surface: "REWARDS_CATALOG", coverageRole: "DERIVED" },
  { path: "src/modules/rewardsEvidenceRuntime.js", binding: "NESTED_CLAIM_CA63A71BD3B5DDB7E7F6", surface: "REWARDS_CATALOG", coverageRole: "DERIVED" },
  { path: "src/modules/rewardsEvidenceRuntime.js", binding: "NESTED_CLAIM_DA4DE20CE3947651831F", surface: "REWARDS_CATALOG", coverageRole: "DERIVED" },
  { path: "src/modules/rewardsCatalog.js", locator: "`${coverage.eligible} of ${coverage.denominator} rewards records have current authorization. Automatic comparisons require every wallet record.`", surface: "HARDCODED_APP_FACTUAL_CLAIMS", coverageRole: "DERIVED" },
  { path: "src/modules/rewardsCatalogTrust.js", binding: "SOURCE_KEYS", surface: "FINANCIAL_GUIDANCE_POLICY", coverageRole: "CANONICAL_DETERMINISTIC" },
  { path: "src/modules/rewardsDecisionContext.ts", locator: "purchaseProjectionEligible: false", surface: "FINANCIAL_GUIDANCE_POLICY" },
  { path: "src/modules/rewardsEvidenceReceipt.js", binding: "REWARDS_EVIDENCE_RECEIPT", surface: "REWARDS_CATALOG" },
  { path: "src/modules/tabs/CardIncentiveEditorSheet.tsx", locator: "\"Use exact issuer-account dates. Catalog values stay withheld until you confirm a posted payout.\"", surface: "HARDCODED_APP_FACTUAL_CLAIMS" },
  { path: "src/modules/tabs/CardIncentiveEditorSheet.tsx", locator: "\"The catalog checklist is an unverified reference. Confirm the enrollment deadline and hold rule in your issuer account.\"", surface: "HARDCODED_APP_FACTUAL_CLAIMS" },
  { path: "src/modules/tabs/CardIncentivesPanelView.tsx", locator: "\"Catalog monetary terms do not have content-bound evidence. Confirm exact terms with the issuer; only a posted payout you confirm counts.\"", surface: "HARDCODED_APP_FACTUAL_CLAIMS" },
  { path: "src/modules/tabs/CardIncentivesPanelView.tsx", locator: "\"Tracking only · catalog value withheld\"", surface: "HARDCODED_APP_FACTUAL_CLAIMS" },
  { path: "src/modules/tabs/CardWizardTab.tsx", locator: "rewardOfferYieldBoost: 0", surface: "HARDCODED_APP_FACTUAL_CLAIMS" },
  { path: "src/modules/tabs/CardWizardTab.tsx", locator: "rewardOfferValue: 0", surface: "HARDCODED_APP_FACTUAL_CLAIMS" },
  { path: "src/modules/tabs/aiChat/cardBrief.ts", binding: "NESTED_CLAIM_BF88B260613A3ADF343F", surface: "FINANCIAL_GUIDANCE_POLICY", coverageRole: "DERIVED" },
  { path: "src/modules/tabs/aiChat/dataProjection.ts", binding: "NESTED_CLAIM_7F0F1E62D564B9E93EE7", surface: "HARDCODED_APP_FACTUAL_CLAIMS", coverageRole: "DERIVED" },
  { path: "src/modules/tabs/RewardOffersPanel.tsx", locator: "`offer-${Date.now()}`", surface: "FINANCIAL_GUIDANCE_POLICY", coverageRole: "CANONICAL_DETERMINISTIC" },
  { path: "src/modules/tabs/RewardsActionPanel.tsx", locator: "Each category keeps manual entry and catalog browsing together; evidence status is shown in context.\n            ", surface: "HARDCODED_APP_FACTUAL_CLAIMS" },
  { path: "src/modules/tabs/SignupBonusPanel.tsx", locator: "\"Catalog terms are an unverified reference until you confirm every amount, threshold, and deadline with the issuer.\"", surface: "HARDCODED_APP_FACTUAL_CLAIMS" },
  { path: "src/modules/tabs/SignupBonusPanel.tsx", locator: "\"Use a recently reviewed issuer reference as a starting point, then confirm every term in your approved offer.\"", surface: "HARDCODED_APP_FACTUAL_CLAIMS" },
  { path: "worker/src/chatPromptBuilders.js", binding: "NESTED_CLAIM_86AD66DD51D8CC8CF50E", surface: "HARDCODED_APP_FACTUAL_CLAIMS", coverageRole: "DERIVED" },
  { path: "worker/src/chatPromptBuilders.js", binding: "NESTED_CLAIM_BA64FC498C8C55A9917D", surface: "HARDCODED_APP_FACTUAL_CLAIMS", coverageRole: "DERIVED" },
  { path: "worker/src/lib/cardAnnualFeeSafety.js", binding: "MAX_ANNUAL_FEE", surface: "FINANCIAL_GUIDANCE_POLICY", coverageRole: "CANONICAL_DETERMINISTIC" },
  { path: "worker/src/lib/cardAnnualFeeSafety.js", binding: "NESTED_CLAIM_7DA3CAC0F7349F50B446", surface: "HARDCODED_APP_FACTUAL_CLAIMS", coverageRole: "DERIVED" },
  { path: "worker/src/lib/cardAnnualFeeSafety.js", binding: "NESTED_CLAIM_F5BF8EE050A1BBE1C616", surface: "HARDCODED_APP_FACTUAL_CLAIMS", coverageRole: "DERIVED" },
  { path: "worker/src/lib/rewardsComparisonGuardrail.js", binding: "GENERIC_PRODUCT_WORDS", surface: "FINANCIAL_GUIDANCE_POLICY", coverageRole: "CANONICAL_DETERMINISTIC" },
  { path: "worker/src/lib/rewardsComparisonGuardrail.js", binding: "NESTED_CLAIM_02ABE1B59493CDB0440B", surface: "HARDCODED_APP_FACTUAL_CLAIMS", coverageRole: "DERIVED" },
  { path: "worker/src/lib/rewardsComparisonGuardrail.js", binding: "NESTED_CLAIM_0C68C7A18FBC33D9083B", surface: "HARDCODED_APP_FACTUAL_CLAIMS", coverageRole: "DERIVED" },
  { path: "worker/src/lib/rewardsComparisonGuardrail.js", binding: "NESTED_CLAIM_1C46DB77D14932B67B94", surface: "HARDCODED_APP_FACTUAL_CLAIMS", coverageRole: "DERIVED" },
  { path: "worker/src/lib/rewardsComparisonGuardrail.js", binding: "NESTED_CLAIM_2FA4CB0CDF6E252747C2", surface: "HARDCODED_APP_FACTUAL_CLAIMS", coverageRole: "DERIVED" },
  { path: "worker/src/lib/rewardsComparisonGuardrail.js", binding: "NESTED_CLAIM_6C6AE19F8A924DC601B4", surface: "HARDCODED_APP_FACTUAL_CLAIMS", coverageRole: "DERIVED" },
  { path: "worker/src/lib/rewardsComparisonGuardrail.js", binding: "NESTED_CLAIM_BCD991A3C5E4A5671570", surface: "HARDCODED_APP_FACTUAL_CLAIMS", coverageRole: "DERIVED" },
  { path: "worker/src/lib/rewardsComparisonGuardrail.js", binding: "NESTED_CLAIM_C40DFB8ED953747FABD4", surface: "HARDCODED_APP_FACTUAL_CLAIMS", coverageRole: "DERIVED" },
  { path: "worker/src/promptSupport.js", binding: "NESTED_CLAIM_47873651D660C544AC0C", surface: "HARDCODED_APP_FACTUAL_CLAIMS", coverageRole: "DERIVED" },
  { path: "worker/src/prompts/rewardsDecisionData.js", locator: "\"offer, welcome-bonus, and projected incentive terms/values excluded\"", surface: "HARDCODED_APP_FACTUAL_CLAIMS" },
  { path: "worker/src/prompts/rewardsDecisionData.js", binding: "REWARD_PROMPT_VALUE_CEILING", surface: "FINANCIAL_GUIDANCE_POLICY" },
]);

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function candidateDeclaration(candidate) {
  return `${candidate.path}#${candidate.binding}`;
}

function candidateSignal(candidate) {
  return `${candidate.kind}:${candidateDeclaration(candidate)}`;
}

function entryIdentity(entry) {
  return `${entry.kind || "table"}:${entry.path}#${entry.binding}`;
}

function candidateSort(left, right) {
  return left.path.localeCompare(right.path)
    || left.binding.localeCompare(right.binding)
    || left.kind.localeCompare(right.kind);
}

function entrySort(left, right) {
  return left.path.localeCompare(right.path)
    || left.binding.localeCompare(right.binding)
    || String(left.kind || "table").localeCompare(String(right.kind || "table"));
}

function parseIsoDate(value, label) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) {
    throw new Error(`${label} must be an ISO date`);
  }
  return value;
}

function readRegularJson(filePath, label) {
  const stat = fs.lstatSync(filePath);
  if (!stat.isFile() || stat.isSymbolicLink()) {
    throw new Error(`${label} must be a regular non-symlink file`);
  }
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function buildContractOwnerMap(contract) {
  const owners = new Map();
  if (!Array.isArray(contract?.surfaces)) throw new Error("Surface contract must contain surfaces");
  for (const surface of contract.surfaces) {
    for (const signal of Array.isArray(surface?.signals) ? surface.signals : []) {
      if (!/^(?:claim|table):.+#.+$/.test(signal)) continue;
      const prior = owners.get(signal);
      if (prior && prior !== surface.id) {
        throw new Error(`Contract signal ${signal} has multiple owners: ${prior}, ${surface.id}`);
      }
      owners.set(signal, surface.id);
    }
  }
  return owners;
}

function ruleMatchesCandidate(rule, candidate) {
  if (rule.path !== candidate.path) return false;
  if (rule.binding != null && rule.binding !== candidate.binding) return false;
  if (rule.locator != null && rule.locator !== candidate.locator) return false;
  return rule.binding != null || rule.locator != null;
}

function ownershipRuleMap(candidates, rules) {
  const bySignal = new Map();
  for (const rule of rules) {
    if (!isPlainObject(rule) || typeof rule.path !== "string" || typeof rule.surface !== "string") {
      throw new Error("Semantic ownership rules require path and surface");
    }
    const matches = candidates.filter((candidate) => ruleMatchesCandidate(rule, candidate));
    if (matches.length !== 1) {
      throw new Error(`Semantic ownership rule must match exactly one current candidate: ${JSON.stringify(rule)}`);
    }
    const signal = candidateSignal(matches[0]);
    const prior = bySignal.get(signal);
    if (prior && prior.surface !== rule.surface) {
      throw new Error(`Semantic ownership rules conflict for ${signal}: ${prior.surface}, ${rule.surface}`);
    }
    bySignal.set(signal, {
      surface: rule.surface,
      coverageRole: rule.coverageRole || null,
      canonicalSignal: rule.canonicalSignal || null,
    });
  }
  return bySignal;
}

function semanticDriftChanged(entry, candidate, surface) {
  return !entry
    || entry.path !== candidate.path
    || entry.binding !== candidate.binding
    || (entry.kind || "table") !== candidate.kind
    || (entry.locator || null) !== (candidate.locator || null)
    || entry.surface !== surface;
}

function ownedEntry(candidate, prior, ownership, asOf) {
  const { surface, coverageRole, canonicalSignal } = ownership;
  const changed = semanticDriftChanged(prior, candidate, surface);
  if (!changed
    && prior.scope === "auto"
    && prior.disposition === "owned"
    && prior.coverageRole === coverageRole
    && (prior.canonicalSignal || null) === (canonicalSignal || null)) return prior;
  return {
    path: candidate.path,
    binding: candidate.binding,
    kind: candidate.kind,
    ...(candidate.locator ? { locator: candidate.locator } : {}),
    scope: "auto",
    disposition: "owned",
    surface,
    coverageRole,
    ...(canonicalSignal ? { canonicalSignal } : {}),
    reason: prior?.surface === surface && typeof prior.reason === "string"
      ? prior.reason
      : `AST-discovered semantic ${candidate.kind} is owned by ${surface}; changes require that surface's evidence, parity, expansion, and currentness gates.`,
    reviewedAt: asOf,
  };
}

export function reconcileSurfaceContractSemanticSignals({
  contract,
  registry,
  contractVersion = null,
}) {
  if (!isPlainObject(contract) || !Array.isArray(contract.surfaces)) {
    throw new Error("Surface contract must contain surfaces");
  }
  if (!isPlainObject(registry) || !Array.isArray(registry.entries)) {
    throw new Error("Semantic registry must contain entries");
  }

  const surfaceIds = new Set();
  for (const surface of contract.surfaces) {
    if (!isPlainObject(surface) || typeof surface.id !== "string" || !Array.isArray(surface.signals)) {
      throw new Error("Every contract surface requires an id and signals array");
    }
    if (surfaceIds.has(surface.id)) throw new Error(`Duplicate contract surface ${surface.id}`);
    surfaceIds.add(surface.id);
  }

  const ownedSemanticSurfaces = [...new Set(registry.entries
    .filter((entry) => entry?.disposition === "owned")
    .map((entry) => entry?.surface)
    .filter((surface) => typeof surface === "string" && surface.length > 0))]
    .sort();
  for (const surface of ownedSemanticSurfaces) {
    if (!surfaceIds.has(surface)) {
      throw new Error(`Semantic registry references unknown contract surface ${surface}`);
    }
  }

  const ownedSurfaceSet = new Set(ownedSemanticSurfaces);
  let removedIndividualSignals = 0;
  let removedDeprecatedSignals = 0;
  let removedStaleSurfaceSentinels = 0;
  let addedSurfaceSentinels = 0;
  let signalProjectionChanged = false;
  const surfaces = contract.surfaces.map((surface) => {
    const expectedSentinel = `${SEMANTIC_REGISTRY_SIGNAL_PREFIX}${surface.id}`;
    const hadExpectedSentinel = surface.signals.includes(expectedSentinel);
    const retainedSignals = [];
    const retainedSignalRoles = {};
    for (const signal of surface.signals) {
      if (SEMANTIC_CONTRACT_SIGNAL_PATTERN.test(signal)) {
        removedIndividualSignals += 1;
        continue;
      }
      if (DEPRECATED_CONTRACT_SIGNALS.has(signal)) {
        removedDeprecatedSignals += 1;
        continue;
      }
      if (signal.startsWith(SEMANTIC_REGISTRY_SIGNAL_PREFIX)) {
        if (signal !== expectedSentinel || !ownedSurfaceSet.has(surface.id)) {
          removedStaleSurfaceSentinels += 1;
        }
        continue;
      }
      retainedSignals.push(signal);
      retainedSignalRoles[signal] = surface.signalRoles?.[signal];
    }
    if (ownedSurfaceSet.has(surface.id)) {
      retainedSignals.push(expectedSentinel);
      retainedSignalRoles[expectedSentinel] = { role: "DERIVED" };
      if (!hadExpectedSentinel) addedSurfaceSentinels += 1;
    }
    const signals = [...new Set(retainedSignals)].sort();
    if (JSON.stringify(signals) !== JSON.stringify(surface.signals)) signalProjectionChanged = true;
    return {
      ...surface,
      signals,
      signalRoles: Object.fromEntries(signals.map((signal) => [signal, retainedSignalRoles[signal]])),
    };
  });

  if (signalProjectionChanged) {
    if (typeof contractVersion !== "string" || contractVersion.trim().length === 0) {
      throw new Error("Semantic contract signal migration requires --contract-version");
    }
    if (contractVersion === contract.contractVersion) {
      throw new Error("Semantic contract signal migration requires a new contract version");
    }
  }

  return {
    contract: {
      ...contract,
      ...(signalProjectionChanged ? { contractVersion } : {}),
      surfaces,
    },
    changed: signalProjectionChanged,
    summary: {
      removedIndividualSignals,
      removedDeprecatedSignals,
      removedStaleSurfaceSentinels,
      addedSurfaceSentinels,
      ownedSemanticSurfaceCount: ownedSemanticSurfaces.length,
    },
  };
}

export function reconcileSemanticRegistry({
  registry,
  candidates,
  contract,
  asOf,
  ownershipRules = DEFAULT_SEMANTIC_OWNERSHIP_RULES,
}) {
  parseIsoDate(asOf, "Semantic registry asOf");
  if (!isPlainObject(registry) || registry.schemaVersion !== 5 || !Array.isArray(registry.entries)) {
    throw new Error("Semantic registry must use schemaVersion 5 with entries");
  }
  if (!Array.isArray(candidates)) throw new Error("Semantic candidates must be an array");

  const sortedCandidates = [...candidates].sort(candidateSort);
  const declarationSet = new Set();
  for (const candidate of sortedCandidates) {
    const declaration = candidateDeclaration(candidate);
    if (declarationSet.has(declaration)) throw new Error(`Duplicate semantic candidate ${declaration}`);
    declarationSet.add(declaration);
  }

  const contractOwners = buildContractOwnerMap(contract);
  const ruleOwners = ownershipRuleMap(sortedCandidates, ownershipRules);
  const autoEntries = registry.entries.filter((entry) => entry.scope === "auto");
  const manualEntries = registry.entries.filter((entry) => entry.scope !== "auto");
  const exactAuto = new Map();
  const locatorAuto = new Map();
  for (const entry of autoEntries) {
    const declaration = `${entry.path}#${entry.binding}`;
    if (exactAuto.has(declaration)) throw new Error(`Duplicate auto semantic entry ${declaration}`);
    exactAuto.set(declaration, entry);
    if (entry.kind === "claim" && typeof entry.locator === "string") {
      const locatorKey = `${entry.path}\u0000${entry.kind}\u0000${entry.locator}`;
      const list = locatorAuto.get(locatorKey) || [];
      list.push(entry);
      locatorAuto.set(locatorKey, list);
    }
  }
  for (const entry of manualEntries) {
    if (declarationSet.has(`${entry.path}#${entry.binding}`)) {
      throw new Error(`Manual semantic entry now matches AST discovery and requires explicit review: ${entry.path}#${entry.binding}`);
    }
  }

  const claimedAuto = new Set();
  const nextAuto = [];
  const summary = {
    added: 0,
    migrated: 0,
    updated: 0,
    preserved: 0,
    removed: 0,
    manual: manualEntries.length,
  };
  for (const candidate of sortedCandidates) {
    const declaration = candidateDeclaration(candidate);
    let prior = exactAuto.get(declaration) || null;
    let migrated = false;
    if (!prior && candidate.kind === "claim" && typeof candidate.locator === "string") {
      const locatorKey = `${candidate.path}\u0000${candidate.kind}\u0000${candidate.locator}`;
      const matches = (locatorAuto.get(locatorKey) || []).filter((entry) => !claimedAuto.has(entry));
      if (matches.length > 1) throw new Error(`Ambiguous semantic locator migration for ${declaration}`);
      if (matches.length === 1) {
        prior = matches[0];
        migrated = true;
      }
    }
    if (prior && claimedAuto.has(prior)) throw new Error(`Semantic entry reused by multiple candidates: ${entryIdentity(prior)}`);

    const signal = candidateSignal(candidate);
    const contractOwner = contractOwners.get(signal) || null;
    const ruleOwnership = ruleOwners.get(signal) || null;
    if (contractOwner && ruleOwnership && contractOwner !== ruleOwnership.surface) {
      throw new Error(`Contract and semantic ownership rule conflict for ${signal}: ${contractOwner}, ${ruleOwnership.surface}`);
    }
    const surface = contractOwner || ruleOwnership?.surface || (prior?.disposition === "owned" ? prior.surface : null);
    const coverageRole = prior?.disposition === "owned"
      ? prior.coverageRole
      : ruleOwnership?.coverageRole || null;
    const canonicalSignal = prior?.disposition === "owned"
      ? prior.canonicalSignal || null
      : ruleOwnership?.canonicalSignal || null;

    if (prior?.disposition === "exempt") {
      const changed = semanticDriftChanged(prior, candidate, prior.surface);
      if (changed || migrated || contractOwner || ruleOwnership) {
        throw new Error(`Semantic exemption drift requires renewed reviewer and approver ownership: ${signal}`);
      }
      nextAuto.push(prior);
      claimedAuto.add(prior);
      summary.preserved += 1;
      continue;
    }
    if (!surface) throw new Error(`UNOWNED_NEW_SEMANTIC_CANDIDATE ${signal}`);
    if (!coverageRole) throw new Error(`UNCLASSIFIED_SEMANTIC_COVERAGE_ROLE ${signal}`);

    const next = ownedEntry(candidate, prior, { surface, coverageRole, canonicalSignal }, asOf);
    nextAuto.push(next);
    if (prior) claimedAuto.add(prior);
    if (!prior) summary.added += 1;
    else if (migrated) summary.migrated += 1;
    else if (next === prior) summary.preserved += 1;
    else summary.updated += 1;
  }
  summary.removed = autoEntries.filter((entry) => !claimedAuto.has(entry)).length;

  const entries = [...manualEntries, ...nextAuto].sort(entrySort);
  const identities = new Set();
  for (const entry of entries) {
    const identity = entryIdentity(entry);
    if (identities.has(identity)) throw new Error(`Duplicate reconciled semantic entry ${identity}`);
    identities.add(identity);
  }
  return {
    registry: { schemaVersion: 5, entries },
    summary,
  };
}

function canonicalJson(value) {
  return JSON.stringify(value, null, 2) + "\n";
}

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function writeFileAtomically(filePath, content, expectedCurrentHash, label) {
  const target = path.resolve(filePath);
  const parent = path.dirname(target);
  const targetStat = fs.lstatSync(target);
  const parentStat = fs.lstatSync(parent);
  if (!targetStat.isFile() || targetStat.isSymbolicLink()) {
    throw new Error(`${label} target must be a regular non-symlink file`);
  }
  if (!parentStat.isDirectory() || parentStat.isSymbolicLink()) {
    throw new Error(`${label} parent must be a regular non-symlink directory`);
  }
  const current = fs.readFileSync(target, "utf8");
  if (sha256(current) !== expectedCurrentHash) {
    throw new Error(`${label} changed after reconciliation; refusing stale write`);
  }
  const temporaryPath = path.join(parent, `.${path.basename(target)}.${process.pid}.${crypto.randomUUID()}.tmp`);
  let descriptor = null;
  try {
    descriptor = fs.openSync(temporaryPath, "wx", targetStat.mode & 0o777);
    fs.writeFileSync(descriptor, content, "utf8");
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = null;
    fs.renameSync(temporaryPath, target);
    const directoryDescriptor = fs.openSync(parent, "r");
    try {
      fs.fsyncSync(directoryDescriptor);
    } finally {
      fs.closeSync(directoryDescriptor);
    }
  } catch (error) {
    if (descriptor !== null) fs.closeSync(descriptor);
    if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
    throw error;
  }
}

export function parseSemanticRegistrySyncArgs(args) {
  const options = {
    mode: "check",
    asOf: new Date().toISOString().slice(0, 10),
    contractVersion: null,
  };
  const modes = new Set();
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (["--check", "--write", "--print"].includes(argument)) {
      modes.add(argument);
      if (modes.size > 1) throw new Error("--check, --write, and --print are mutually exclusive");
      options.mode = argument.slice(2);
      continue;
    }
    if (argument === "--as-of") {
      const value = args[index + 1];
      if (!value || value.startsWith("--")) throw new Error("--as-of requires a value");
      options.asOf = parseIsoDate(value, "--as-of");
      index += 1;
      continue;
    }
    if (argument === "--contract-version") {
      const value = args[index + 1];
      if (!value || value.startsWith("--")) throw new Error("--contract-version requires a value");
      options.contractVersion = value;
      index += 1;
      continue;
    }
    throw new Error(`Unknown argument: ${argument}`);
  }
  return options;
}

export function buildSemanticRegistrySyncPlan({
  root = ROOT,
  asOf = new Date().toISOString().slice(0, 10),
  contractVersion = null,
  ownershipRules = DEFAULT_SEMANTIC_OWNERSHIP_RULES,
} = {}) {
  const registryPath = path.join(root, REGISTRY_RELATIVE_PATH);
  const contractPath = path.join(root, CONTRACT_RELATIVE_PATH);
  const current = fs.readFileSync(registryPath, "utf8");
  const currentContract = fs.readFileSync(contractPath, "utf8");
  const registry = readRegularJson(registryPath, "Semantic registry");
  const contract = readRegularJson(contractPath, "Surface contract");
  const discovery = discoverSemanticTables(root, { asOf });
  const blockingErrors = discovery.errors.filter((error) =>
    !ALLOWED_DISCOVERY_DRIFT_PREFIXES.some((prefix) => error.startsWith(prefix)));
  if (blockingErrors.length > 0) {
    throw new Error(`Semantic discovery has non-reconcilable errors: ${blockingErrors.join("; ")}`);
  }
  const reconciled = reconcileSemanticRegistry({
    registry,
    candidates: discovery.candidates,
    contract,
    asOf,
    ownershipRules,
  });
  const contractReconciliation = reconcileSurfaceContractSemanticSignals({
    contract,
    registry: reconciled.registry,
    contractVersion,
  });
  const content = canonicalJson(reconciled.registry);
  const contractContent = canonicalJson(contractReconciliation.contract);
  const registryChanged = current !== content;
  const contractChanged = currentContract !== contractContent;
  return {
    ...reconciled,
    content,
    current,
    currentHash: sha256(current),
    registryChanged,
    registryPath,
    contract: contractReconciliation.contract,
    contractContent,
    currentContract,
    currentContractHash: sha256(currentContract),
    contractChanged,
    contractPath,
    contractSummary: contractReconciliation.summary,
    changed: registryChanged || contractChanged,
  };
}

export function runSemanticRegistrySync({
  root = ROOT,
  mode = "check",
  asOf = new Date().toISOString().slice(0, 10),
  contractVersion = null,
  ownershipRules = DEFAULT_SEMANTIC_OWNERSHIP_RULES,
} = {}) {
  const plan = buildSemanticRegistrySyncPlan({
    root,
    asOf,
    contractVersion,
    ownershipRules,
  });
  if (mode === "check" && plan.changed) {
    throw new Error(
      `Semantic registry or surface contract is stale: registry=${JSON.stringify(plan.summary)} contract=${JSON.stringify(plan.contractSummary)}. Run npm run catalog:semantic-registry:sync.`,
    );
  }
  if (mode === "write") {
    if (plan.registryChanged) {
      writeFileAtomically(plan.registryPath, plan.content, plan.currentHash, "Semantic registry");
    }
    if (plan.contractChanged) {
      writeFileAtomically(
        plan.contractPath,
        plan.contractContent,
        plan.currentContractHash,
        "Surface contract",
      );
    }
  }
  return plan;
}

function isMainModule() {
  return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

if (isMainModule()) {
  try {
    const options = parseSemanticRegistrySyncArgs(process.argv.slice(2));
    const plan = runSemanticRegistrySync(options);
    if (options.mode === "print") {
      process.stdout.write(JSON.stringify({
        registry: plan.registry,
        contract: plan.contract,
      }, null, 2) + "\n");
    } else {
      console.log(
        `${options.mode === "write" ? "Synchronized" : "Validated"} semantic registry and surface contract: registry=${JSON.stringify(plan.summary)} contract=${JSON.stringify(plan.contractSummary)}`,
      );
    }
  } catch (error) {
    console.error(error?.stack || error);
    process.exitCode = 1;
  }
}
