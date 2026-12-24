// Official websites a brand new catalog row may link to, beyond those the live catalog already uses.
// This is the app's own reviewed list of merchant, bank and card issuer domains.
import registry from "../../../catalog/sections/brand-asset-registry.json" with { type: "json" };

// Sites that publish other people's pages. A page there proves nothing about the company, so these
// are never trusted for a new row even though the app shows their logo.
function hostsOtherPeoplesPages(host) {
  return /^(?:blogger|blogspot|facebook|github|gitlab|google|linkedin|medium|myshopify|reddit|shopify|squarespace|substack|tumblr|webflow|weebly|wix|wixsite|wordpress|x|youtube|zendesk)\.com$|^(?:discord\.gg|github\.io|notion\.(?:com|site|so)|webflow\.io)$/.test(host);
}

export function registeredOfficialHosts() {
  const { merchant = {}, institution = {}, issuer = {} } = registry.domains;
  return new Set([merchant, institution, issuer].flatMap((group) => Object.values(group))
    .filter((host) => !hostsOtherPeoplesPages(host)));
}
