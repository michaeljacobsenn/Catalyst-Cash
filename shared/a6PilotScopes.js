// The approved bounded-pilot capture scopes: each a name and the exact set of record identities it covers.
//
// A scope is authority, not a count. The A6 issuance policy, the authority and every role authorization name one
// scope, and every consumer (the runtime's campaign and admission, the dispatch proof, the scoped provenance and
// compiler, the native compiler, the Worker's report and delivery routes, and the counted-cycle acceptance) requires
// the selected records to be exactly that scope's members: none missing, none extra, none duplicated, none
// substituted, and never another scope's. Only the scopes below exist; adding one is a reviewed code change.
//
//   EXACT_TEN_RECORD_CAPTURE                 the original ten-record pilot (unchanged; its name, decision and
//                                            behaviour are those every earlier artifact carries)
//   EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY   the limited pilot Michael approved on 2026-09-29 (floor 2 of 2)
//
// Each scope meters its starts under its own campaign namespace (`campaignPrefix` + group index): one scope's groups
// are never counted as another's, and neither prefix is a prefix of the other.
// Each scope names its committed pilot manifest (`manifestFile`, repository-relative); a consumer bound to a manifest
// digest reads the one scope manifest with that digest, never a path it is handed.
// The full-catalog denominator is not a scope property: it stays 339 for every scope.
// This module has no imports: the Worker, the scripts and the watcher runtime (as lib/a6-pilot-scopes.mjs) share it.

// Pure construction (annotated so a bundle that never reads the table, such as the app's, drops it entirely).
const freezeScope = (scope) => Object.freeze({ ...scope, recordIds: Object.freeze([...scope.recordIds].sort()) });

export const A6_PILOT_SCOPES = /* @__PURE__ */ Object.freeze({
  EXACT_TEN_RECORD_CAPTURE: /* @__PURE__ */ freezeScope({
    decision: "AUTHORIZE_EXACT_TEN_RECORD_CAPTURE",
    campaignPrefix: "approved-option-b-supervised-pilot-20260912-group-",
    manifestFile: "catalog/option-b-pilot-manifest.json",
    recordIds: [
      "rewards-card:american-airlines-aadvantage-mileup-card",
      "rewards-card:becu-cash-back-credit-card",
      "rewards-card:costco-anywhere-visa-business-card-by-citi",
      "rewards-card:costco-anywhere-visa-card-by-citi",
      "rewards-card:fnbo-evergreen-rewards-visa-card",
      "rewards-card:l-l-bean-mastercard",
      "rewards-card:onepay-cashrewards-world-mastercard",
      "rewards-card:paypal-cashback-mastercard",
      "rewards-card:synchrony-premier-world-mastercard",
      "rewards-card:t-mobile-visa",
    ],
  }),
  EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY: /* @__PURE__ */ freezeScope({
    decision: "AUTHORIZE_EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY",
    campaignPrefix: "approved-option-b-two-record-pilot-20260929-group-",
    manifestFile: "catalog/option-b-pilot-manifest-two-record.json",
    recordIds: [
      "rewards-card:onepay-cashrewards-world-mastercard",
      "rewards-card:paypal-cashback-mastercard",
    ],
  }),
});

export const A6_PILOT_RECORD_DENOMINATOR = 339;

/** The named scope, or null when the name is not an approved scope. */
export function a6PilotScope(name) {
  return typeof name === "string" && Object.hasOwn(A6_PILOT_SCOPES, name) ? A6_PILOT_SCOPES[name] : null;
}

/**
 * True only when `recordIds` are exactly the named scope's members: the same identities, each once. Order is free;
 * a count match alone never suffices.
 */
export function isExactA6PilotScope(name, recordIds) {
  const scope = a6PilotScope(name);
  if (!scope || !Array.isArray(recordIds) || recordIds.length !== scope.recordIds.length
    || recordIds.some((id) => typeof id !== "string")) return false;
  const sorted = [...recordIds].sort();
  if (new Set(sorted).size !== sorted.length) return false;
  return sorted.every((id, index) => id === scope.recordIds[index]);
}

/** The one approved scope whose members are exactly `recordIds`, or null (scopes never share an exact member set). */
export function a6PilotScopeNameForRecords(recordIds) {
  return Object.keys(A6_PILOT_SCOPES).find((name) => isExactA6PilotScope(name, recordIds)) ?? null;
}

/** The ledger campaign of one of a scope's source groups, or null for an unknown scope or an index outside it. */
export function a6PilotScopeCampaign(name, groupIndex) {
  const scope = a6PilotScope(name);
  return scope && Number.isSafeInteger(groupIndex) && groupIndex >= 0 && groupIndex < scope.recordIds.length
    ? scope.campaignPrefix + groupIndex : null;
}

/** The scope whose campaign namespace a ledger campaign belongs to, with its group index; or null. */
export function a6PilotScopeOfCampaign(campaign) {
  if (typeof campaign !== "string") return null;
  for (const [name, scope] of Object.entries(A6_PILOT_SCOPES)) {
    if (!campaign.startsWith(scope.campaignPrefix)) continue;
    const index = campaign.slice(scope.campaignPrefix.length);
    if (/^(0|[1-9][0-9]*)$/.test(index) && Number(index) < scope.recordIds.length) return { name, groupIndex: Number(index) };
  }
  return null;
}

/** The authorization decision a scope's role authorizations must carry, or null. */
export function a6PilotScopeDecision(name) {
  return a6PilotScope(name)?.decision ?? null;
}
