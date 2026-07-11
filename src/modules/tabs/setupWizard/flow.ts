import type { OnboardingProfile } from "../../../types/index.js";
import { getIntentDefinitions, type WizardModuleId } from "../../onboarding/intents.js";

export type WizardEntryMode = "full" | "quick";

export type WizardPageId =
  | "welcome"
  | "intent"
  | "import"
  | "profile"
  | "pass1"
  | "pass2"
  | "pass3"
  | "debts"
  | "subscriptions"
  | "cards"
  | "safety"
  | "wealth"
  | "planPreview"
  | "trialOffer"
  | "done";

export interface WizardFlowOptions {
  /** Server-confirmed 7-day trial eligibility; the claim page only exists when true. */
  trialEligible?: boolean;
}

export interface WizardPageMeta {
  id: WizardPageId;
  title: string;
  subtitle: string;
  effort?: string;
  optional?: boolean;
  moduleId?: WizardModuleId;
}

const MODULE_PAGES: Record<WizardModuleId, WizardPageMeta> = {
  debts: {
    id: "debts",
    moduleId: "debts",
    title: "Debt Snapshot",
    subtitle: "Add loans, collections, or other balances so payoff math has a place to start.",
    effort: "Optional",
    optional: true,
  },
  subscriptions: {
    id: "subscriptions",
    moduleId: "subscriptions",
    title: "Recurring Costs",
    subtitle: "Add the bills and subscriptions your first audit should watch.",
    effort: "Optional",
    optional: true,
  },
  cards: {
    id: "cards",
    moduleId: "cards",
    title: "Cards",
    subtitle: "Track cards lightly now, then refine rewards and fees later.",
    effort: "Optional",
    optional: true,
  },
  safety: {
    id: "safety",
    moduleId: "safety",
    title: "Safety Targets",
    subtitle: "Set floors, buffers, and savings goals that keep the plan honest.",
    effort: "Optional",
    optional: true,
  },
  wealth: {
    id: "wealth",
    moduleId: "wealth",
    title: "Wealth Targets",
    subtitle: "Add retirement, side income, and larger plans if growth is the focus.",
    effort: "Optional",
    optional: true,
  },
};

const BASE_FULL_FLOW: WizardPageMeta[] = [
  { id: "welcome", title: "Welcome", subtitle: "A quick setup for cleaner audits and calmer money decisions.", effort: "30 sec" },
  { id: "intent", title: "Your Focus", subtitle: "Pick what matters so setup only asks for useful detail.", effort: "30 sec" },
  { id: "import", title: "Import Data", subtitle: "Restore a backup first if you already have one.", effort: "Optional", optional: true },
  { id: "pass1", title: "Essentials", subtitle: "Cash flow plus the household context that shapes your plan.", effort: "Required" },
];

const BASE_QUICK_FLOW: WizardPageMeta[] = [
  { id: "welcome", title: "Welcome", subtitle: "A quick setup for cleaner audits and calmer money decisions.", effort: "30 sec" },
  { id: "intent", title: "Your Focus", subtitle: "Pick the reason you are here before Quick Start.", effort: "30 sec" },
  { id: "pass1", title: "Quick Start", subtitle: "Capture the minimum inputs for a trustworthy first audit. Everything else can wait.", effort: "1 step" },
];

const PLAN_PREVIEW_PAGE: WizardPageMeta = {
  id: "planPreview",
  title: "Plan Preview",
  subtitle: "See what your setup unlocked before the first audit.",
  effort: "Aha",
};

const TRIAL_OFFER_PAGE: WizardPageMeta = {
  id: "trialOffer",
  title: "Start with Pro",
  subtitle: "Seven days of full Pro to power your first audits. No card, no auto-renewal.",
  effort: "Optional",
  optional: true,
};

const CONNECTIONS_PAGE: WizardPageMeta = {
  id: "pass3",
  title: "Connections & Security",
  subtitle: "Link accounts, choose your setup, and lock the app down.",
  effort: "Optional",
  optional: true,
};

const DONE_PAGE: WizardPageMeta = { id: "done", title: "All Set!", subtitle: "" };

const BASE_QUICK_TAIL: WizardPageMeta[] = [DONE_PAGE];

// Canonical module order used when "Complete setup" coverage is on.
const ALL_MODULE_IDS = Object.keys(MODULE_PAGES) as WizardModuleId[];

export function getWizardModules(profile: OnboardingProfile | null | undefined): WizardModuleId[] {
  const modules: WizardModuleId[] = [];
  const seen = new Set<WizardModuleId>();
  for (const definition of getIntentDefinitions(profile)) {
    for (const moduleId of definition.modules) {
      if (seen.has(moduleId)) continue;
      seen.add(moduleId);
      modules.push(moduleId);
    }
  }
  if (profile?.allModules) {
    for (const moduleId of ALL_MODULE_IDS) {
      if (seen.has(moduleId)) continue;
      seen.add(moduleId);
      modules.push(moduleId);
    }
  }
  return modules;
}

export function buildWizardFlow(
  profile: OnboardingProfile | null | undefined,
  entryMode: WizardEntryMode = "full",
  options: WizardFlowOptions = {}
): WizardPageMeta[] {
  const trialPages = options.trialEligible ? [TRIAL_OFFER_PAGE] : [];
  if (entryMode === "quick") {
    // Quick Start stays minimal on data entry, but users who stated real
    // goals still get the plan-preview aha moment before the dashboard.
    // Explore-only users asked for the lightest path; no extra screen —
    // they finish from pass1 and never reach the tail, so the trial offer
    // rides with the preview instead of padding their progress bar.
    const wantsPreview = Boolean(profile?.allModules || profile?.intents?.some((intent) => intent !== "explore"));
    return [...BASE_QUICK_FLOW, ...(wantsPreview ? [PLAN_PREVIEW_PAGE, ...trialPages] : []), ...BASE_QUICK_TAIL];
  }
  const modulePages = getWizardModules(profile).map((moduleId) => MODULE_PAGES[moduleId]);
  return [...BASE_FULL_FLOW, ...modulePages, PLAN_PREVIEW_PAGE, CONNECTIONS_PAGE, ...trialPages, DONE_PAGE];
}

export function findWizardPageIndex(flow: WizardPageMeta[], pageId: WizardPageId): number {
  return flow.findIndex((page) => page.id === pageId);
}

export function clampWizardStep(flow: WizardPageMeta[], step: number): number {
  if (!flow.length) return 0;
  return Math.max(0, Math.min(step, flow.length - 1));
}
