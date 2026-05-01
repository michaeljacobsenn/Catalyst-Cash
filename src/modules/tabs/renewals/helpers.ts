import { formatInterval } from "../../constants.js";
export {
  getProjectedRenewalNextDue,
  normalizeRenewalIntervalAmount,
  normalizeRenewalIntervalUnit,
  rolloverRenewalForToday,
} from "../../renewalSchedule";
import { getProjectedRenewalNextDue, normalizeRenewalIntervalUnit } from "../../renewalSchedule";

import type { Renewal } from "../../../types/index.js";

export const WEEK_OPTIONS = Array.from({ length: 52 }, (_, i) => i + 1);
export const MONTH_OPTIONS = Array.from({ length: 12 }, (_, i) => i + 1);
export const YEAR_OPTIONS = [1, 2, 3];
export const DAY_OPTIONS = Array.from({ length: 90 }, (_, i) => i + 1);

export function setRenewalOptional(
  renewal: Renewal,
  key: "source" | "chargedTo" | "chargedToId" | "chargedToType" | "nextDue" | "category",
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
  return next;
}

export function buildNewRenewal(form, chargedToLabel: string): Renewal {
  let next: Renewal = {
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
  return next;
}

export function toGroupedRenewalItem(renewal: Renewal, originalIndex: number, now: string) {
  const nextDue = getProjectedRenewalNextDue(renewal, now);
  const item = {
    ...renewal,
    originalIndex,
    isExpired: Boolean(
      normalizeRenewalIntervalUnit(renewal.intervalUnit) === "one-time" &&
        renewal.nextDue &&
        renewal.nextDue < now &&
        !renewal.isCancelled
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
  "youtube premium": "https://www.youtube.com/paid_memberships",
  "youtube tv": "https://tv.youtube.com/welcome/",
  "youtube music": "https://www.youtube.com/paid_memberships",
  "crunchyroll": "https://www.crunchyroll.com/account/subscription",
  "funimation": "https://www.funimation.com/account/",
  "espn+": "https://plus.espn.com/account",
  "espn plus": "https://plus.espn.com/account",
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
  "spotify": "https://www.spotify.com/us/account/subscription/",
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
  "costco": "https://www.costco.com/AccountInformationView",
  "costco membership": "https://www.costco.com/AccountInformationView",
  "sam's club": "https://www.samsclub.com/account",
  "sams club": "https://www.samsclub.com/account",
  "instacart": "https://www.instacart.com/store/account/instacart-plus",
  "instacart+": "https://www.instacart.com/store/account/instacart-plus",
  "doordash": "https://www.doordash.com/consumer/membership/",
  "dashpass": "https://www.doordash.com/consumer/membership/",
  "uber one": "https://account.uber.com/membership",
  "uber eats pass": "https://account.uber.com/membership",
  "uber pass": "https://account.uber.com/membership",
  "lyft pink": "https://www.lyft.com/rider/pink",
  "lyft": "https://www.lyft.com/rider/pink",
  "grubhub": "https://www.grubhub.com/account/manage-membership",
  "grubhub+": "https://www.grubhub.com/account/manage-membership",
  "blue apron": "https://www.blueapron.com/account/details",
  "home chef": "https://www.homechef.com/account",
  "hellofresh": "https://www.hellofresh.com/my-account",
  "hello fresh": "https://www.hellofresh.com/my-account",
  "factor": "https://www.factor75.com/account",
  "factor meals": "https://www.factor75.com/account",
  "planet fitness": "https://www.planetfitness.com/my-account/subscription",
  "crunch fitness": "https://members.crunch.com/",
  "crunch": "https://members.crunch.com/",
  "la fitness": "https://www.lafitness.com/Pages/login.aspx",
  "esporta": "https://www.esportafitness.com/Pages/login.aspx",
  "equinox": "https://www.equinox.com/account",
  "orangetheory": "https://www.orangetheory.com/en-us/member-portal",
  "strava": "https://www.strava.com/account",
  "alltrails": "https://www.alltrails.com/account",
  "peloton": "https://www.onepeloton.com/account",
  "noom": "https://account.noom.com/",
  "calm": "https://www.calm.com/account",
  "headspace": "https://www.headspace.com/subscriptions",
  "fitbit": "https://www.fitbit.com/settings/subscription",
  "tonal": "https://www.tonal.com/account",
  "beachbody": "https://www.beachbodyondemand.com/account",
  "classpass": "https://classpass.com/account/membership",
  "whoop": "https://app.whoop.com/account",
  "ymca": "https://www.ymca.org/",
  "24 hour fitness": "https://www.24hourfitness.com/myaccount/",
  "lifetime fitness": "https://my.lifetime.life/account",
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
  "mcafee": "https://www.mcafee.com/myaccount",
  "bitdefender": "https://central.bitdefender.com/",
  "kaspersky": "https://my.kaspersky.com/",
  "experian": "https://www.experian.com/consumer/account",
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
  "washington post": "https://subscribe.washingtonpost.com/profile/#/profile/subscriptions",
  "wapo": "https://subscribe.washingtonpost.com/profile/#/profile/subscriptions",
  "the athletic": "https://theathletic.com/settings/subscription/",
  "medium": "https://medium.com/me/settings/membership",
  "linkedin": "https://www.linkedin.com/premium/cancel",
  "linkedin premium": "https://www.linkedin.com/premium/cancel",
  "bumble": "https://apps.apple.com/account/subscriptions",
  "tinder": "https://apps.apple.com/account/subscriptions",
  "hinge": "https://hingeapp.zendesk.com/hc/en-us/articles/360012065853",
  "match": "https://www.match.com/account",
  "duolingo": "https://www.duolingo.com/settings/subscription",
  "rosetta stone": "https://www.rosettastone.com/account",
  "babbel": "https://www.babbel.com/account",
  "masterclass": "https://www.masterclass.com/account/subscription",
  "coursera": "https://www.coursera.org/account-settings",
  "skillshare": "https://www.skillshare.com/settings/payments",
  "chegg": "https://www.chegg.com/my/account",
  "quizlet": "https://quizlet.com/settings",
  "blinkist": "https://www.blinkist.com/en/settings/subscription",
  "barkbox": "https://www.barkbox.com/account",
  "bark box": "https://www.barkbox.com/account",
  "dollar shave club": "https://www.dollarshaveclub.com/your-account",
  "harry's": "https://www.harrys.com/account",
  "harrys": "https://www.harrys.com/account",
  "fabfitfun": "https://www.fabfitfun.com/account",
  "birchbox": "https://www.birchbox.com/account",
  "stitch fix": "https://www.stitchfix.com/settings/account",
  "ipsy": "https://www.ipsy.com/glambag/settings",
  "chewy": "https://www.chewy.com/app/account/autoship",
  "chewy autoship": "https://www.chewy.com/app/account/autoship",
  "wag": "https://wagwalking.com/account",
  "state farm": "https://www.statefarm.com/customer-care",
  "ring": "https://account.ring.com/account/subscription",
  "simplisafe": "https://webapp.simplisafe.com/new/#/account",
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
  "talkspace": "https://www.talkspace.com/account",
  "care.com": "https://www.care.com/account",
  "care com": "https://www.care.com/account",
  "squarespace": "https://www.squarespace.com/account/billing",
  "webflow": "https://webflow.com/dashboard/account/billing",
  "wix": "https://manage.wix.com/account/billing",
  "shopify": "https://admin.shopify.com/settings/billing",
};

export interface NegotiableMerchantSummary {
  merchant?: string;
  type?: string;
  tactic?: string;
}

export type RenewalPrimaryActionKind = "cancel-flow" | "negotiation-script" | "support-script";

export interface RenewalPrimaryActionPlan {
  kind: RenewalPrimaryActionKind;
  label: string;
  detail: string;
  tone: "red" | "purple";
  effort: "low" | "medium" | "high";
  outcome: string;
}

const NEGOTIATION_FIRST_TYPES = new Set(["ISP", "Cable", "Cellular", "Insurance", "Security", "Credit"]);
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

const SUPPORT_PLAYBOOKS: Array<{ match: RegExp; detail: string; outcome: string; effort: "low" | "medium" }> = [
  {
    match: /(insurance|geico|progressive|allstate|state farm|liberty mutual|travelers|farmers|nationwide)/i,
    detail: "Ask for a re-rate using current mileage, bundling, deductible, autopay, and loyalty discounts before cancelling.",
    outcome: "Lower the policy cost without creating a coverage gap.",
    effort: "medium",
  },
  {
    match: /(internet|spectrum|xfinity|comcast|verizon|fios|optimum|cox|at&t|att|tmobile|t-mobile|phone|wireless)/i,
    detail: "Ask retention for the best current plan, autopay discount, and a no-contract loyalty rate before switching.",
    outcome: "Reduce the bill while keeping service uninterrupted.",
    effort: "medium",
  },
  {
    match: /(gym|fitness|membership|club|studio|yoga|pilates|boxing)/i,
    detail: "Ask for cancellation, freeze, or downgrade terms in writing before the next billing date.",
    outcome: "Stop or pause the charge with written confirmation.",
    effort: "low",
  },
  {
    match: /(storage|cloud|backup|domain|hosting|software|app|subscription|pro|plus|premium)/i,
    detail: "Ask support to cancel auto-renewal, confirm the effective date, and identify any cheaper annual or downgrade option.",
    outcome: "Avoid renewal surprises or move to a lower plan.",
    effort: "low",
  },
];

function getSupportPlaybook(itemName = "", monthlyAmount = 0) {
  const name = String(itemName || "");
  const matched = SUPPORT_PLAYBOOKS.find((playbook) => playbook.match.test(name));
  if (matched) return matched;
  if (monthlyAmount >= 75) {
    return {
      detail: "Ask for retention pricing, a downgrade path, and written confirmation before cancelling or renewing.",
      outcome: "Find savings before making a high-value billing decision.",
      effort: "medium" as const,
    };
  }
  return {
    detail: "No verified online cancel flow is known. Send a concise support message asking to cancel or downgrade before the next billing date.",
    outcome: "Ask support to cancel, downgrade, or confirm next steps in writing.",
    effort: "low" as const,
  };
}

export function buildRenewalPrimaryActionPlan({
  itemName,
  amount = 0,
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

  const monthlyAmount = Number(amount) || 0;
  const merchantType = negotiableMerchant?.type || "";
  const hasNegotiation = Boolean(negotiableMerchant?.merchant && negotiableMerchant?.tactic);
  const hasCancelFlow = Boolean(cancelUrl);
  if (!hasNegotiation && !hasCancelFlow && monthlyAmount < 20) return null;

  const shouldNegotiateFirst =
    hasNegotiation &&
    (!hasCancelFlow || NEGOTIATION_FIRST_TYPES.has(merchantType) || monthlyAmount >= 75);

  if (shouldNegotiateFirst) {
    const highValue = monthlyAmount >= 75 || NEGOTIATION_FIRST_TYPES.has(merchantType);
    return {
      kind: "negotiation-script",
      label: "Negotiate first",
      detail: highValue
        ? "Highest expected savings. Ask retention for a lower plan, loyalty rate, and no contract extension."
        : "Best next move before cancelling because this merchant commonly offers retention options.",
      tone: "purple",
      effort: "medium",
      outcome: highValue ? "Lower monthly cost without losing service." : "Find a pause, downgrade, or retention offer.",
    };
  }

  if (hasCancelFlow) {
    const isRetentionFlow = RETENTION_FLOW_TYPES.has(merchantType);
    const retentionDetail = isRetentionFlow
      ? "Fastest path. Review pause, downgrade, or retention offers before confirming."
      : "Direct account page. Use this before hunting for support contact details.";
    return {
      kind: "cancel-flow",
      label: hasNegotiation ? "Open retention flow" : "Open cancel flow",
      detail: retentionDetail,
      tone: "red",
      effort: "low",
      outcome: isRetentionFlow ? "Stop or reduce the charge with the fewest steps." : "Cancel from the verified account page.",
    };
  }

  const supportPlaybook = getSupportPlaybook(itemName || negotiableMerchant?.merchant || "", monthlyAmount);
  return {
    kind: hasNegotiation ? "negotiation-script" : "support-script",
    label: hasNegotiation ? "Get script" : "Draft support message",
    detail: hasNegotiation
      ? "Best available action because no verified online cancel link is known."
      : supportPlaybook.detail,
    tone: "purple",
    effort: hasNegotiation ? "medium" : supportPlaybook.effort,
    outcome: hasNegotiation ? "Use the merchant-specific tactic." : supportPlaybook.outcome,
  };
}

function getDistance(a: string, b: string): number {
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  const matrix = Array(b.length + 1).fill(null).map(() => Array(a.length + 1).fill(null));
  const firstRow = matrix[0];
  if (!firstRow) return Math.max(a.length, b.length);
  for (let i = 0; i <= a.length; i += 1) firstRow[i] = i;
  for (let j = 0; j <= b.length; j += 1) {
    const row = matrix[j];
    if (row) row[0] = j;
  }
  for (let j = 1; j <= b.length; j += 1) {
    for (let i = 1; i <= a.length; i += 1) {
      const ind = a[i - 1] === b[j - 1] ? 0 : 1;
      const currentRow = matrix[j];
      const previousRow = matrix[j - 1];
      if (!currentRow || !previousRow) continue;
      currentRow[i] = Math.min(
        (currentRow[i - 1] ?? 0) + 1,
        (previousRow[i] ?? 0) + 1,
        (previousRow[i - 1] ?? 0) + ind
      );
    }
  }
  return matrix[b.length]?.[a.length] ?? Math.max(a.length, b.length);
}

export function getCancelUrl(itemName: string | undefined): string | null {
  const nameLower = (itemName || "").toLowerCase().trim();
  if (!nameLower) return null;
  if (CANCELLATION_LINKS[nameLower]) return CANCELLATION_LINKS[nameLower];

  const normalizedInput = nameLower.replace(/[^a-z0-9]/g, "");

  for (const key of Object.keys(CANCELLATION_LINKS)) {
    const normalizedKey = key.replace(/[^a-z0-9]/g, "");
    if (normalizedInput.includes(normalizedKey) || normalizedKey.includes(normalizedInput)) {
      return CANCELLATION_LINKS[key];
    }
    if (normalizedInput.length >= 4 && normalizedKey.length >= 4) {
      const allowedTypos = Math.floor(Math.max(normalizedInput.length, normalizedKey.length) / 5) || 1;
      if (getDistance(normalizedInput, normalizedKey) <= allowedTypos) {
        return CANCELLATION_LINKS[key];
      }
    }
  }

  return null;
}
