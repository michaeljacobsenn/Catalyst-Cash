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
    heroTitle: "Your weekly money check-in starts here.",
    heroBody:
      "Catalyst Cash gives you a clear picture of where your money stands right now. See what you can safely spend, what's due soon, and the smartest card to use at checkout. No finance degree required.",
    audits: PLAN_DISPLAY.free.audits,
    chats: PLAN_DISPLAY.free.chats,
    models: PLAN_DISPLAY.free.models,
    plaid: PLAN_DISPLAY.free.plaid,
    history: PLAN_DISPLAY.free.history,
  },
  pro: {
    id: "pro",
    label: "Pro Plan",
    badge: "Unlocked",
    heroTitle: "See more, ask more, act faster.",
    heroBody:
      "Pro is for people who want the full picture: connect more bank accounts, run deeper analysis, get smarter AI answers, and keep a complete record of how your finances are improving over time.",
    audits: PLAN_DISPLAY.pro.audits,
    chats: PLAN_DISPLAY.pro.chats,
    models: PLAN_DISPLAY.pro.models,
    plaid: PLAN_DISPLAY.pro.plaid,
    history: PLAN_DISPLAY.pro.history,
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
  { label: "Ask AI Chat", free: `${FREE_CHAT_LIMIT} / day`, pro: `${PRO_DAILY_CHAT_CAP} / day`, icon: "💬" },
  { label: "AI Modes", free: "Catalyst AI", pro: "Advanced planning modes", icon: "🧠" },
  { label: "Audit History", free: "Last 12 audits", pro: "Full audit archive", icon: "📜" },
  { label: "Plaid Connections", free: `${INSTITUTION_LIMITS.free} institution`, pro: `${INSTITUTION_LIMITS.pro} institutions`, icon: "🏦" },
  { label: "Transaction Ledger", free: "5-transaction preview", pro: "Full search + export", icon: "📒" },
  { label: "Rewards Ranking", free: "Best card pick", pro: "Full ranking stack + bonus tracking", icon: "💳" },
  { label: "Bills AI Assist", free: "Manual tracking", pro: "Cancel / negotiate / email scripts", icon: "🔁" },
  { label: "Cash Flow Heatmap", free: "Timeline only", pro: "Timeline + heatmap", icon: "📅" },
  { label: "Exports & Sharing", free: "Audit export", pro: "Audit + ledger export", icon: "📤" },
];

export const FIRST_ACTION_STEPS = [
  {
    title: "Add the accounts that matter most",
    body:
      "Start simple. Your main checking account, a savings account if you have one, and any credit cards you use regularly. You can always add more later.",
  },
  {
    title: "Enter your biggest monthly bills",
    body:
      "Rent, car payment, subscriptions, minimum card payments. Anything that takes money out of your account on a schedule. This helps Catalyst warn you before things get tight.",
  },
  {
    title: "Run your first audit",
    body:
      "Don't wait for everything to be perfect. Even with just a checking balance and a couple of bills, your first audit will show you your safe-to-spend number and your top priorities.",
  },
  {
    title: "Try demo mode for a guided preview",
    body:
      "Curious what a fully loaded dashboard looks like? Demo mode shows a realistic example without touching your real data. Your setup comes right back when you exit.",
  },
  {
    title: "Come back each week, that's the real unlock",
    body:
      "Catalyst gets more useful every time you check in. A quick weekly look after payday keeps you ahead of surprises instead of reacting to them.",
  },
];

export const TAB_GUIDE_CARDS = [
  {
    title: "Dashboard",
    status: "all",
    body:
      "Your home base. See what you can safely spend today, when your next bill hits, and the one thing that matters most this week.",
  },
  {
    title: "Audit",
    status: "all",
    body:
      "Think of this as your financial check-up. Run it after payday, before a big purchase, or anytime you want clear next steps based on where your money actually stands.",
  },
  {
    title: "Cashflow",
    status: "all",
    body:
      "See your bills, subscriptions, and upcoming charges laid out on a timeline. Pro adds tools to cancel, negotiate, or downgrade subscriptions you're overpaying for.",
  },
  {
    title: "Ask AI",
    status: "all",
    body:
      "Your personal finance sounding board. Ask things like \"can I afford this?\" or \"which debt should I pay first?\" and get answers based on your actual numbers, not generic advice.",
  },
  {
    title: "Portfolio + Ledger",
    status: "all",
    body:
      "Everything you've connected lives here. Bank accounts, credit cards, loans, and their balances. The ledger shows the transactions behind the numbers so you can spot anything unusual.",
  },
  {
    title: "Rewards",
    status: "all",
    body:
      "About to make a purchase? This tells you which card in your wallet earns the most for that merchant or category. Nearby mode even detects stores around you.",
  },
  {
    title: "History",
    status: "split",
    body:
      "Every audit you've run lives here so you can look back and see whether things are actually getting better. Free keeps your last 12; Pro keeps everything.",
  },
  {
    title: "Transaction Ledger",
    status: "pro",
    body:
      "Search, filter, and export your transactions when you need the full detail. Great for finding charges, tracking spending patterns, or preparing records.",
  },
  {
    title: "Settings",
    status: "all",
    body:
      "Manage security (passcode, Face ID), backups, connected accounts, AI preferences, and all the controls for keeping your data safe and your experience personalized.",
  },
];

export const WORKFLOW_STEPS = [
  {
    title: "Update anything that changed since last time",
    body:
      "Did you get paid? Pay off a card? Get a new bill? A quick balance update keeps your audit accurate. If you've connected Plaid, most of this happens automatically.",
  },
  {
    title: "Check your top priorities first",
    body:
      "Your audit highlights the most important actions at the top. Urgent warnings, safe-to-spend, and quick wins. Start there before diving into details.",
  },
  {
    title: "Use the right tool for the question",
    body:
      "Wondering what to do next? Use Ask AI. Need to time a payment? Check Cashflow. Buying something? Open Rewards. Each tab is designed for a specific kind of decision.",
  },
  {
    title: "Update your numbers after you take action",
    body:
      "Paid a card down? Cancelled a subscription? Update the balance so your next audit starts from the truth. Small updates now save confusion later.",
  },
  {
    title: "Compare this week to last week",
    body:
      "Your audit history shows whether your changes are working. Look for your health score trending up and your debt trending down. That's real progress.",
  },
];

export const FINANCE_LOGIC_CARDS = [
  {
    title: "Safe-to-spend",
    body:
      "This is your checking balance minus everything that's already spoken for: upcoming bills, minimum payments, and any buffer you've set. It's the number that actually matters for daily decisions.",
  },
  {
    title: "High-interest debt priority",
    body:
      "Cards and loans with the highest interest rates cost you the most money every month they sit unpaid. Catalyst flags these first so your extra payments go where they save the most.",
  },
  {
    title: "Credit card usage",
    body:
      "Using too much of your available credit can hurt your credit score, even if you pay on time. Catalyst tracks this so you know when to ease up or spread spending across cards.",
  },
  {
    title: "Bill timing awareness",
    body:
      "A $50 bill isn't a problem unless it hits the day before your paycheck and your checking account is already low. Catalyst watches the timing, not just the amounts.",
  },
  {
    title: "Subscription tracking",
    body:
      "Small recurring charges add up quietly. Catalyst treats every subscription as an ongoing claim on your future cash and helps you decide which ones are actually worth keeping.",
  },
  {
    title: "Progress over time",
    body:
      "A single snapshot tells you where you are. A series of audits tells you whether you're getting better. That trend is the most valuable thing Catalyst can show you.",
  },
];

export const PRIVACY_CARDS = [
  {
    title: "Your data stays on your device first",
    status: "all",
    body:
      "Your balances, bills, and settings are stored locally on your iPhone. The app doesn't send your financial data to a server unless you explicitly use a feature that requires it, like AI analysis.",
  },
  {
    title: "AI requests are scrubbed before sending",
    status: "all",
    body:
      "When you use Ask AI or run an audit, sensitive details like account numbers and exact names are removed before anything leaves your device. You can review the AI Data Consent in Settings.",
  },
  {
    title: "Chat history auto-expires",
    status: "all",
    body:
      "Ask AI conversations are encrypted and automatically expire after 24 hours. If you turn on Privacy Mode, conversations aren't saved at all.",
  },
  {
    title: "Bank login tokens never touch your phone",
    status: "all",
    body:
      "When you connect a bank through Plaid, the access credentials are stored securely on the server, never on your device. Your phone only keeps basic account metadata.",
  },
  {
    title: "Backup keeps you covered",
    status: "split",
    body:
      "Auto-Backup is turned on by default so you don't lose your setup if you switch phones. You can also create manual encrypted exports anytime from Settings.",
  },
  {
    title: "Demo mode is completely separate",
    status: "all",
    body:
      "Demo mode swaps in sample data so you can explore safely. Your real financial data is set aside and restored the moment you exit. Nothing gets mixed together.",
  },
  {
    title: "You control everything",
    status: "all",
    body:
      "Passcode lock, Face ID, auto-lock timing, history clearing, full data deletion. It's all in Settings. You decide how private you want your experience to be.",
  },
];

export const FREE_UPGRADE_CARDS = [
  {
    title: "Connect all your accounts",
    body:
      "Stop switching between banking apps. Pro lets you link up to 8 institutions so everything is in one place with balances that update automatically.",
  },
  {
    title: "Get smarter, deeper answers",
    body:
      "Pro unlocks advanced AI modes built for harder questions, like whether to refinance, which debt to attack first, or how a big purchase affects your runway.",
  },
  {
    title: "See the full picture over time",
    body:
      "Pro keeps your complete audit history so you can track whether your financial decisions are actually working, not just guess.",
  },
];

export const PRO_PLAYBOOK = [
  {
    title: "Run the audit first, then ask follow-up questions",
    body:
      "Your audit gives AI the full context of your finances. Running it before asking questions means you get answers based on real numbers, not assumptions.",
  },
  {
    title: "Clean up transactions before big decisions",
    body:
      "A few minutes reviewing recent transactions in the Ledger makes your next audit noticeably more accurate. Worth doing before any major planning.",
  },
  {
    title: "Review subscriptions once a month",
    body:
      "Don't wait until you notice a charge. Set a monthly reminder to scan your bills tab. Pro gives you cancel links and negotiation scripts for the ones that aren't earning their keep.",
  },
  {
    title: "Watch the trend, not just today's score",
    body:
      "Your health score going from 62 to 71 over three weeks means more than a single 71. The archive is there to show you direction, not just a snapshot.",
  },
];

export const COMMON_QUESTIONS = [
  {
    question: "I'm new to finance apps. Will I understand this?",
    answer:
      "Absolutely. Catalyst is designed for real people, not accountants. Everything is explained in plain language, and your dashboard gives you the key numbers without any jargon. If something's unclear, Ask AI can explain it in your own terms.",
  },
  {
    question: "Should I start with Free or jump straight to Pro?",
    answer:
      "Start with Free. It's genuinely useful on its own. If you find yourself wanting to connect more accounts, ask more AI questions, or keep a longer history, that's when Pro makes sense. The annual plan includes a free trial so you can try before committing.",
  },
  {
    question: "What does Pro actually change day to day?",
    answer:
      "More audits so you can recheck after payday or a big expense. More Ask AI so you can think through decisions. More connected accounts so everything's in one view. Full transaction search. Subscription management tools. And a complete history so you can see your progress over months.",
  },
  {
    question: "Do I need to connect my bank, or can I enter things manually?",
    answer:
      "Either way works. Manual entry is totally fine. Plaid just saves time by keeping balances and transactions up to date automatically in the background. You can start manual and connect later whenever you're ready.",
  },
  {
    question: "Can Best Card really tell me which card to use?",
    answer:
      "Yes, for over 500 merchants and every major spending category. It factors in reward rates, signup bonuses, rotating categories, and even how much of your category cap you've already used. It works at checkout and with Nearby mode.",
  },
  {
    question: "How do Bills and Budget work together?",
    answer:
      "Your tracked bills can automatically fill in budget lines so your spending plan starts from real obligations instead of a blank spreadsheet. They reinforce each other: bills show what's coming, budget shows what's left.",
  },
  {
    question: "Which backup option should I start with?",
    answer:
      "Auto-Backup is already on by default. It quietly saves your setup so you're covered if you switch phones or reinstall. If you want extra peace of mind, you can also create a manual encrypted backup anytime from Settings.",
  },
  {
    question: "Will demo mode mess up my real data?",
    answer:
      "Not at all. Demo mode saves your real data first, shows you a realistic sample, and puts everything back exactly as it was when you exit. It's completely safe to explore.",
  },
  {
    question: "Is this financial advice?",
    answer:
      "No. Catalyst provides educational analysis and decision support based on the numbers you provide. It helps you think through your options clearly, but it's not a substitute for a licensed financial advisor when the stakes are high.",
  },
];

export const GUIDE_BADGES = {
  all: "All plans",
  pro: "Pro unlock",
  split: "Free + Pro differ",
  native: "Native iPhone",
};

export const COMING_SOON_FEATURES = [
  { label: "Net worth projections", icon: "🔮", desc: "See where your finances are heading with longer-range planning beyond this week's view." },
  { label: "Goal tracking", icon: "🏁", desc: "Set milestones for debt payoff, savings targets, or big purchases and watch your progress." },
  { label: "Home Screen widgets", icon: "📱", desc: "Glance at your safe-to-spend, health score, and upcoming bills without opening the app." },
];
