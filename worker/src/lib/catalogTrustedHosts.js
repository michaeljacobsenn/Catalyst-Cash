// Official websites a brand new catalog row may link to, beyond those the live catalog already uses.
// This is the app's own reviewed list of merchant, bank and card issuer domains.
import registry from "../../../catalog/sections/brand-asset-registry.json" with { type: "json" };
import { isSharedPublishingHost } from "../../../shared/catalogUpdateRules.js";

export function registeredOfficialHosts() {
  const { merchant = {}, institution = {}, issuer = {} } = registry.domains;
  return new Set([merchant, institution, issuer].flatMap((group) => Object.values(group))
    .filter((host) => !isSharedPublishingHost(host)));
}
