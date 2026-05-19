import {
  FREE_AUDIT_LIMIT,
  FREE_CHAT_LIMIT,
  IAP_PRICING,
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
    heroTitle: "A simple weekly money check-in.",
    heroBody:
      "Catalyst Cash helps you answer the money questions that come up every week: what can I spend, what bill is next, which card should I use, and what should I fix first?",
    audits: PLAN_DISPLAY.free.audits,
    chats: PLAN_DISPLAY.free.chats,
    models: PLAN_DISPLAY.free.models,
    plaid: PLAN_DISPLAY.free.plaid,
    history: "See last 12; full archive retained",
  },
  pro: {
    id: "pro",
    label: "Pro Plan",
    badge: "Unlocked",
    heroTitle: "More checks, more accounts, more context.",
    heroBody:
      "Pro is for people who want a broader view of their money. Connect more institutions, ask more questions, search recent transactions, and keep a 500-entry audit archive. Use it when one weekly check is not enough each month.",
    audits: PLAN_DISPLAY.pro.audits,
    chats: PLAN_DISPLAY.pro.chats,
    models: PLAN_DISPLAY.pro.models,
    plaid: PLAN_DISPLAY.pro.plaid,
    history: "500-entry audit archive",
  },
};

export const PRICING_FACTS = {
  monthly: `${IAP_PRICING.monthly.price}/mo`,
  yearly: `${IAP_PRICING.yearly.price}/yr`,
  yearlyPerMonth: `${IAP_PRICING.yearly.perMonth}/mo effective`,
  yearlySavings: IAP_PRICING.yearly.savings,
  trial: IAP_PRICING.yearly.trial,
  lifetime: `${IAP_PRICING.lifetime.price} once`,
  lifetimeSavings: IAP_PRICING.lifetime.savings,
};

export const PAYWALL_FEATURES = [
  { label: "AI Audits", free: `${FREE_AUDIT_LIMIT} / week`, pro: `${PRO_MONTHLY_AUDIT_CAP} / month`, icon: "📊" },
  { label: "Ask AI", free: `${FREE_CHAT_LIMIT} / day`, pro: `${PRO_DAILY_CHAT_CAP} / day`, icon: "💬" },
  { label: "Plaid", free: `${INSTITUTION_LIMITS.free} institution`, pro: `${INSTITUTION_LIMITS.pro} institutions`, icon: "🏦" },
  { label: "Audit History", free: "See last 12; archive retained", pro: "Full retained archive, up to 500", icon: "📜" },
  { label: "Transactions", free: "Small preview", pro: "Up to about 395 with search + export", icon: "📒" },
  { label: "Rewards", free: "Best card pick", pro: "Ranking stack + bonus tracking", icon: "💳" },
  { label: "Bills", free: "Track bills", pro: "Cancel, negotiate, and email scripts", icon: "🔁" },
  { label: "Pricing", free: "$0", pro: `${PRICING_FACTS.monthly} / ${PRICING_FACTS.yearly} / ${PRICING_FACTS.lifetime}`, icon: "💵" },
];

export const OVERVIEW_CARDS = [
  {
    title: "Use it before decisions",
    body:
      "Open Catalyst before payday planning, a large purchase, a card payment, or a subscription cleanup. It turns your balances, bills, and recent context into a short action list. The goal is not to track every penny. The goal is to know what matters next and what can wait.",
  },
  {
    title: "Start small",
    body:
      "You do not need a perfect setup. A few balances, your main bills, and one audit are enough to make the dashboard useful. Add more accounts and details when they help answer a real question. Keep setup practical, current, simple, useful, and easy to maintain.",
  },
  {
    title: "Come back weekly",
    body:
      "The app is most helpful when it becomes a rhythm. Each audit gives you a snapshot. The archive shows whether your choices are working. If the same warning keeps appearing, that is the place to focus.",
  },
];

export const FIRST_ACTION_STEPS = [
  {
    title: "Add your core money picture",
    body:
      "Start with checking, savings, the credit cards you use, and any debt that affects your monthly cash. Manual entry is fine. Plaid can save time later. Do not worry about edge cases on day one. Get the accounts that drive normal spending and bills.",
  },
  {
    title: "Add bills and subscriptions",
    body:
      "Enter rent, loans, insurance, subscriptions, and minimum card payments. Dates matter because the app watches timing, not just totals. A small bill can still create stress if it lands before income and after other drafts.",
  },
  {
    title: "Set your safety numbers",
    body:
      "Add a checking buffer, emergency floor, weekly spend allowance, and any savings goals you care about. These numbers shape safe-to-spend and alerts. Choose numbers you can actually follow. You can tighten them later as your routine improves.",
  },
  {
    title: "Run the first audit",
    body:
      "Run an audit once the basics are in. You will get a score, warnings, a safe-to-spend read, and a short list of next moves. Treat the first audit as a baseline. The next one will be more useful after you update what changed. Save the result so your trend starts today and history can compare clearly later too.",
  },
];

export const WORKFLOW_STEPS = [
  {
    title: "Refresh what changed",
    body:
      "After payday or bill day, update balances or sync connected accounts. The cleaner the input, the clearer the audit. This usually means checking cash, card balances, and bills that posted since your last visit. It also means removing bills you no longer pay.",
  },
  {
    title: "Read the top warning first",
    body:
      "Start with the status, health score, and first move. If something is urgent, handle that before browsing details. The first warning is designed to answer: what could hurt me soon if I ignore it? That keeps the routine fast and focused.",
  },
  {
    title: "Check cash timing",
    body:
      "Look at upcoming bills, safe-to-spend, and the next few days of cash flow. This prevents small timing problems from becoming overdrafts or card debt. If the week looks tight, delay flexible spending before touching your buffer. Timing is often the issue.",
  },
  {
    title: "Act, then update",
    body:
      "If you pay a card, cancel a subscription, or move cash, update the app. Your next audit should start from what is true now. The loop is simple: refresh, read, act, update, and compare next week. Do not wait for a perfect spreadsheet or every receipt. Consistency beats precision here for most people.",
  },
];

export const DASHBOARD_GUIDE_CARDS = [
  {
    title: "Health score",
    body:
      "A quick read on risk. It looks at cash, debt, utilization, bills, and momentum. Use it as a signal, not a grade on your life. A lower score means the app sees pressure you should inspect. A higher score means fewer urgent constraints. Tap into details when the score surprises you.",
  },
  {
    title: "Safe-to-spend",
    body:
      "This is the daily number. It starts with available cash, then subtracts bills, debt obligations, and the buffer you want to protect. If this number feels too high or too low, adjust your bills, buffer, or balances before trusting it. This is the number to check before flexible spending, dining out, extra shopping, travel, gifts, upgrades, errands, or weekend splurges.",
  },
  {
    title: "Next move",
    body:
      "This is the action the app thinks matters most right now. It may be paying debt, protecting cash, checking a bill, or pausing spending. Do this first when you want a practical place to start. It is meant to cut through the noise.",
  },
  {
    title: "Trend",
    body:
      "One audit tells you where you are. Several audits show direction. Watch whether score, debt, cash, and warnings are moving the right way. A small steady improvement is often more useful than one perfect week. Use trend when a single week feels weird or unusually expensive.",
  },
];

export const TAB_GUIDE_CARDS = [
  {
    title: "Can I spend this?",
    status: "all",
    body:
      "Use Dashboard and Cash Flow. Check safe-to-spend, upcoming bills, and the next few days before you say yes to a purchase. If a bill is close, protect that cash first. If the week is clear, the decision is easier. This is the fastest everyday workflow for spending calls and tradeoffs.",
  },
  {
    title: "What should I fix first?",
    status: "all",
    body:
      "Run an Audit. It ranks the next move from your current numbers, then gives you the context behind the recommendation. This is the best starting point when everything feels equally important.",
  },
  {
    title: "What bill is next?",
    status: "all",
    body:
      "Use Cash Flow and Bills. Track due dates, subscriptions, and recurring charges so you are not surprised by a drawdown. Pro can also help draft cancel, downgrade, or negotiation messages.",
  },
  {
    title: "Which card should I use?",
    status: "all",
    body:
      "Use Rewards. Catalyst matches your wallet to categories and 450+ merchants, then points you toward the better card for that purchase. It can account for rewards, caps, and bonus progress.",
  },
  {
    title: "Where did my money go?",
    status: "pro",
    body:
      "Use the transaction tools. Pro can search and export up to about 395 recent transactions so you can find charges and patterns. Use this when a balance changed and you need the trail behind it. It is also useful before subscription cleanup.",
  },
  {
    title: "Can I ask a follow-up?",
    status: "all",
    body:
      "Use Ask AI. Ask plain questions like which debt to pay first, why your score changed, or how a purchase affects your week. Good questions are specific and tied to a decision.",
  },
  {
    title: "How do I recover my setup?",
    status: "all",
    body:
      "Use Settings. Turn on passcode, enable backups if you want them, create encrypted exports, and manage restore options. Recovery works best when you set it up before you need it.",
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
      "Recommendations use recent audits as context. The goal is not one perfect score. The goal is fewer warnings and better choices week after week. When history grows, trend matters more than a single snapshot. This is why retained history matters for upgrade continuity and review later.",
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
      "Recovery options live in Settings. Keep recovery keys and passphrases outside the app. A backup only helps if you can unlock it later. Test your recovery habits before relying on them during a phone change. Treat recovery as part of setup, not cleanup later on purpose.",
  },
];

export const FREE_UPGRADE_CARDS = [
  {
    title: "Free is enough to start",
    body:
      "Free includes 2 audits per week, 5 Ask AI messages per day, 1 Plaid institution, and visible access to your 12 most recent audits.",
  },
  {
    title: "Your archive is preserved",
    body:
      "Free users see the latest 12 audits, but the retained archive is kept for upgrade continuity. Upgrade to Pro to access the full retained history.",
  },
  {
    title: "Pro expands the workspace",
    body:
      "Pro adds 20 audits per month, 30 Ask AI messages per day, up to 8 Plaid institutions, transaction search/export, and a 500-entry archive.",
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
      "Pro raises audits to 20 per month, Ask AI to 30 per day, Plaid to 8 institutions, unlocks transaction search/export, and shows the full retained audit archive up to 500 entries.",
  },
  {
    question: "What happens to Free history?",
    answer:
      "Free shows your 12 most recent audits. The retained archive is still kept up to the app limit, so upgrading can restore access to older retained audits.",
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
