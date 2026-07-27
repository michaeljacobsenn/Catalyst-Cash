import {
  AUDIT_HISTORY_RETENTION_LIMIT,
  FREE_AUDIT_LIMIT,
  FREE_CHAT_LIMIT,
  FREE_HISTORY_LIMIT,
  INSTITUTION_LIMITS,
  PLAN_DISPLAY,
  PRO_DAILY_CHAT_CAP,
  PRO_MONTHLY_AUDIT_CAP,
} from "../planCatalog.js";

export const PLAN_FACTS = {
  free: {
    id: "free",
    label: "Free",
    badge: "Your plan",
    heroTitle: "Find the right next step.",
    heroBody:
      "Choose what you want to accomplish. The guide will explain the shortest path and can take you directly to the right place in Catalyst Cash.",
    audits: PLAN_DISPLAY.free.audits,
    chats: PLAN_DISPLAY.free.chats,
    models: PLAN_DISPLAY.free.models,
    plaid: PLAN_DISPLAY.free.plaid,
    history: "Latest " + FREE_HISTORY_LIMIT + " audits visible",
  },
  pro: {
    id: "pro",
    label: "Pro",
    badge: "Unlocked",
    heroTitle: "Find the right next step.",
    heroBody:
      "Choose what you want to accomplish. The guide will explain the shortest path and can take you directly to the right place in Catalyst Cash.",
    audits: PLAN_DISPLAY.pro.audits,
    chats: PLAN_DISPLAY.pro.chats,
    models: PLAN_DISPLAY.pro.models,
    plaid: PLAN_DISPLAY.pro.plaid,
    history: "Full archive, up to " + AUDIT_HISTORY_RETENTION_LIMIT,
  },
};

export const PRICING_FACTS = {
  guidance:
    "Eligible fresh users can try Pro for 7 days with no card and no auto-renewal. Monthly, annual, and lifetime paid options remain separate; current localized prices and terms are shown in the iOS paywall and Apple confirmation sheet.",
};

export const GUIDE_PATHS = [
  {
    id: "first-win",
    label: "New here",
    title: "Get my first useful answer",
    description: "Add only the essentials, run a Weekly Briefing, and leave with one clear action.",
    time: "About 5 minutes",
    accent: "purple",
    keywords: "start setup first audit weekly briefing quick start new user",
    steps: [
      {
        title: "Add the essentials",
        body:
          "Start with income, available cash, the bills due soon, and debts that affect this month. Quick Start is enough; you can add detail later.",
        action: "open_input",
        actionLabel: "Add or update details",
      },
      {
        title: "Run a Weekly Briefing",
        body:
          "Open Audit and run a briefing. The first one creates a baseline for future comparisons.",
        action: "open_audit",
        actionLabel: "Open Audit",
      },
      {
        title: "Act on one Next Move",
        body:
          "Read the first recommended move, decide whether it fits, and complete the most useful action before exploring everything else.",
        action: "open_home",
        actionLabel: "Open Home",
      },
    ],
  },
  {
    id: "plan-week",
    label: "This week",
    title: "Plan the week ahead",
    description: "See what is due, what is flexible, and where your cash needs protection.",
    time: "About 3 minutes",
    accent: "green",
    keywords: "payday week bills budget calendar safe spend cash forecast",
    steps: [
      {
        title: "Check Bills and Calendar",
        body:
          "Confirm due dates, paycheck timing, subscriptions, and minimum payments before treating cash as available.",
        action: "open_calendar",
        actionLabel: "Open Cashflow Calendar",
      },
      {
        title: "Review your spending plan",
        body:
          "Use Budget to compare planned spending with recent activity and see which categories are driving the forecast.",
        action: "open_budget",
        actionLabel: "Open Budget",
      },
      {
        title: "Use Home for the decision",
        body:
          "Capital Position, Forecast, Safe to Spend, and Next Move turn the week into a short decision summary.",
        action: "open_home",
        actionLabel: "Open Home",
      },
    ],
  },
  {
    id: "cut-costs",
    label: "Save money",
    title: "Reduce recurring costs",
    description: "Review bills, price changes, and subscriptions without losing track of what you keep.",
    time: "About 4 minutes",
    accent: "amber",
    keywords: "subscriptions renewals bills cancel negotiate price change savings recurring",
    steps: [
      {
        title: "Build a complete Bills list",
        body:
          "Add recurring expenses manually or review detected charges. Confirm dates and amounts instead of accepting uncertain matches.",
        action: "open_bills",
        actionLabel: "Open Bills",
      },
      {
        title: "Review changes and opportunities",
        body:
          "Check price-change reviews, possible duplicates, cancellation help, and negotiation options.",
        action: "open_bills",
        actionLabel: "Review recurring costs",
      },
      {
        title: "Record the outcome",
        body:
          "When a bill is cancelled, reduced, or kept, update its status so future audits and savings totals stay honest.",
        action: "open_bills",
        actionLabel: "Update Bills",
      },
    ],
  },
  {
    id: "cards-rewards",
    label: "Cards",
    title: "Use cards and rewards smarter",
    description: "Build your wallet, compare card fit, and keep bonuses, offers, and points organized.",
    time: "About 4 minutes",
    accent: "blue",
    keywords: "credit card best card rewards bonus offer points wallet ledger utilization",
    steps: [
      {
        title: "Build your Portfolio",
        body:
          "Add the cards and accounts you actually use. Card limits and balances also improve utilization and debt guidance.",
        action: "open_portfolio",
        actionLabel: "Open Portfolio",
      },
      {
        title: "Check card fit before spending",
        body:
          "Use Best Card and Rewards guidance to compare the cards in your wallet for a merchant or category.",
        action: "open_portfolio",
        actionLabel: "Review card guidance",
      },
      {
        title: "Keep reward progress current",
        body:
          "Track welcome bonuses, offers, incentives, and points. Free supports manual tracking; Pro adds catalog browsing with in-context evidence status and deeper guidance.",
        action: "open_portfolio",
        actionLabel: "Review rewards",
      },
    ],
  },
  {
    id: "protect-data",
    label: "Privacy",
    title: "Protect and recover my data",
    description: "Understand local storage, Privacy Mode, backups, passcodes, and restore options.",
    time: "About 4 minutes",
    accent: "green",
    keywords: "privacy security backup restore passcode face id plaid ai consent export recovery",
    steps: [
      {
        title: "Choose your privacy controls",
        body:
          "Privacy Mode masks money throughout the app and stops Ask AI conversations from being saved. AI Data Consent separately controls AI use.",
        action: "open_security",
        actionLabel: "Open App Security",
      },
      {
        title: "Create a recovery path",
        body:
          "Set an App Passcode, then choose Auto-Backup, Recovery Vault, or a manual encrypted export.",
        action: "open_backup",
        actionLabel: "Open Backup and Data",
      },
      {
        title: "Verify what is protected",
        body:
          "Use the Trust Center to review data handling, connection health, and recovery readiness.",
        action: "open_trust",
        actionLabel: "Open Trust Center",
      },
    ],
  },
];

export const APP_AREAS = [
  {
    id: "home",
    label: "Home",
    eyebrow: "Weekly Overview",
    title: "Money Snapshot",
    description: "The fastest place to understand where you stand and what deserves attention now.",
    accent: "purple",
    action: "open_home",
    actionLabel: "Open Home",
    keywords: "dashboard snapshot capital position forecast safe to spend next move plan focus opportunities freedom score",
    bullets: [
      "Capital Position summarizes available cash, obligations, and near-term pressure.",
      "Forecast compares projected spending with your plan when enough data exists.",
      "Next Move and Your Plan keep the most relevant action visible.",
      "Latest Audit and trends become more useful after repeated briefings.",
    ],
  },
  {
    id: "audit",
    label: "Audit",
    eyebrow: "Audit Results",
    title: "Weekly Briefing",
    description: "Run a fresh analysis, review previous briefings, and open the full result behind each snapshot.",
    accent: "green",
    action: "open_audit",
    actionLabel: "Open Audit",
    keywords: "weekly briefing audit history results findings key metrics next moves tactical playbook radar freedom journey",
    bullets: [
      "Audit Summary gives the top-line status and explanation.",
      "Findings identify signals worth reviewing, not automatic instructions.",
      "Key Metrics ground the analysis in the numbers you supplied.",
      "Next Moves and the Tactical Playbook turn the result into concrete options.",
      "Recommended Steps can suggest a completion from matching ledger activity; you decide whether to confirm it.",
      "Freedom Journey appears after enough weekly history exists.",
    ],
  },
  {
    id: "cashflow",
    label: "Cashflow",
    eyebrow: "Bills, Budget, Calendar",
    title: "Plan timing and recurring costs",
    description: "See what is due, compare your plan with activity, and understand the next few weeks.",
    accent: "amber",
    action: "open_cashflow",
    actionLabel: "Open Cashflow",
    keywords: "cash flow bills budget calendar renewals subscriptions forecast spending categories cancellation negotiation",
    bullets: [
      "Bills tracks recurring expenses, price changes, trials, cancellation, and negotiation work.",
      "Budget builds a starter plan and compares it with recent spending after audits.",
      "Calendar places income and obligations on a timeline so timing is visible.",
      "Confirmed changes feed future audits; uncertain detections stay reviewable.",
    ],
  },
  {
    id: "portfolio",
    label: "Portfolio",
    eyebrow: "Accounts, Cards, Rewards",
    title: "Understand what you own and owe",
    description: "Keep accounts, cards, investments, debts, rewards, and transactions in one working view.",
    accent: "blue",
    action: "open_portfolio",
    actionLabel: "Open Portfolio",
    keywords: "vault accounts credit cards investments assets liabilities net worth utilization debt simulator best card rewards ledger transactions",
    bullets: [
      "Vault combines cash, cards, investments, assets, and liabilities into a portfolio snapshot.",
      "Credit utilization and debt tools use the balances and limits you maintain.",
      "Best Card and Rewards guidance use the cards in your wallet.",
      "Ledger provides a recent transaction preview on Free and deeper search and export on Pro.",
    ],
  },
  {
    id: "ask-ai",
    label: "Ask AI",
    eyebrow: "Private Finance Assistant",
    title: "Turn the numbers into a conversation",
    description: "Ask a focused follow-up about a tradeoff, a result, or a decision you are considering.",
    accent: "purple",
    action: "open_chat",
    actionLabel: "Open Ask AI",
    keywords: "chat assistant question prompt privacy mode debt payoff purchase payday trend plan",
    bullets: [
      "Ask one decision at a time: a purchase, debt order, bill timing, or change in score.",
      "Current app data gives the assistant useful context; review stale numbers first.",
      "Privacy Mode prevents conversation history from being saved.",
      "Treat responses as educational decision support, not professional financial advice.",
    ],
  },
];

export const WEEKLY_ROUTINE = [
  {
    title: "Refresh what changed",
    body:
      "After payday, a major bill, or a balance change, update manual details or refresh connected accounts.",
    action: "open_input",
    actionLabel: "Update details",
  },
  {
    title: "Check the week before spending",
    body:
      "Review Bills, Calendar, Budget, and Home before flexible spending or a large purchase.",
    action: "open_cashflow",
    actionLabel: "Review Cashflow",
  },
  {
    title: "Run a briefing when the picture changed",
    body:
      "A fresh audit is most useful after meaningful changes, not repeated runs on identical data.",
    action: "open_audit",
    actionLabel: "Open Audit",
  },
  {
    title: "Act on one useful move",
    body:
      "Complete, adjust, or reject the top move based on your real circumstances. Matching ledger activity may suggest completion, but you confirm the outcome.",
    action: "open_home",
    actionLabel: "Review Next Move",
  },
  {
    title: "Compare over time",
    body:
      "Return weekly to spot repeated warnings, improving pressure, and progress that a single snapshot cannot show.",
    action: "open_audit",
    actionLabel: "Review briefing history",
  },
];

export const PLAN_FEATURES = [
  { label: "Weekly Briefings", free: FREE_AUDIT_LIMIT + " per week", pro: PRO_MONTHLY_AUDIT_CAP + " per month" },
  { label: "Ask AI", free: FREE_CHAT_LIMIT + " per day", pro: PRO_DAILY_CHAT_CAP + " per day" },
  { label: "Plaid institutions", free: String(INSTITUTION_LIMITS.free), pro: "Up to " + INSTITUTION_LIMITS.pro },
  { label: "Audit history", free: "Latest " + FREE_HISTORY_LIMIT + " visible", pro: "Up to " + AUDIT_HISTORY_RETENTION_LIMIT },
  { label: "Ledger", free: "Recent activity preview", pro: "Search and export" },
  { label: "Rewards", free: "Manual tracking", pro: "Catalog browsing with evidence status and deeper guidance" },
  { label: "Bills", free: "Manual tracking", pro: "Detection, cancellation, and negotiation help" },
];

export const PRIVACY_TOPICS = [
  {
    title: "Local-first by default",
    body:
      "Your setup, balances, bills, cards, and audit history are stored on your device first. You can use Catalyst manually without connecting a bank.",
    action: "open_trust",
    actionLabel: "Review the Trust Center",
    keywords: "local first storage device data trust",
  },
  {
    title: "AI Data Consent",
    body:
      "Audits and Ask AI need financial context to answer. Consent explains what is sent, and identifying details are scrubbed where possible before requests leave the app.",
    action: "open_settings",
    actionLabel: "Open Settings",
    keywords: "ai data consent scrubbed request privacy",
  },
  {
    title: "Privacy Mode",
    body:
      "Privacy Mode masks monetary values throughout the app and prevents Ask AI conversations from being saved. It does not erase your setup or audit history.",
    action: "open_security",
    actionLabel: "Open App Security",
    keywords: "privacy mode mask money chat history",
  },
  {
    title: "Bank connections",
    body:
      "Plaid handles bank linking; Catalyst does not store your bank password. Manual entry remains available if you do not want to connect an institution.",
    action: "open_settings",
    actionLabel: "Open Settings",
    keywords: "plaid bank connect credentials manual institution",
  },
  {
    title: "Backup and restore",
    body:
      "Set an App Passcode before enabling automatic protection. Manual exports are encrypted; keep their passphrase somewhere outside Catalyst Cash.",
    action: "open_backup",
    actionLabel: "Open Backup and Data",
    keywords: "backup restore export recovery vault passcode encrypted passphrase",
  },
];

export const COMMON_QUESTIONS = [
  {
    question: "Do I need to connect a bank?",
    answer:
      "No. Manual setup works. Plaid can reduce upkeep, but only connect accounts when the convenience is worth it to you.",
    keywords: "plaid bank manual connection",
  },
  {
    question: "What should I enter first?",
    answer:
      "For a first briefing, focus on income, available cash, bills due soon, minimum debt payments, and the balances that affect this month. Add more only when it improves a decision.",
    keywords: "start setup essentials first audit",
  },
  {
    question: "When should I run another audit?",
    answer:
      "Run one after payday, a large bill, a meaningful balance change, or before an important decision. Repeating an audit without changing the inputs usually adds little value.",
    keywords: "audit frequency weekly payday refresh",
  },
  {
    question: "How should I read a recommendation?",
    answer:
      "Start with the Audit Summary, then verify the supporting Finding and Key Metrics. Treat Next Moves as informed options; adjust or skip anything that does not fit your real situation.",
    keywords: "results recommendation findings metrics next move",
  },
  {
    question: "What changes when I upgrade?",
    answer:
      "Pro raises usage limits, expands connected institutions, shows the deeper retained archive, unlocks ledger search and export, and adds rewards catalog browsing with in-context evidence status plus deeper bill guidance.",
    keywords: "upgrade pro free plan limits",
  },
  {
    question: "What happens to Free audit history?",
    answer:
      "Free shows the latest " + FREE_HISTORY_LIMIT + " audits. Older retained entries remain preserved up to the app archive limit, so upgrading can restore access to them.",
    keywords: "free audit history archive retained",
  },
  {
    question: "Does Privacy Mode erase everything?",
    answer:
      "No. It masks monetary values and prevents Ask AI conversations from being saved. Your setup, bills, cards, and audit history continue to follow their normal storage and backup settings.",
    keywords: "privacy mode erase mask chat",
  },
  {
    question: "How should I protect a backup?",
    answer:
      "Use an App Passcode, keep export passphrases outside Catalyst Cash, and test that you can locate your recovery material before you need it.",
    keywords: "backup passcode passphrase restore recovery",
  },
  {
    question: "Can Catalyst make financial decisions for me?",
    answer:
      "No. Catalyst provides educational analysis and decision support. Confirm high-stakes tax, legal, investment, or debt decisions with a qualified professional.",
    keywords: "financial advice professional decision",
  },
];
