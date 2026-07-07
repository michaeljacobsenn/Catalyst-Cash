import {
  Activity,
  Calendar,
  Cpu,
  CreditCard,
  Database,
  Download,
  Landmark,
  MessageCircle,
  RefreshCw,
  Search,
} from "../../icons.js";
import { PRO_DAILY_CHAT_CAP, PRO_MONTHLY_AUDIT_CAP } from "../../planCatalog.js";

export type ProUnlockGroup = "audit" | "negotiation" | "rewards" | "privacy" | "other";

export const PRO_VALUE_PILLARS = [
  {
    title: "Stay current when money changes",
    detail: `Run up to ${PRO_MONTHLY_AUDIT_CAP} AI audits per month around paydays, new bills, large purchases, or debt moves.`,
    icon: Activity,
  },
  {
    title: "Keep asking without getting stuck",
    detail: `Use ${PRO_DAILY_CHAT_CAP} Ask AI chats per day for follow-ups that need more depth.`,
    icon: MessageCircle,
  },
  {
    title: "Connect the full picture",
    detail: "Link up to 8 institutions and unlock the full ledger, archive, exports, card rankings, and renewal tools.",
    icon: Landmark,
  },
];

export const PRO_UNLOCKS = [
  {
    id: "audit_capacity",
    group: "audit",
    title: "Audit when the numbers change",
    detail: `Run up to ${PRO_MONTHLY_AUDIT_CAP} AI audits per month around paydays, new bills, large purchases, or debt moves.`,
    icon: Activity,
  },
  {
    id: "ask_ai_capacity",
    group: "other",
    title: `${PRO_DAILY_CHAT_CAP} Ask AI chats/day`,
    detail: "Ask follow-up questions while you are still in the decision, not after momentum is gone.",
    icon: MessageCircle,
  },
  {
    id: "advanced_ai_modes",
    group: "audit",
    title: "Advanced AI modes",
    detail: "Use deeper reasoning for expensive, urgent, or ambiguous tradeoffs.",
    icon: Cpu,
  },
  {
    id: "audit_archive",
    group: "privacy",
    title: "Keep the decision trail",
    detail: "Retain the full audit archive and exports behind the moves you choose to make.",
    icon: Database,
  },
  {
    id: "plaid_institutions",
    group: "other",
    title: "8 Plaid institutions",
    detail: "Bring more banks, cards, loans, and cash accounts into one operating view.",
    icon: Landmark,
  },
  {
    id: "ledger_search_export",
    group: "other",
    title: "Full ledger search + export",
    detail: "Find, filter, and export transactions instead of stopping at a short preview.",
    icon: Search,
  },
  {
    id: "rewards_ranking",
    group: "rewards",
    title: "Get the full card strategy",
    detail: "Compare your tracked cards, rewards, welcome bonuses, and value tradeoffs beyond one best pick.",
    icon: CreditCard,
  },
  {
    id: "renewals_assist",
    group: "negotiation",
    title: "Negotiate without giving up a cut",
    detail: "Use retention flows, verified cancel shortcuts, and support scripts. Catalyst does not take a percentage of savings you negotiate.",
    icon: RefreshCw,
  },
  {
    id: "cash_flow_heatmap",
    group: "other",
    title: "Cash-flow heatmap",
    detail: "See when liquidity tightens before a bill, transfer, or paycheck timing gap surprises you.",
    icon: Calendar,
  },
  {
    id: "audit_ledger_exports",
    group: "privacy",
    title: "Audit + ledger exports",
    detail: "Save the evidence behind decisions for review, planning, or your own records.",
    icon: Download,
  },
] as const satisfies readonly {
  id: string;
  group: ProUnlockGroup;
  title: string;
  detail: string;
  icon: typeof Activity;
}[];

export const PAYWALL_CONTEXT = {
  default: {
    eyebrow: "CATALYST CASH PRO",
    title: "Keep more of the value Catalyst identifies",
    body:
      "Pro adds the audit capacity, card strategy, recurring-cost tools, and history needed to keep acting as your money changes.",
    highlight: "Best for people who rely on Catalyst every week, not just occasionally.",
  },
  askai: {
    eyebrow: "ASK AI PRO",
    title: "Get deeper AI when the question is expensive",
    body:
      "Pro raises your Ask AI capacity and unlocks advanced reasoning for harder tradeoffs across cash, debt, renewals, and timing.",
    highlight: "Best if Ask AI is becoming part of your real money workflow.",
  },
  audit: {
    eyebrow: "MONEY AUDIT PRO",
    title: "Rerun the audit when real life changes",
    body:
      "Use deeper reasoning and more monthly audits around paydays, new bills, large moves, and changing obligations.",
    highlight: "Best if you want your weekly system of record to stay current.",
  },
  history: {
    eyebrow: "ARCHIVE PRO",
    title: "Keep the full financial archive",
    body:
      "Pro keeps the complete briefing history so you can validate whether changes are actually improving cash safety, debt pressure, and trend direction.",
    highlight: "Best if you want proof that your decisions are working over time.",
  },
  ledger: {
    eyebrow: "LEDGER PRO",
    title: "Turn transactions into a real operating tool",
    body:
      "Pro unlocks the full ledger: search, filter, export, and cleanup so the details behind the briefing are actually usable.",
    highlight: "Best if raw transaction detail changes your decisions.",
  },
  renewals: {
    eyebrow: "RECURRING COSTS PRO",
    title: "Negotiate bills without giving up a cut",
    body:
      "Use retention flows, verified cancel shortcuts, and support scripts. You act on the result, and Catalyst takes no percentage of what you save.",
    highlight: "Best if subscriptions and repeat charges are a meaningful leak you want to act on quickly.",
  },
  budget: {
    eyebrow: "BUDGET PRO",
    title: "Run a smarter paycheck budget",
    body:
      "Pro layers AI-seeded budgeting, overspend detection, and better archive depth on top of the paycheck workflow.",
    highlight: "Best if you want your budget and briefing to reinforce each other.",
  },
  settings: {
    eyebrow: "PRO PLAN",
    title: "Upgrade only if the extra depth will matter",
    body:
      "Pro is for people who want broader Plaid coverage, deeper AI, and a cleaner long-term record of how their money system is changing.",
    highlight: "Best if Catalyst is already earning a place in your weekly routine.",
  },
  cardwizard: {
    eyebrow: "CARD STRATEGY PRO",
    title: "Get more from the cards you already track",
    body:
      "Compare cards, reward rates, welcome bonuses, and retention tradeoffs beyond one best pick.",
    highlight: "Best if card strategy is part of your actual optimization loop.",
  },
} as const;

export function orderUnlocksForDisplay(featureOrder: unknown) {
  const order = Array.isArray(featureOrder) ? featureOrder.map(item => String(item || "")) : [];
  const groupRank = new Map(order.map((group, index) => [group, index]));
  return [...PRO_UNLOCKS].sort((left, right) => {
    const leftRank = groupRank.has(left.group) ? groupRank.get(left.group) || 0 : Number.MAX_SAFE_INTEGER;
    const rightRank = groupRank.has(right.group) ? groupRank.get(right.group) || 0 : Number.MAX_SAFE_INTEGER;
    if (leftRank !== rightRank) return leftRank - rightRank;
    return PRO_UNLOCKS.findIndex(item => item.id === left.id) - PRO_UNLOCKS.findIndex(item => item.id === right.id);
  });
}
