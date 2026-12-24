import { formatInterval } from "../../constants.js";
import { localIsoDate } from "../../dateHelpers.js";
import { validateSignedOtaCatalogEnvelope } from "../../ota.js";
import { isCheckFresh } from "../../../../shared/catalogRowFreshness.js";
import { getDecisionRowCheck, getDecisionRowWindowDays, isDecisionSectionRuntimeAuthorized } from "../../../../shared/recordCurrentnessRuntime.js";
export {
  appendRenewalPriceHistoryOnEdit,
  buildPausedRenewal,
  getProjectedRenewalNextDue,
  getRenewalEffectiveAmount,
  getRenewalIntroEndDate,
  isRenewalSkipped,
  isRenewalPaused,
  normalizeRenewalIntervalAmount,
  normalizeRenewalIntervalUnit,
  reanchorRenewal,
  rolloverRenewalForToday,
} from "../../renewalSchedule";
import {
  appendRenewalPriceHistoryOnEdit,
  getProjectedRenewalNextDue,
  isRenewalPaused,
  isRenewalSkipped,
  normalizeRenewalIntervalUnit,
} from "../../renewalSchedule";

import type { Renewal } from "../../../types/index.js";

export const WEEK_OPTIONS = Array.from({ length: 52 }, (_, i) => i + 1);
export const MONTH_OPTIONS = Array.from({ length: 12 }, (_, i) => i + 1);
export const YEAR_OPTIONS = [1, 2, 3];
export const DAY_OPTIONS = Array.from({ length: 90 }, (_, i) => i + 1);

export function setRenewalOptional(
  renewal: Renewal,
  key: "source" | "chargedTo" | "chargedToId" | "chargedToType" | "nextDue" | "category" | "startedAt" | "introEndsAt",
  value: string | undefined | null,
  options?: { allowClear?: boolean }
): Renewal {
  if (value === undefined) return renewal;
  if (value == null || value === "") {
    if (!options?.allowClear) return renewal;
    const next = { ...renewal };
    delete next[key];
    return next;
  }
  return { ...renewal, [key]: value };
}

function cleanOptionalNumber(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const number = Number(String(value).replace(/[$,]/g, ""));
  return Number.isFinite(number) && number >= 0 ? number : undefined;
}

function applyRenewalScheduleExtras(renewal: Renewal, patch): Renewal {
  let next = setRenewalOptional(renewal, "startedAt", patch.startedAt, { allowClear: true });
  next = setRenewalOptional(next, "introEndsAt", patch.introEndsAt, { allowClear: true });

  const introPrice = cleanOptionalNumber(patch.introPrice);
  if (introPrice === undefined) delete (next as Partial<Renewal>).introPrice;
  else next.introPrice = introPrice;

  const introCycles = cleanOptionalNumber(patch.introCycles);
  if (introCycles === undefined) delete (next as Partial<Renewal>).introCycles;
  else next.introCycles = Math.max(0, Math.floor(introCycles));

  if (patch.freeTrial) next.freeTrial = true;
  else delete (next as Partial<Renewal>).freeTrial;

  return next;
}

export function buildRenewalDraft(base: Renewal, patch, fallbackName?: string): Renewal {
  let next: Renewal = {
    ...base,
    name: (patch.name || "").trim() || fallbackName || base.name,
    amount: parseFloat(patch.amount) || 0,
    interval: patch.interval,
    intervalUnit: patch.intervalUnit,
    cadence: formatInterval(patch.interval, patch.intervalUnit),
  };
  next = setRenewalOptional(next, "source", patch.source, { allowClear: true });
  next = setRenewalOptional(next, "chargedTo", patch.chargedTo, { allowClear: true });
  next = setRenewalOptional(next, "chargedToId", patch.chargedToId, { allowClear: true });
  next = setRenewalOptional(next, "chargedToType", patch.chargedToType, { allowClear: true });
  next = setRenewalOptional(next, "nextDue", patch.nextDue, { allowClear: true });
  next = setRenewalOptional(next, "category", patch.category, { allowClear: true });
  next = applyRenewalScheduleExtras(next, patch);
  return appendRenewalPriceHistoryOnEdit(base, next, localIsoDate());
}

export function createRenewalId() {
  return `renewal-${typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;
}

export function buildNewRenewal(form, chargedToLabel: string, renewalId = createRenewalId()): Renewal {
  let next: Renewal = {
    id: renewalId,
    name: form.name.trim(),
    amount: parseFloat(form.amount) || 0,
    interval: Number(form.interval) || 1,
    intervalUnit: form.intervalUnit,
    cadence: formatInterval(Number(form.interval) || 1, form.intervalUnit),
  };
  next = setRenewalOptional(next, "source", form.source);
  next = setRenewalOptional(next, "chargedTo", chargedToLabel);
  next = setRenewalOptional(next, "chargedToId", form.chargedToId);
  next = setRenewalOptional(next, "chargedToType", form.chargedToType);
  next = setRenewalOptional(next, "category", form.category);
  next = setRenewalOptional(next, "nextDue", form.nextDue);
  next = applyRenewalScheduleExtras(next, form);
  return next;
}

export function toGroupedRenewalItem(renewal: Renewal, originalIndex: number | undefined, now: string) {
  const nextDue = getProjectedRenewalNextDue(renewal, now);
  const item = {
    ...renewal,
    ...(originalIndex === undefined ? {} : { originalIndex }),
    isExpired: Boolean(
      normalizeRenewalIntervalUnit(renewal.intervalUnit) === "one-time" &&
        renewal.nextDue &&
        renewal.nextDue < now &&
        !renewal.isCancelled &&
        !isRenewalPaused(renewal, now) &&
        !isRenewalSkipped(renewal, now)
    ),
  };
  if (nextDue) item.nextDue = nextDue;
  else delete item.nextDue;
  return item;
}

export const CANCELLATION_LINKS = {
  "netflix": "https://www.netflix.com/cancelplan",
  "hulu": "https://secure.hulu.com/account",
  "disney+": "https://www.disneyplus.com/account",
  "disney plus": "https://www.disneyplus.com/account",
  "max": "https://auth.max.com/subscription",
  "hbo max": "https://auth.max.com/subscription",
  "hbo": "https://auth.max.com/subscription",
  "peacock": "https://www.peacocktv.com/account",
  "paramount+": "https://www.paramountplus.com/account/",
  "paramount plus": "https://www.paramountplus.com/account/",
  "youtube premium": "https://support.google.com/youtube/answer/6308278",
  "youtube tv": "https://tv.youtube.com/welcome/",
  "youtube music": "https://support.google.com/youtube/answer/6308278",
  "crunchyroll": "https://www.crunchyroll.com/account/subscription",
  "funimation": "https://www.funimation.com/account/",
  "espn+": "https://support.espn.com/hc/en-us/articles/40377550796308-Cancelling-Your-ESPN-Select-or-Unlimited-Subscription",
  "espn plus": "https://support.espn.com/hc/en-us/articles/40377550796308-Cancelling-Your-ESPN-Select-or-Unlimited-Subscription",
  "discovery+": "https://www.discoveryplus.com/account",
  "amc+": "https://www.amcplus.com/account",
  "starz": "https://www.starz.com/account",
  "showtime": "https://www.sho.com/account",
  "britbox": "https://www.britbox.com/account",
  "mubi": "https://mubi.com/account",
  "tubi": "https://tubitv.com/account",
  "sling tv": "https://www.sling.com/account",
  "sling": "https://www.sling.com/account",
  "fubo": "https://www.fubo.tv/account",
  "fubotv": "https://www.fubo.tv/account",
  "philo": "https://www.philo.com/account",
  "dazn": "https://www.dazn.com/account",
  "spotify": "https://support.spotify.com/us/article/cancel-premium/",
  "apple music": "https://apps.apple.com/account/subscriptions",
  "tidal": "https://account.tidal.com/subscription",
  "pandora": "https://www.pandora.com/account/settings",
  "amazon music": "https://www.amazon.com/music/settings",
  "deezer": "https://www.deezer.com/account/subscription",
  "audible": "https://www.audible.com/account/overview",
  "apple tv+": "https://apps.apple.com/account/subscriptions",
  "apple tv": "https://apps.apple.com/account/subscriptions",
  "icloud": "https://apps.apple.com/account/subscriptions",
  "icloud+": "https://apps.apple.com/account/subscriptions",
  "apple one": "https://apps.apple.com/account/subscriptions",
  "apple arcade": "https://apps.apple.com/account/subscriptions",
  "apple fitness": "https://apps.apple.com/account/subscriptions",
  "apple news": "https://apps.apple.com/account/subscriptions",
  "amazon prime": "https://www.amazon.com/mc",
  "prime video": "https://www.amazon.com/mc",
  "prime": "https://www.amazon.com/mc",
  "kindle unlimited": "https://www.amazon.com/kindle-dbs/ku/ku-central",
  "kindle": "https://www.amazon.com/kindle-dbs/ku/ku-central",
  "walmart+": "https://www.walmart.com/plus/account",
  "walmart plus": "https://www.walmart.com/plus/account",
  "costco": "https://customerservice.costco.com/app/answers/answer_view/a_id/1308/~/how-can-i-cancel-my-costco-membership%3F",
  "costco membership": "https://customerservice.costco.com/app/answers/answer_view/a_id/1308/~/how-can-i-cancel-my-costco-membership%3F",
  "sam's club": "https://www.samsclub.com/account",
  "sams club": "https://www.samsclub.com/account",
  "instacart": "https://www.instacart.com/store/account/instacart-plus",
  "instacart+": "https://www.instacart.com/store/account/instacart-plus",
  "doordash": "https://help.doordash.com/consumers/s/article/How-do-I-cancel-my-Dashpass-subscription",
  "dashpass": "https://help.doordash.com/consumers/s/article/How-do-I-cancel-my-Dashpass-subscription",
  "uber one": "https://account.uber.com/membership",
  "uber eats pass": "https://account.uber.com/membership",
  "uber pass": "https://account.uber.com/membership",
  "lyft pink": "https://help.lyft.com/hc/en-us/all/articles/360037342653-Lyft-Pink",
  "lyft": "https://help.lyft.com/hc/en-us/all/articles/360037342653-Lyft-Pink",
  "grubhub": "https://www.grubhub.com/account/manage-membership",
  "grubhub+": "https://www.grubhub.com/account/manage-membership",
  "blue apron": "https://www.blueapron.com/account/details",
  "home chef": "https://www.homechef.com/account",
  "hellofresh": "https://www.hellofresh.com/about/how-to-cancel-hellofresh-subscription",
  "hello fresh": "https://www.hellofresh.com/about/how-to-cancel-hellofresh-subscription",
  "factor": "https://www.factor75.com/about/how-to-cancel-factor-subscription",
  "factor meals": "https://www.factor75.com/about/how-to-cancel-factor-subscription",
  "planet fitness": "https://www.planetfitness.com/my-account/subscription",
  "crunch fitness": "https://members.crunch.com/",
  "crunch": "https://members.crunch.com/",
  "la fitness": "https://www.lafitness.com/Pages/ContactUs.aspx/",
  "esporta": "https://www.esportafitness.com/Pages/login.aspx",
  "equinox": "https://www.equinox.com/account",
  "orangetheory": "https://www.orangetheory.com/en-us/member-portal",
  "strava": "https://www.strava.com/account",
  "alltrails": "https://www.alltrails.com/account",
  "peloton": "https://www.onepeloton.com/mymembership",
  "noom": "https://account.noom.com/",
  "calm": "https://support.calm.com/hc/en-us/articles/115002473607-How-to-Cancel-Your-Subscription-or-Free-Trial",
  "headspace": "https://www.headspace.com/subscriptions",
  "fitbit": "https://www.fitbit.com/settings/subscription",
  "tonal": "https://www.tonal.com/account",
  "beachbody": "https://www.beachbodyondemand.com/account",
  "classpass": "https://help.classpass.com/hc/en-us/articles/204578119-How-do-I-cancel-my-ClassPass-membership",
  "whoop": "https://app.whoop.com/account",
  "ymca": "https://www.ymca.org/",
  "24 hour fitness": "https://www.24hourfitness.com/members/cancel/",
  "lifetime fitness": "https://my.lifetime.life/account.html",
  "adobe": "https://account.adobe.com/plans",
  "adobe creative cloud": "https://account.adobe.com/plans",
  "canva": "https://www.canva.com/settings/billing",
  "microsoft 365": "https://account.microsoft.com/services",
  "microsoft": "https://account.microsoft.com/services",
  "office 365": "https://account.microsoft.com/services",
  "google one": "https://one.google.com/settings",
  "google workspace": "https://workspace.google.com/dashboard",
  "google storage": "https://one.google.com/settings",
  "dropbox": "https://www.dropbox.com/account/plan",
  "notion": "https://www.notion.so/my-account",
  "evernote": "https://www.evernote.com/Settings.action",
  "slack": "https://slack.com/plans",
  "zoom": "https://us02web.zoom.us/account",
  "grammarly": "https://account.grammarly.com/subscription",
  "1password": "https://my.1password.com/settings/billing",
  "dashlane": "https://app.dashlane.com/settings/subscription",
  "figma": "https://www.figma.com/settings",
  "github copilot": "https://github.com/settings/copilot",
  "chatgpt": "https://chat.openai.com/settings/subscription",
  "openai": "https://platform.openai.com/settings/organization/billing",
  "claude": "https://claude.ai/settings",
  "midjourney": "https://www.midjourney.com/account",
  "nordvpn": "https://my.nordaccount.com/dashboard/nordvpn/",
  "expressvpn": "https://www.expressvpn.com/subscriptions",
  "surfshark": "https://my.surfshark.com/subscription",
  "protonvpn": "https://account.protonvpn.com/dashboard",
  "proton": "https://account.proton.me/dashboard",
  "norton": "https://my.norton.com/extspa/subscriptions",
  "malwarebytes": "https://my.malwarebytes.com/account/subscriptions",
  "mcafee": "https://myaccount.mcafee.com/",
  "bitdefender": "https://central.bitdefender.com/",
  "kaspersky": "https://my.kaspersky.com/",
  "experian": "https://www.experian.com/help/",
  "xbox game pass": "https://account.microsoft.com/services",
  "xbox": "https://account.microsoft.com/services",
  "playstation plus": "https://store.playstation.com/en-us/subscriptions",
  "ps plus": "https://store.playstation.com/en-us/subscriptions",
  "playstation": "https://store.playstation.com/en-us/subscriptions",
  "nintendo switch online": "https://ec.nintendo.com/my/membership",
  "nintendo": "https://ec.nintendo.com/my/membership",
  "geforce now": "https://www.nvidia.com/en-us/account/gfn/",
  "wsj": "https://customercenter.wsj.com/manage-subscriptions",
  "wall street journal": "https://customercenter.wsj.com/manage-subscriptions",
  "nytimes": "https://myaccount.nytimes.com/seg/subscription",
  "new york times": "https://myaccount.nytimes.com/seg/subscription",
  "washington post": "https://helpcenter.washingtonpost.com/hc/en-us/articles/360000177571-How-to-cancel-your-digital-only-subscription",
  "wapo": "https://helpcenter.washingtonpost.com/hc/en-us/articles/360000177571-How-to-cancel-your-digital-only-subscription",
  "the athletic": "https://help.nytimes.com/hc/en-us/articles/360003499613",
  "medium": "https://medium.com/me/settings/membership",
  "linkedin": "https://www.linkedin.com/premium/cancel",
  "linkedin premium": "https://www.linkedin.com/premium/cancel",
  "bumble": "https://apps.apple.com/account/subscriptions",
  "tinder": "https://apps.apple.com/account/subscriptions",
  "hinge": "https://help.hinge.co/hc/en-us/articles/36311108859411-Adjusting-or-Canceling-Your-Subscription",
  "match": "https://www.match.com/account",
  "duolingo": "https://www.duolingo.com/settings/subscription",
  "rosetta stone": "https://support.rosettastone.com/cancel-your-subscription/",
  "babbel": "https://support.babbel.com/hc/en-us/articles/205600298-Canceling-a-subscription",
  "masterclass": "https://www.masterclass.com/account/subscription",
  "coursera": "https://www.coursera.org/account-settings",
  "skillshare": "https://www.skillshare.com/settings/payments",
  "chegg": "https://www.chegg.com/my/account",
  "quizlet": "https://quizlet.com/settings",
  "blinkist": "https://support.blinkist.com/en/articles/10033387-how-do-i-cancel-my-subscription-or-free-trial",
  "barkbox": "https://www.barkbox.com/account",
  "bark box": "https://www.barkbox.com/account",
  "dollar shave club": "https://www.dollarshaveclub.com/your-account",
  "harry's": "https://www.harrys.com/account",
  "harrys": "https://www.harrys.com/account",
  "fabfitfun": "https://legal.fabfitfun.com/",
  "birchbox": "https://www.birchbox.com/account",
  "stitch fix": "https://www.stitchfix.com/settings/account",
  "ipsy": "https://www.ipsy.com/glambag/settings",
  "chewy": "https://www.chewy.com/customer-care/autoship",
  "chewy autoship": "https://www.chewy.com/customer-care/autoship",
  "wag": "https://support.wagwalking.com/en_us/what-is-wag-premium-pp-S1ZIz0mQ5",
  "state farm": "https://www.statefarm.com/customer-care",
  "ring": "https://account.ring.com/account/subscription",
  "simplisafe": "https://webapp.simplisafe.com/",
  "apple care+": "https://apps.apple.com/account/subscriptions",
  "apple care": "https://apps.apple.com/account/subscriptions",
  "applecare+": "https://apps.apple.com/account/subscriptions",
  "applecare": "https://apps.apple.com/account/subscriptions",
  "hevy pro": "https://apps.apple.com/account/subscriptions",
  "hevy": "https://apps.apple.com/account/subscriptions",
  "google ai pro": "https://myaccount.google.com/payments-and-subscriptions",
  "google ai": "https://myaccount.google.com/payments-and-subscriptions",
  "gemini advanced": "https://myaccount.google.com/payments-and-subscriptions",
  "gemini": "https://myaccount.google.com/payments-and-subscriptions",
  "siriusxm": "https://care.siriusxm.com/",
  "sirius xm": "https://care.siriusxm.com/",
  "ea play": "https://www.ea.com/ea-play",
  "ea access": "https://www.ea.com/ea-play",
  "electronic arts": "https://www.ea.com/ea-play",
  "turbotax": "https://accounts.intuit.com/",
  "intuit turbotax": "https://accounts.intuit.com/",
  "h&r block": "https://www.hrblock.com/account/",
  "hr block": "https://www.hrblock.com/account/",
  "hrblock": "https://www.hrblock.com/account/",
  "betterhelp": "https://www.betterhelp.com/account",
  "talkspace": "https://help.talkspace.com/hc/en-us/articles/360000287003-Plan-Cancellation-and-Refund-Policy",
  "care.com": "https://www.care.com/about/terms-of-use/",
  "care com": "https://www.care.com/about/terms-of-use/",
  "squarespace": "https://www.squarespace.com/account/billing",
  "webflow": "https://webflow.com/dashboard/account/billing",
  "wix": "https://manage.wix.com/account/billing",
  "shopify": "https://admin.shopify.com/settings/billing",
};

const CANCELLATION_LINKS_PAYLOAD_SCHEMA_VERSION = 1;
const CANCELLATION_LINKS_PAYLOAD_VERSION = "2026-09-11.1";
const CANCELLATION_LINKS_PAYLOAD_GENERATED_AT = "2026-09-11T11:58:29.457Z";
const CANCELLATION_LINKS_MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;

type CancellationLinksMap = Record<string, string>;

interface CancellationLinksPayloadEnvelope {
  schemaVersion: number;
  cancellationLinksVersion: string;
  generatedAt: string;
  payload: {
    CANCELLATION_LINKS: CancellationLinksMap;
  };
}

interface CancellationLinksValidationOptions {
  expectedSchemaVersion?: number;
  maxAgeMs?: number;
  futureSkewMs?: number;
  now?: Date | string | number;
}

function copyCancellationLinks(links: CancellationLinksMap = CANCELLATION_LINKS): CancellationLinksMap {
  return { ...links };
}

// Runtime cancellation links start unavailable. Only the OTA coordinator may
// inject a signed section with exact release-bound record currentness.
// Bundled links remain reference material but never automatic navigation.
let RUNTIME_CANCELLATION_LINKS: CancellationLinksMap = {};

export function getActiveCancellationLinks(): CancellationLinksMap {
  if (!isDecisionSectionRuntimeAuthorized("CANCELLATION_LINKS")) return {};
  // A daily catalog confirms links one by one, so only those still inside their window are offered.
  const windowDays = getDecisionRowWindowDays("CANCELLATION_LINKS");
  return Object.fromEntries(Object.entries(RUNTIME_CANCELLATION_LINKS).filter(([alias]) => {
    const checkedAt = getDecisionRowCheck("CANCELLATION_LINKS", alias);
    return checkedAt === undefined || isCheckFresh("CANCELLATION_LINKS", checkedAt, undefined, windowDays);
  }));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function hasControlCharacters(value: string): boolean {
  return Array.from(value).some((char) => {
    const code = char.charCodeAt(0);
    return code <= 31 || code === 127;
  });
}

function isSafeCancellationUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > 500 || hasControlCharacters(value)) return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

export function isValidCancellationLinksMap(value: unknown): value is CancellationLinksMap {
  if (!isPlainObject(value)) return false;
  const entries = Object.entries(value);
  if (entries.length === 0) return false;
  return entries.every(([key, url]) =>
    key === key.trim() &&
    key.length > 0 &&
    key.length <= 120 &&
    !hasControlCharacters(key) &&
    isSafeCancellationUrl(url)
  );
}

export function getBundledCancellationLinksPayloadEnvelope(): CancellationLinksPayloadEnvelope {
  return {
    schemaVersion: CANCELLATION_LINKS_PAYLOAD_SCHEMA_VERSION,
    cancellationLinksVersion: CANCELLATION_LINKS_PAYLOAD_VERSION,
    generatedAt: CANCELLATION_LINKS_PAYLOAD_GENERATED_AT,
    payload: {
      CANCELLATION_LINKS: copyCancellationLinks(),
    },
  };
}

export function getCancellationLinksFromOtaEnvelope(envelope: unknown): CancellationLinksMap | null {
  if (!isPlainObject(envelope)) return null;
  const directLinks = envelope.CANCELLATION_LINKS;
  if (isPlainObject(directLinks)) return directLinks as CancellationLinksMap;
  const payloadLinks = isPlainObject(envelope.payload) ? envelope.payload.CANCELLATION_LINKS : null;
  return isPlainObject(payloadLinks) ? payloadLinks as CancellationLinksMap : null;
}

export async function validateCancellationLinksOtaEnvelope(
  envelope: unknown,
  options: CancellationLinksValidationOptions = {}
) {
  const signedEnvelope = await validateSignedOtaCatalogEnvelope(envelope, {
    ...options,
    expectedSchemaVersion: Number.isInteger(options.expectedSchemaVersion)
      ? options.expectedSchemaVersion
      : CANCELLATION_LINKS_PAYLOAD_SCHEMA_VERSION,
    maxAgeMs: Number.isFinite(options.maxAgeMs) ? options.maxAgeMs : CANCELLATION_LINKS_MAX_AGE_MS,
  });
  if (!signedEnvelope.valid) return signedEnvelope;
  const links = getCancellationLinksFromOtaEnvelope(envelope);
  if (!isValidCancellationLinksMap(links)) {
    return { valid: false, reason: "invalid_cancellation_links" };
  }
  return {
    valid: true,
    schemaVersion: signedEnvelope.schemaVersion,
    cancellationLinksVersion: signedEnvelope.catalogVersion,
    generatedAt: signedEnvelope.generatedAt,
    count: Object.keys(links).length,
    signed: signedEnvelope.signed,
  };
}

export async function getCancellationLinksWithBundledFallback(
  envelope: unknown,
  options: CancellationLinksValidationOptions = {}
): Promise<CancellationLinksMap> {
  const validation = await validateCancellationLinksOtaEnvelope(envelope, options);
  if (!validation.valid) return {};
  const links = getCancellationLinksFromOtaEnvelope(envelope);
  return isValidCancellationLinksMap(links) ? copyCancellationLinks(links) : {};
}

/**
 * Applies a validated OTA cancellation-links payload to the runtime map.
 * Accepts either a raw links map or a full/partial envelope. Returns true if
 * the runtime map was updated, false if the payload was rejected. The existing
 * fail-closed runtime state is preserved.
 */
export function injectOTACancellationLinks(payload: unknown): boolean {
  const links = isPlainObject(payload) && !("CANCELLATION_LINKS" in payload) && !("payload" in payload)
    ? (payload as CancellationLinksMap)
    : getCancellationLinksFromOtaEnvelope(payload);
  if (!isValidCancellationLinksMap(links)) return false;
  RUNTIME_CANCELLATION_LINKS = copyCancellationLinks(links);
  return true;
}

/** Clears runtime cancellation links (legacy export name retained for compatibility). */
export function resetCancellationLinksToBundled(): void {
  RUNTIME_CANCELLATION_LINKS = {};
}

export interface NegotiableMerchantSummary {
  merchant?: string;
  type?: string;
  tactic?: string;
}

export type RenewalPrimaryActionKind = "cancel-flow";

export interface RenewalPrimaryActionPlan {
  kind: RenewalPrimaryActionKind;
  label: string;
  detail: string;
  tone: "red" | "purple";
  effort: "low" | "medium" | "high";
  outcome: string;
}

const RETENTION_FLOW_TYPES = new Set([
  "Streaming",
  "Meal Kit",
  "Software",
  "Gaming",
  "Dating",
  "Education",
  "Fitness",
  "Gym",
  "News",
  "Pet",
  "Professional",
  "Subscription",
  "VPN",
]);

export function buildRenewalPrimaryActionPlan({
  cancelUrl,
  negotiableMerchant,
  isCancelled,
  isExpired,
  isCardAnnualFee,
}: {
  itemName?: string | null;
  amount?: number | string | null;
  cancelUrl?: string | null;
  negotiableMerchant?: NegotiableMerchantSummary | null;
  isCancelled?: boolean;
  isExpired?: boolean;
  isCardAnnualFee?: boolean;
}): RenewalPrimaryActionPlan | null {
  if (isCancelled || isExpired || isCardAnnualFee) return null;

  const merchantType = negotiableMerchant?.type || "";
  const hasNegotiation = Boolean(negotiableMerchant?.merchant && negotiableMerchant?.tactic);
  const hasCancelFlow = Boolean(cancelUrl);
  if (!hasCancelFlow) return null;

  const isRetentionFlow = hasNegotiation || RETENTION_FLOW_TYPES.has(merchantType);
  const retentionDetail = isRetentionFlow
    ? "Fastest path. Review pause, downgrade, or cancellation options before confirming."
    : "Direct account page. Use this before hunting for support contact details.";
  return {
    kind: "cancel-flow",
    label: isRetentionFlow ? "Review Plan Options" : "Manage Subscription",
    detail: retentionDetail,
    tone: "red",
    effort: "low",
    outcome: isRetentionFlow ? "Stop or reduce the charge with the fewest steps." : "Cancel from the verified account page.",
  };
}

function normalizeCancellationIdentity(value: unknown): string {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, " and ")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/** The day the link offered for this subscription was last checked, or null when none is recorded. */
export function getCancelUrlCheckedAt(itemName: string | undefined): string | null {
  const url = getCancelUrl(itemName);
  if (!url) return null;
  const checks = Object.entries(getActiveCancellationLinks())
    .filter(([, candidate]) => candidate === url)
    .map(([alias]) => getDecisionRowCheck("CANCELLATION_LINKS", alias))
    .filter((checkedAt): checkedAt is string => typeof checkedAt === "string");
  return checks.sort()[0]?.slice(0, 10) ?? null;
}

export function getCancelUrl(itemName: string | undefined): string | null {
  const normalizedInput = normalizeCancellationIdentity(itemName);
  if (!normalizedInput) return null;
  const paddedInput = ` ${normalizedInput} `;
  const matches = new Map<string, number>();

  for (const [key, url] of Object.entries(getActiveCancellationLinks())) {
    if (!url) continue;
    const normalizedKey = normalizeCancellationIdentity(key);
    if (!normalizedKey || !paddedInput.includes(` ${normalizedKey} `)) continue;
    matches.set(url, Math.max(matches.get(url) || 0, normalizedKey.length));
  }
  if (matches.size === 0) return null;
  const ranked = [...matches.entries()].sort((left, right) => right[1] - left[1]);
  const longest = ranked[0]?.[1] || 0;
  const finalists = ranked.filter(([, length]) => length === longest);
  return finalists.length === 1 ? finalists[0]?.[0] ?? null : null;
}
