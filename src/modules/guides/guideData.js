import {
  FREE_AUDIT_LIMIT,
  FREE_CHAT_LIMIT,
  FREE_HISTORY_LIMIT,
  FREE_REWARD_OFFER_LIMIT,
  INSTITUTION_LIMITS,
  PLAN_DISPLAY,
  PRO_DAILY_CHAT_CAP,
  PRO_MONTHLY_AUDIT_CAP,
} from "../planCatalog.js";

export const PLAN_FACTS = {
  free: {
    id: "free",
    label: "Free Plan",
    badge: "Included",
    heroTitle: "A focused weekly money check-in.",
    heroBody:
      "Catalyst Cash helps you answer the weekly money questions that actually change decisions: what can I spend, what bill is next, which card should I use, and what should I fix first?",
    audits: PLAN_DISPLAY.free.audits,
    chats: PLAN_DISPLAY.free.chats,
    models: PLAN_DISPLAY.free.models,
    plaid: PLAN_DISPLAY.free.plaid,
    history: `See last ${FREE_HISTORY_LIMIT}; full archive retained`,
  },
  pro: {
    id: "pro",
    label: "Pro Plan",
    badge: "Unlocked",
    heroTitle: "More checks, more accounts, more context.",
    heroBody:
      "Pro expands the workspace with more connected institutions, more questions, transaction search, and a retained audit archive for trend review.",
    audits: PLAN_DISPLAY.pro.audits,
    chats: PLAN_DISPLAY.pro.chats,
    models: PLAN_DISPLAY.pro.models,
    plaid: PLAN_DISPLAY.pro.plaid,
    history: "500-entry audit archive",
  },
};

export const PRICING_FACTS = {
  guidance:
    "Eligible fresh users can try Pro for 7 days with no card and no auto-renewal. Monthly, annual, and lifetime paid options remain separate; current localized prices and terms are shown in the iOS paywall and Apple confirmation sheet.",
};

export const PAYWALL_FEATURES = [
  { label: "Audits", free: `${FREE_AUDIT_LIMIT} per week`, pro: `${PRO_MONTHLY_AUDIT_CAP} per month`, icon: "📊" },
  { label: "AskAI", free: `${FREE_CHAT_LIMIT} per day`, pro: `${PRO_DAILY_CHAT_CAP} per day`, icon: "💬" },
  { label: "Plaid", free: `${INSTITUTION_LIMITS.free} institution`, pro: `${INSTITUTION_LIMITS.pro} institutions`, icon: "🏦" },
  { label: "History", free: `Latest ${FREE_HISTORY_LIMIT} visible`, pro: "Full archive, up to 500", icon: "📜" },
  { label: "Transactions", free: "Preview", pro: "Search + export", icon: "📒" },
  { label: "Rewards", free: "Best card + offer tracker", pro: "Rankings + full offer wallet", icon: "💳" },
  { label: "Bills", free: "Track bills", pro: "Cancel + negotiation help", icon: "🔁" },
  { label: "Pricing", free: "$0", pro: "Current localized price shown in the iOS paywall", icon: "💵" },
];

export const OVERVIEW_CARDS = [
  {
    title: "Use it before decisions",
    body:
      "Open Catalyst before payday planning, a large purchase, a card payment, or a subscription cleanup. It turns balances, bills, and recent context into a short action list.",
  },
  {
    title: "Start small",
    body:
      "You do not need a perfect setup. A few balances, your main bills, and one audit are enough to make the app useful. Add detail when it helps answer a real question.",
  },
  {
    title: "Come back weekly",
    body:
      "The app is most helpful as a weekly rhythm. Each audit gives you a snapshot; repeated warnings show where to focus.",
  },
];

export const FIRST_ACTION_STEPS = [
  {
    title: "Add your core money picture",
    body:
      "Start with checking, savings, the credit cards you use, and debt that affects monthly cash. Manual entry is fine; Plaid can save time later.",
  },
  {
    title: "Add bills and subscriptions",
    body:
      "Enter rent, loans, insurance, subscriptions, and minimum card payments. Dates matter because timing can matter as much as the total.",
  },
  {
    title: "Set your safety numbers",
    body:
      "Add a checking buffer, emergency floor, weekly spend allowance, and key savings goals. Choose numbers you can actually follow.",
  },
  {
    title: "Run the first audit",
    body:
      "Run an audit once the basics are in. Treat the first result as a baseline; the next one gets sharper after you update what changed.",
  },
];

export const WORKFLOW_STEPS = [
  {
    title: "Refresh what changed",
    body:
      "After payday or bill day, update balances or sync connected accounts. Cleaner inputs make the audit clearer.",
  },
  {
    title: "Read the top warning first",
    body:
      "Start with the status, health score, and first move. If something is urgent, handle that before browsing details.",
  },
  {
    title: "Check cash timing",
    body:
      "Look at upcoming bills, safe-to-spend, and the next few days of cash flow. If the week looks tight, protect the buffer first.",
  },
  {
    title: "Act, then update",
    body:
      "If you pay a card, cancel a subscription, or move cash, update the app. The loop is simple: refresh, read, act, update, compare.",
  },
];

export const DASHBOARD_GUIDE_CARDS = [
  {
    title: "Health score",
    body:
      "A quick read on pressure across cash, debt, utilization, bills, and momentum. Use it as a signal, not a grade.",
  },
  {
    title: "Safe-to-spend",
    body:
      "This starts with available cash, then subtracts bills, debt obligations, and the buffer you want to protect. Check it before flexible spending.",
  },
  {
    title: "Next move",
    body:
      "This is the action that matters most right now: debt, cash protection, bill timing, or a spending pause.",
  },
  {
    title: "Trend",
    body:
      "One audit tells you where you are. Several audits show direction across score, debt, cash, and repeated warnings.",
  },
];

export const TAB_GUIDE_CARDS = [
  {
    title: "Can I spend this?",
    status: "all",
    body:
      "Use Dashboard and Cash Flow. Check safe-to-spend, upcoming bills, and the next few days before you say yes.",
  },
  {
    title: "What should I fix first?",
    status: "all",
    body:
      "Run an audit. It ranks the next move from your current numbers and explains the recommendation.",
  },
  {
    title: "What bill is next?",
    status: "all",
    body:
      "Use Cash Flow and Bills. Track due dates, subscriptions, and recurring charges so you are not surprised.",
  },
  {
    title: "Which card should I use?",
    status: "all",
    body:
      "Use Rewards. Catalyst matches your wallet to categories and merchants, then points you toward the better card.",
  },
  {
    title: "Where did my money go?",
    status: "pro",
    body:
      "Use the transaction tools. Pro can search and export recent activity so you can find charges and patterns.",
  },
  {
    title: "Can I ask a follow-up?",
    status: "all",
    body:
      "Use Ask AI. Ask plain questions tied to a decision: debt order, score changes, or a purchase tradeoff.",
  },
  {
    title: "How do I recover my setup?",
    status: "all",
    body:
      "Use Settings. Turn on passcode, choose backups, create encrypted exports, and manage restore options.",
  },
];

export const FINANCE_LOGIC_CARDS = [
  {
    title: "Cash timing",
    body:
      "A bill is riskier when it lands before payday. Catalyst weighs due dates, paycheck timing, and your buffer before it calls money safe to spend. That is why the same balance can be safe one week and risky the next.",
  },
  {
    title: "Debt cost",
    body:
      "High-interest balances usually get priority because they keep charging you. Extra payments go further when they hit the most expensive debt first. The app still checks cash pressure before suggesting aggressive payoff. Liquidity comes first when bills are close.",
  },
  {
    title: "Credit utilization",
    body:
      "Large card balances can matter even when you pay on time. The app watches balances against limits and flags pressure before it becomes harder to manage. Utilization warnings are about room to breathe, not blame.",
  },
  {
    title: "Recurring drag",
    body:
      "Subscriptions and bills are future claims on your cash. Catalyst treats them as commitments, then helps you decide what to keep, cut, or renegotiate. A small recurring charge can matter if it repeats every month.",
  },
  {
    title: "Progress over time",
    body:
      "Recommendations use recent audits as context. The goal is fewer warnings and better choices week after week.",
  },
];

export const PRIVACY_CARDS = [
  {
    title: "Local-first storage",
    status: "all",
    body:
      "Your setup, balances, bills, and audit history are stored on your device first. Features that need AI or bank syncing may send the minimum needed for that job. You can use the app manually if you do not want to connect a bank.",
  },
  {
    title: "AI data controls",
    status: "all",
    body:
      "Audits and Ask AI use your financial context to answer. Sensitive fields are scrubbed where possible, and AI Data Consent explains what is sent. Ask AI is most useful when the app has current numbers.",
  },
  {
    title: "Privacy Mode",
    status: "all",
    body:
      "When Privacy Mode is on, Ask AI conversations are not saved. The app still uses in-session messages so the current chat can work. Turn it on when you want a private session without saved chat continuity.",
  },
  {
    title: "Bank connections",
    status: "all",
    body:
      "Plaid handles bank linking. Your phone keeps account metadata and balances for the app experience; bank credentials are not stored on the device. Free supports 1 institution. Pro supports up to 8.",
  },
  {
    title: "Backups",
    status: "native",
    body:
      "Auto-Backup defaults to off and requires an App Passcode. You can turn it on in Settings. You can also create manual encrypted exports. Pick a passphrase you can store safely outside the app. Do not store it only in Catalyst.",
  },
  {
    title: "Restore",
    status: "all",
    body:
      "Recovery options live in Settings. Keep recovery keys and passphrases outside the app so a backup can actually help later.",
  },
];

export const FREE_UPGRADE_CARDS = [
  {
    title: "Free is enough to start",
    body:
      `Free includes ${FREE_AUDIT_LIMIT} audits per week, ${FREE_CHAT_LIMIT} Ask AI messages per day, ${INSTITUTION_LIMITS.free} Plaid institution, and visible access to your ${FREE_HISTORY_LIMIT} most recent audits.`,
  },
  {
    title: "Your archive is preserved",
    body:
      `Free users see the latest ${FREE_HISTORY_LIMIT} audits, but the retained archive is kept for upgrade continuity. Upgrade to Pro to access the full retained history.`,
  },
  {
    title: "Reward-offer access",
    body:
      `Eligible Free cohorts can track ${FREE_REWARD_OFFER_LIMIT} current or scheduled reward offer. Existing saved offers remain available and editable; Pro unlocks the full offer wallet. The Rewards tracker shows the allowance that applies to you.`,
  },
  {
    title: "Pro expands the workspace",
    body:
      "Pro adds 30 audits per month, 20 Ask AI messages per day, up to 8 Plaid institutions, transaction search/export, and a 500-entry archive.",
  },
];

export const PRO_PLAYBOOK = [
  {
    title: "Use Pro after money changes",
    body:
      "Run a fresh audit after payday, a large bill, or a big balance change. That is when extra audits are most useful. Use the extra monthly capacity for decisions, not noise.",
  },
  {
    title: "Search before you decide",
    body:
      "Use recent transactions to check subscriptions, spending patterns, and surprise charges before you ask AI for a plan. Better context makes the answer more practical.",
  },
  {
    title: "Use the archive for direction",
    body:
      "The 500-entry archive is for trend reading. Compare the current audit with past ones before deciding whether a habit is working. Look for repeated warnings, improving cash pressure, and debt moving down over time.",
  },
];

export const COMMON_QUESTIONS = [
  {
    question: "Do I need to connect a bank?",
    answer:
      "No. You can enter balances and bills manually. Connecting through Plaid saves time and keeps more numbers current, but manual setup still works.",
  },
  {
    question: "What should I do first after setup?",
    answer:
      "Run an audit, read the first warning, then check safe-to-spend. If the app gives you one clear move, do that before exploring every tool.",
  },
  {
    question: "What changes when I upgrade?",
    answer:
      "Pro raises audits to 30 per month, Ask AI to 20 per day, Plaid to 8 institutions, unlocks transaction search/export, and shows the full retained audit archive up to 500 entries.",
  },
  {
    question: "What happens to Free history?",
    answer:
      `Free shows your ${FREE_HISTORY_LIMIT} most recent audits. The retained archive is still kept up to the app limit, so upgrading can restore access to older retained audits.`,
  },
  {
    question: "Does Privacy Mode erase everything?",
    answer:
      "No. Privacy Mode specifically means Ask AI conversations are not saved. Other app data, like your setup and audit history, still follows the normal storage and backup settings.",
  },
  {
    question: "Which backup option should I use?",
    answer:
      "Start with an App Passcode. Then turn on Auto-Backup in Settings if you want automatic protection. For an offline copy, create a manual encrypted export.",
  },
  {
    question: "Will demo mode affect my real data?",
    answer:
      "No. Demo mode uses sample data so you can explore the app. Your real setup is restored when you leave demo mode.",
  },
  {
    question: "Is this financial advice?",
    answer:
      "No. Catalyst Cash provides educational analysis and decision support. For high-stakes tax, legal, investment, or debt decisions, talk with a qualified professional.",
  },
];

export const GUIDE_BADGES = {
  all: "All plans",
  pro: "Pro unlock",
  split: "Free + Pro differ",
  native: "Native iPhone",
};

export const COMING_SOON_FEATURES = [
  { label: "Net worth projections", icon: "🔮", desc: "Longer-range planning beyond this week's view." },
  { label: "Goal tracking", icon: "🏁", desc: "Milestones for debt payoff, savings, and larger purchases." },
  { label: "Home Screen widgets", icon: "📱", desc: "Key numbers without opening the app." },
];
