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
  | "done";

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

const BASE_FULL_TAIL: WizardPageMeta[] = [
  { id: "planPreview", title: "Plan Preview", subtitle: "See what your setup unlocked before the first audit.", effort: "Aha" },
  { id: "pass3", title: "Connections & Security", subtitle: "Link accounts, choose your setup, and lock the app down.", effort: "Optional", optional: true },
  { id: "done", title: "All Set!", subtitle: "" },
];

const BASE_QUICK_TAIL: WizardPageMeta[] = [
  { id: "done", title: "All Set!", subtitle: "" },
];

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
  return modules;
}

export function buildWizardFlow(profile: OnboardingProfile | null | undefined, entryMode: WizardEntryMode = "full"): WizardPageMeta[] {
  const base = entryMode === "quick" ? BASE_QUICK_FLOW : BASE_FULL_FLOW;
  const tail = entryMode === "quick" ? BASE_QUICK_TAIL : BASE_FULL_TAIL;
  const modulePages = entryMode === "quick" ? [] : getWizardModules(profile).map((moduleId) => MODULE_PAGES[moduleId]);
  return [...base, ...modulePages, ...tail];
}

export function findWizardPageIndex(flow: WizardPageMeta[], pageId: WizardPageId): number {
  return flow.findIndex((page) => page.id === pageId);
}

export function clampWizardStep(flow: WizardPageMeta[], step: number): number {
  if (!flow.length) return 0;
  return Math.max(0, Math.min(step, flow.length - 1));
}
