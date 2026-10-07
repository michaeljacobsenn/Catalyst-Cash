import {V19_8_ID} from "./catalog-full-owned-bonus-authorization.mjs";
import { V19_7_ID } from "./catalog-next-bonus-authorization.mjs";
// Exact source-backed successor after the immutable v19.4 activation.
import crypto from "node:crypto";
import { V19_6_ID } from "./catalog-consolidated-bonus-authorization.mjs";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
export const V19_5_ID = "catalog-record-supersession-v19.5";
export const V19_5_AUTHORIZED_HASH = "601af0ca9b15ad2a1c079b2a86b951608212febda3a57dbd12b04ac0a4f2a0cb";
export const V19_4_COMPLETE_SELECTOR = Object.freeze({
  path: "scripts/test-fixtures/catalog-record-v19.4-complete-selector.json",
  sourceCommit: "62572c67d64a12e7cdd5c8b588ee73bd91d30607",
  rawSha256: "539bb1e7aa336b9ed67941762f9d3c22c136ea3a53306be62e20d294a7c3ee09",
});
export const isActivatedSupersessionOrder = adopted => [
  ["catalog-record-supersession-v19.2", "catalog-record-supersession-v19.3"],
  ["catalog-record-supersession-v19.2", "catalog-record-supersession-v19.3", V19_5_ID],
  ["catalog-record-supersession-v19.2", "catalog-record-supersession-v19.3", V19_5_ID, V19_6_ID],
  ["catalog-record-supersession-v19.2", "catalog-record-supersession-v19.3", V19_5_ID, V19_6_ID, V19_7_ID],
  ["catalog-record-supersession-v19.2", "catalog-record-supersession-v19.3", V19_5_ID, V19_6_ID, V19_7_ID, V19_8_ID],
].some(order => JSON.stringify(order) === JSON.stringify(adopted));
export function readV19_4CompleteSelector(readFile) {
  const bytes = readFile(V19_4_COMPLETE_SELECTOR.path);
  if (crypto.createHash("sha256").update(bytes).digest("hex") !== V19_4_COMPLETE_SELECTOR.rawSha256) throw Error("ACTIVATED_PREDECESSOR_SELECTOR_HASH_MISMATCH");
  const fixture = JSON.parse(bytes.toString("utf8"));
  if (fixture.sourceCommit !== V19_4_COMPLETE_SELECTOR.sourceCommit) throw Error("ACTIVATED_PREDECESSOR_SELECTOR_COMMIT_MISMATCH");
  return fixture;
}
export function validateMaterialRecordRefreshAuthorization(artifact) {
  const { artifactCanonicalHash, ...base } = artifact;
  return artifact.supersessionId === V19_5_ID && artifactCanonicalHash === V19_5_AUTHORIZED_HASH
    && sha256Canonical(base) === V19_5_AUTHORIZED_HASH ? [] : ["MATERIAL_RECORD_REFRESH_EXACT_AUTHORIZATION_MISMATCH"];
}
