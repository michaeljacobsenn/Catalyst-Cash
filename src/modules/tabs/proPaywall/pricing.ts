export type ProPlanKey = "monthly" | "yearly" | "lifetime";
export type IntroEligibilityStatus = "eligible" | "ineligible" | "no_intro_offer" | "unknown";

export interface StoreIntroPriceSnapshot {
  price: number;
  priceString: string;
  cycles: number;
  period: string;
  periodUnit: string;
  periodNumberOfUnits: number | null;
}

export interface StoreProductSnapshot {
  identifier: string;
  title: string;
  price: number;
  priceString: string;
  currencyCode: string;
  subscriptionPeriod: string | null;
  pricePerWeekString: string | null;
  pricePerMonthString: string | null;
  pricePerYearString: string | null;
  productCategory: string | null;
  productType: string | null;
  introPrice: StoreIntroPriceSnapshot | null;
}

export interface ResolvedProPurchaseOption {
  plan: ProPlanKey;
  source: "package" | "store_product";
  purchaseToken: string;
  product: StoreProductSnapshot;
  packageIdentifier?: string | null;
  offeringIdentifier?: string | null;
  introEligibilityStatus: IntroEligibilityStatus;
}

export interface StoreDuration {
  count: number;
  unit: "day" | "week" | "month" | "year";
  label: string;
}

export interface ProPlanPresentation {
  plan: ProPlanKey;
  option: ResolvedProPurchaseOption;
  shortName: string;
  note: string;
  purchaseSummary: string;
  selectedMeta: string;
  priceString: string;
  selectedPrice: string;
  periodLabel: string;
  monthlyEquivalent: string | null;
  savingsLabel: string | null;
  comparisonLabel: string | null;
  introLabel: string | null;
  cta: string;
  legal: string;
}

export interface ProPricingPresentation {
  plans: ProPlanPresentation[];
  byPlan: Partial<Record<ProPlanKey, ProPlanPresentation>>;
  annualProofPrice: { amount: number; currencyCode: "USD" } | null;
}

const PLAN_ORDER: ProPlanKey[] = ["monthly", "yearly", "lifetime"];
const PERIOD_PATTERN = /^P(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+)W)?(?:(\d+)D)?$/;

const PLAN_COPY: Record<ProPlanKey, {
  shortName: string;
  note: string;
  purchaseSummary: string;
  selectedMeta: string;
}> = {
  monthly: {
    shortName: "Monthly",
    note: "Best when you want full Pro for a single month without an annual commitment.",
    purchaseSummary: "Full Pro with flexible monthly renewal: more AI capacity, deeper reasoning, full archive, and broader account coverage.",
    selectedMeta: "Flexible access · cancel anytime",
  },
  yearly: {
    shortName: "Annual",
    note: "Best when you expect Catalyst to become part of your weekly routine across a full annual cycle.",
    purchaseSummary: "Keep Pro active for a full annual cycle so audits, Ask AI, and history stay continuous.",
    selectedMeta: "Annual access",
  },
  lifetime: {
    shortName: "Lifetime",
    note: "Best if Catalyst becomes your long-term finance system. Pay once for every current Pro feature with no subscription renewal.",
    purchaseSummary: "Pay once for every current Pro feature, then keep the same premium workflow without subscription renewal decisions.",
    selectedMeta: "Pay once · no subscription renewal",
  },
};

function pluralize(unit: StoreDuration["unit"], count: number) {
  return count === 1 ? unit : `${unit}s`;
}

export function parseStoreDuration(value: unknown): StoreDuration | null {
  const match = PERIOD_PATTERN.exec(String(value || "").trim().toUpperCase());
  if (!match) return null;
  const entries = [
    { count: Number(match[1] || 0), unit: "year" as const },
    { count: Number(match[2] || 0), unit: "month" as const },
    { count: Number(match[3] || 0), unit: "week" as const },
    { count: Number(match[4] || 0), unit: "day" as const },
  ].filter(entry => entry.count > 0);
  const entry = entries[0];
  if (entries.length !== 1 || !entry || !Number.isInteger(entry.count)) return null;
  const { count, unit } = entry;
  return { count, unit, label: `${count} ${pluralize(unit, count)}` };
}

export function formatIntroDuration(period: unknown, cycles: unknown): StoreDuration | null {
  const duration = parseStoreDuration(period);
  const normalizedCycles = Number(cycles);
  if (!duration || !Number.isInteger(normalizedCycles) || normalizedCycles < 1) return null;
  const count = duration.count * normalizedCycles;
  return { count, unit: duration.unit, label: `${count} ${pluralize(duration.unit, count)}` };
}

function formatBillingPeriod(duration: StoreDuration) {
  return duration.count === 1 ? `per ${duration.unit}` : `every ${duration.label}`;
}

function formatSelectedPrice(priceString: string, duration: StoreDuration) {
  if (duration.count !== 1) return `${priceString} / ${duration.label}`;
  const suffix = duration.unit === "year" ? "yr" : duration.unit === "month" ? "mo" : duration.unit === "week" ? "wk" : "day";
  return `${priceString}/${suffix}`;
}

function formatCurrency(amount: number, currencyCode: string, locale?: string) {
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: currencyCode,
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(amount);
}

function hasCompleteProduct(option: ResolvedProPurchaseOption) {
  const product = option?.product;
  if (!product?.identifier || !product.title || !product.priceString || !product.currencyCode) return false;
  if (!Number.isFinite(product.price) || product.price < 0) return false;
  if (option.plan === "lifetime") {
    return product.productType === "NON_CONSUMABLE" || product.productCategory === "NON_SUBSCRIPTION";
  }
  const duration = parseStoreDuration(product.subscriptionPeriod);
  const expectedDuration = option.plan === "monthly" ? { count: 1, unit: "month" } : { count: 1, unit: "year" };
  const isSubscription = product.productType === "AUTO_RENEWABLE_SUBSCRIPTION" || product.productCategory === "SUBSCRIPTION";
  return isSubscription && duration?.count === expectedDuration.count && duration.unit === expectedDuration.unit;
}

function resolveIntro(option: ResolvedProPurchaseOption) {
  const introPrice = option.product.introPrice;
  if (option.introEligibilityStatus !== "eligible" || !introPrice) return null;
  const duration = formatIntroDuration(introPrice.period, introPrice.cycles);
  if (!duration || !introPrice.priceString || !Number.isFinite(introPrice.price) || introPrice.price < 0) return null;
  return { introPrice, duration, isFree: introPrice.price === 0 };
}

function buildSubscriptionPresentation(option: ResolvedProPurchaseOption, derived: {
  monthlyEquivalent: string | null;
  savingsLabel: string | null;
}) {
  const product = option.product;
  const duration = parseStoreDuration(product.subscriptionPeriod);
  if (!duration) return null;
  const copy = PLAN_COPY[option.plan];
  const billingPeriod = formatBillingPeriod(duration);
  const intro = resolveIntro(option);
  let introLabel: string | null = null;
  let cta = `Subscribe for ${product.priceString} ${billingPeriod}`;
  let legal = `${product.title} is ${product.priceString} ${billingPeriod}. Payment is charged to your Apple ID. Subscription auto-renews at ${product.priceString} ${billingPeriod} unless cancelled at least 24 hours before the end of the current period.`;
  let selectedMeta = copy.selectedMeta;

  if (intro?.isFree) {
    introLabel = `${intro.duration.label} free trial`;
    cta = `Start ${intro.duration.label} Free Trial, then ${product.priceString}/${duration.unit}`;
    legal = `${product.title} includes ${intro.duration.label} free, then renews at ${product.priceString} ${billingPeriod}. Payment is charged to your Apple ID after the free trial. Subscription auto-renews unless cancelled at least 24 hours before the end of the trial or current period.`;
    selectedMeta = `${intro.duration.label} free · then ${product.priceString}/${duration.unit}`;
  } else if (intro) {
    introLabel = `${intro.introPrice.priceString} for ${intro.duration.label}`;
    cta = `Start for ${intro.introPrice.priceString} for ${intro.duration.label}, then ${product.priceString}/${duration.unit}`;
    legal = `${product.title} is ${intro.introPrice.priceString} for ${intro.duration.label}, then renews at ${product.priceString} ${billingPeriod}. Payment is charged to your Apple ID. Subscription auto-renews unless cancelled at least 24 hours before the end of the current period.`;
    selectedMeta = `${intro.introPrice.priceString} for ${intro.duration.label} · then ${product.priceString}/${duration.unit}`;
  }

  return {
    plan: option.plan,
    option,
    ...copy,
    selectedMeta,
    priceString: product.priceString,
    selectedPrice: formatSelectedPrice(product.priceString, duration),
    periodLabel: billingPeriod,
    monthlyEquivalent: derived.monthlyEquivalent,
    savingsLabel: derived.savingsLabel,
    comparisonLabel: null,
    introLabel,
    cta,
    legal,
  } satisfies ProPlanPresentation;
}

function buildLifetimePresentation(option: ResolvedProPurchaseOption, comparisonLabel: string | null) {
  const product = option.product;
  const copy = PLAN_COPY.lifetime;
  return {
    plan: "lifetime",
    option,
    ...copy,
    priceString: product.priceString,
    selectedPrice: product.priceString,
    periodLabel: "one-time purchase",
    monthlyEquivalent: null,
    savingsLabel: null,
    comparisonLabel,
    introLabel: null,
    cta: `Unlock Lifetime Pro for ${product.priceString}`,
    legal: `${product.title} is a one-time purchase of ${product.priceString}. Payment is charged to your Apple ID and does not auto-renew.`,
  } satisfies ProPlanPresentation;
}

export function buildProPricingPresentation(options: ResolvedProPurchaseOption[], locale?: string): ProPricingPresentation {
  const completeOptions = options.filter(hasCompleteProduct);
  const optionByPlan = new Map(completeOptions.map(option => [option.plan, option]));
  const monthly = optionByPlan.get("monthly");
  const yearly = optionByPlan.get("yearly");
  const lifetime = optionByPlan.get("lifetime");
  const sameMonthlyAnnualCurrency = Boolean(monthly && yearly && monthly.product.currencyCode === yearly.product.currencyCode);
  const annualSavings = sameMonthlyAnnualCurrency && monthly && yearly
    ? monthly.product.price * 12 - yearly.product.price
    : 0;
  const savingsLabel = annualSavings > 0 && yearly
    ? `Save ${formatCurrency(annualSavings, yearly.product.currencyCode, locale)}/yr vs monthly`
    : null;
  const sameMonthlyLifetimeCurrency = Boolean(monthly && lifetime && monthly.product.currencyCode === lifetime.product.currencyCode);
  const lifetimeMonths = sameMonthlyLifetimeCurrency && monthly && lifetime && monthly.product.price > 0
    ? Math.round(lifetime.product.price / monthly.product.price)
    : 0;
  const lifetimeComparison = lifetimeMonths > 0 ? `≈ ${lifetimeMonths} months of monthly` : null;

  const presentations: ProPlanPresentation[] = [];
  for (const option of completeOptions) {
    if (option.plan === "lifetime") {
      presentations.push(buildLifetimePresentation(option, lifetimeComparison));
      continue;
    }
    const presentation = buildSubscriptionPresentation(option, {
      monthlyEquivalent: option.plan === "yearly" && option.product.pricePerMonthString
        ? `≈ ${option.product.pricePerMonthString}/month`
        : null,
      savingsLabel: option.plan === "yearly" ? savingsLabel : null,
    });
    if (presentation) presentations.push(presentation);
  }
  const byPlan = Object.fromEntries(presentations.map(presentation => [presentation.plan, presentation])) as Partial<Record<ProPlanKey, ProPlanPresentation>>;
  const orderedPlans = PLAN_ORDER.flatMap(plan => byPlan[plan] ? [byPlan[plan] as ProPlanPresentation] : []);
  const annualProofPrice = yearly?.product.currencyCode === "USD"
    ? { amount: yearly.product.price, currencyCode: "USD" as const }
    : null;

  return { plans: orderedPlans, byPlan, annualProofPrice };
}
