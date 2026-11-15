// Inactive source completion policy. Its owning record and live adoption are separate.
import { types } from "node:util";
import { A6_C249_CAPACITY, A6_C249_CAPACITY_SHA256, A6_C249_SOURCE_DECISION, validateA6RefreshSourceWindow } from "../shared/a6FreshnessCapacity.js";
import { hashCatalogValueSync } from "../shared/catalogValueHash.js";

export const C260_COMPLETION_SCHEMA = 11;
export const C260_COMPLETION_DECISION = "AUTHORIZE_EXACT_1246_CANCELLATION_COMPLETION_117";
export const C260_WIX_URL = "https://manage.wix.com/account/billing";
export const C260_UNTOUCHED_URLS = Object.freeze([
  "https://www.beachbodyondemand.com/account",
  "https://www.betterhelp.com/account",
  "https://www.birchbox.com/account",
  "https://www.blueapron.com/account/details",
  "https://www.britbox.com/account",
  "https://www.canva.com/settings/billing",
  "https://www.care.com/about/terms-of-use/",
  "https://www.chegg.com/my/account",
  "https://www.chewy.com/customer-care/autoship",
  "https://www.coursera.org/account-settings",
  "https://www.crunchyroll.com/account/subscription",
  "https://www.dazn.com/account",
  "https://www.deezer.com/account/subscription",
  "https://www.discoveryplus.com/account",
  "https://www.disneyplus.com/account",
  "https://www.dollarshaveclub.com/your-account",
  "https://www.dropbox.com/account/plan",
  "https://www.duolingo.com/settings/subscription",
  "https://www.ea.com/ea-play",
  "https://www.equinox.com/account",
  "https://www.esportafitness.com/Pages/login.aspx",
  "https://www.evernote.com/Settings.action",
  "https://www.experian.com/help/",
  "https://www.expressvpn.com/subscriptions",
  "https://www.factor75.com/about/how-to-cancel-factor-subscription",
  "https://www.figma.com/settings",
  "https://www.fitbit.com/settings/subscription",
  "https://www.fubo.tv/account",
  "https://www.funimation.com/account/",
  "https://www.grubhub.com/account/manage-membership",
  "https://www.harrys.com/account",
  "https://www.headspace.com/subscriptions",
  "https://www.hellofresh.com/about/how-to-cancel-hellofresh-subscription",
  "https://www.homechef.com/account",
  "https://www.hrblock.com/account/",
  "https://www.instacart.com/store/account/instacart-plus",
  "https://www.ipsy.com/glambag/settings",
  "https://www.lafitness.com/Pages/ContactUs.aspx/",
  "https://www.linkedin.com/premium/cancel",
  "https://www.masterclass.com/account/subscription",
  "https://www.match.com/account",
  "https://www.midjourney.com/account",
  "https://www.netflix.com/cancelplan",
  "https://www.notion.so/my-account",
  "https://www.nvidia.com/en-us/account/gfn/",
  "https://www.onepeloton.com/mymembership",
  "https://www.orangetheory.com/en-us/member-portal",
  "https://www.pandora.com/account/settings",
  "https://www.paramountplus.com/account/",
  "https://www.peacocktv.com/account",
  "https://www.philo.com/account",
  "https://www.planetfitness.com/my-account/subscription",
  "https://www.samsclub.com/account",
  "https://www.sho.com/account",
  "https://www.skillshare.com/settings/payments",
  "https://www.sling.com/account",
  "https://www.squarespace.com/account/billing",
  "https://www.starz.com/account",
  "https://www.statefarm.com/customer-care",
  "https://www.stitchfix.com/settings/account",
  "https://www.strava.com/account",
  "https://www.tonal.com/account",
  "https://www.walmart.com/plus/account",
  "https://www.ymca.org/"
]);
export const C260_UNTOUCHED_POLICY_SHA256 = "9f0eaaef33326c1ded55c1e40378b01c1f17a00aab9862a004642ffa81402073";
export const C260_COMPLETION_CAPACITY = Object.freeze({
  ...A6_C249_CAPACITY, schemaVersion: 4, type: "a6-inactive-1502-completion-capacity-policy",
  baselineStarts: 1246, baselineLines: 1246, operatingCeilingBefore: 1417,
  operatingCeiling: 1419, globalCeiling: 1502,
  integrationMaximum: 117, integrationMaximumFinalStarts: 1363,
});
export const C260_COMPLETION_CAPACITY_SHA256 = hashCatalogValueSync(C260_COMPLETION_CAPACITY);
export const C261_COMPLETION_SCHEMA = 12;
export const C261_COMPLETION_DECISION = "AUTHORIZE_EXACT_1248_CANCELLATION_COMPLETION_121";
export const C261_COMPLETION_CAPACITY = Object.freeze({
  ...C260_COMPLETION_CAPACITY, schemaVersion: 5, type: "a6-inactive-1508-wix-last-capacity-policy",
  baselineStarts: 1248, baselineLines: 1248, operatingCeilingBefore: 1419,
  operatingCeiling: 1425, globalCeiling: 1508,
  integrationMaximum: 121, integrationMaximumFinalStarts: 1369, untouchedMaximum: 115, wixMaximum: 6,
});
export const C261_COMPLETION_CAPACITY_SHA256 = hashCatalogValueSync(C261_COMPLETION_CAPACITY);
export const C263_COMPLETION_SCHEMA = 13;
export const C263_COMPLETION_DECISION = "AUTHORIZE_EXACT_1251_CANCELLATION_COMPLETION_118";
export const C263_SETTLED_429_URL = "https://www.beachbodyondemand.com/account";
export const C263_EXCLUDED_429_HOSTS = Object.freeze(["www.beachbodyondemand.com", "shop.bodi.com", "www.bodi.com"]);
export const C263_UNTOUCHED_URLS = Object.freeze(C260_UNTOUCHED_URLS.filter(url => url !== C263_SETTLED_429_URL));
export const C263_COMPLETION_CAPACITY = Object.freeze({
  ...C261_COMPLETION_CAPACITY, schemaVersion: 6, type: "a6-inactive-1508-post429-completion-policy",
  baselineStarts: 1251, baselineLines: 1251, operatingCeilingBefore: 1425,
  integrationMaximum: 118, untouchedMaximum: 112,
});
export const C263_COMPLETION_CAPACITY_SHA256 = hashCatalogValueSync(C263_COMPLETION_CAPACITY);
export const C265_COMPLETION_SCHEMA = 14;
export const C265_COMPLETION_DECISION = "AUTHORIZE_EXACT_1363_CANCELLATION_FINAL_TWO_12";
export const C265_YMCA_URL = "https://www.ymca.org/";
export const C265_COMPLETION_CAPACITY = Object.freeze({
  ...C263_COMPLETION_CAPACITY, schemaVersion: 7, type: "a6-inactive-1514-final-two-completion-policy",
  baselineStarts: 1363, baselineLines: 1363, operatingCeilingBefore: 1425,
  operatingCeiling: 1431, globalCeiling: 1514,
  integrationMaximum: 12, integrationMaximumFinalStarts: 1375, untouchedMaximum: 6,
});
export const C265_COMPLETION_CAPACITY_SHA256 = hashCatalogValueSync(C265_COMPLETION_CAPACITY);
export const C261_WIX_TERMINAL_POLICY = Object.freeze({
  type: "a6-c261-wix-terminal-location", initialUrl: C260_WIX_URL, maximumRetainedLocationBytes: 65536,
  rawLocationStorage: "PRIVATE_LOCAL_NO_GIT_NO_BACKUP_NO_CONSOLE",
});
export const C261_WIX_TERMINAL_POLICY_SHA256 = hashCatalogValueSync(C261_WIX_TERMINAL_POLICY);
export const isCompletionSourceWindow = window => [C260_COMPLETION_SCHEMA, C261_COMPLETION_SCHEMA, C263_COMPLETION_SCHEMA, C265_COMPLETION_SCHEMA].includes(window?.schemaVersion);
export const completionSourceCapacity = window => window?.schemaVersion === C265_COMPLETION_SCHEMA ? C265_COMPLETION_CAPACITY
  : window?.schemaVersion === C263_COMPLETION_SCHEMA ? C263_COMPLETION_CAPACITY
  : window?.schemaVersion === C261_COMPLETION_SCHEMA ? C261_COMPLETION_CAPACITY
  : window?.schemaVersion === C260_COMPLETION_SCHEMA ? C260_COMPLETION_CAPACITY : null;
export const completionOrdinaryUrls = window => window?.schemaVersion === C265_COMPLETION_SCHEMA ? Object.freeze([C265_YMCA_URL])
  : window?.schemaVersion === C263_COMPLETION_SCHEMA ? C263_UNTOUCHED_URLS : C260_UNTOUCHED_URLS;
const fail = () => { throw new TypeError("cancellation completion record binding refused"); };

export function validateCancellationCompletionWindow(value) {
  if (!value || types.isProxy(value) || Object.getPrototypeOf(value) !== Object.prototype) fail();
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Reflect.ownKeys(descriptors).some(key => typeof key !== "string" || !descriptors[key].enumerable
    || !Object.hasOwn(descriptors[key], "value"))) fail();
  const capacity = completionSourceCapacity(value), wixLast = value.schemaVersion !== C260_COMPLETION_SCHEMA;
  if (!capacity) fail();
  const phaseMaxima = Object.freeze({ integration: capacity.integrationMaximum,
    registrationOnePay: 0, registrationPayPal: 0, anchor: 0, scoped: 0, scopedGroups: Object.freeze([0, 0]) });
  const decision = value.schemaVersion === C265_COMPLETION_SCHEMA ? C265_COMPLETION_DECISION
    : value.schemaVersion === C263_COMPLETION_SCHEMA ? C263_COMPLETION_DECISION
    : wixLast ? C261_COMPLETION_DECISION : C260_COMPLETION_DECISION;
  const capacityHash = value.schemaVersion === C265_COMPLETION_SCHEMA ? C265_COMPLETION_CAPACITY_SHA256
    : value.schemaVersion === C263_COMPLETION_SCHEMA ? C263_COMPLETION_CAPACITY_SHA256
    : wixLast ? C261_COMPLETION_CAPACITY_SHA256 : C260_COMPLETION_CAPACITY_SHA256;
  if (value.approvalDecision !== decision || value.capacityPolicySha256 !== capacityHash
    || value.baselineStarts !== capacity.baselineStarts || value.baselineLines !== capacity.baselineLines
    || value.operatingCeilingBefore !== capacity.operatingCeilingBefore
    || value.operatingCeiling !== capacity.operatingCeiling || value.globalCeiling !== capacity.globalCeiling
    || hashCatalogValueSync(value.phaseMaxima) !== hashCatalogValueSync(phaseMaxima)) fail();
  const checked = validateA6RefreshSourceWindow({ ...value, schemaVersion: 8, approvalDecision: A6_C249_SOURCE_DECISION,
    baselineStarts: 1124, baselineLines: 1124, operatingCeilingBefore: 1195, operatingCeiling: 1417, globalCeiling: 1500,
    capacityPolicySha256: A6_C249_CAPACITY_SHA256, phaseMaxima: { ...phaseMaxima, integration: 237 } });
  if (Date.parse(value.expiresAt) - Date.parse(value.effectiveFrom) > 2 * 60 * 60 * 1000) fail();
  return Object.freeze({ ...value, phaseMaxima, refreshPredecessor: checked.refreshPredecessor });
}
