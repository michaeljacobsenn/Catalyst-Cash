import type { BackupData,BankAccount,Card,CatalystCashConfig,Renewal } from "../types/index.js";

export const FULL_PROFILE_QA_LABEL = "Full-Profile QA Seed";
export const FULL_PROFILE_QA_ACTIVE_KEY = "full-profile-qa-seed-active";

export const FULL_PROFILE_QA_CONFIG: Partial<CatalystCashConfig> = {
  incomeType: "salary",
  payFrequency: "bi-weekly",
  payday: "Friday",
  paycheckStandard: 3200,
  paycheckFirstOfMonth: 2800,
  weeklySpendAllowance: 425,
  emergencyFloor: 1500,
  greenStatusTarget: 4200,
  emergencyReserveTarget: 18000,
  defaultAPR: 22.99,
  arbitrageTargetAPR: 6,
  currencyCode: "USD",
  stateCode: "CA",
  birthYear: 1991,
  housingType: "rent",
  monthlyRent: 2100,
  isContractor: false,
  trackChecking: true,
  trackSavings: true,
  trackBrokerage: true,
  trackRoth: true,
  track401k: true,
  trackHSA: true,
  k401Balance: 18400,
  investmentBrokerage: 9600,
  investmentRoth: 7200,
  hsaBalance: 2100,
  creditScore: 742,
  creditUtilization: 18,
  taxWithholdingRate: 24,
  onboardingProfile: {
    version: 1,
    intents: ["maximize_rewards", "cut_subscriptions", "build_savings"],
    moneyFeeling: "optimizing",
    capturedAt: "2026-07-05T00:00:00.000Z",
    completedModules: ["cards", "subscriptions", "safety"],
  },
  savingsGoals: [
    { id: "qa-goal-emergency", name: "Emergency Fund", target: 18000, saved: 6100 },
    { id: "qa-goal-travel", name: "Summer Travel", target: 3500, saved: 900 },
  ],
  budgetCategories: [
    { id: "housing", name: "Housing", monthlyTarget: 2100, group: "Needs" },
    { id: "groceries", name: "Groceries", monthlyTarget: 650, group: "Needs" },
    { id: "transport", name: "Transport", monthlyTarget: 250, group: "Needs" },
    { id: "fun", name: "Fun", monthlyTarget: 300, group: "Wants" },
  ],
  nonCardDebts: [
    { id: "qa-student-loan", name: "Student Loan", balance: 13200, apr: 5.4, minPayment: 210, type: "student-loan" },
  ],
};

export const FULL_PROFILE_QA_CARDS: Card[] = [
  { id: "qa-amex-amazon", institution: "American Express", issuer: "American Express", network: "Amex", name: "Amazon Business Prime Card", nickname: "Amazon Business", mask: "1007", last4: "1007", limit: 3000, balance: 21.5, apr: 24.99, minPayment: 25, statementCloseDay: 21, paymentDueDay: 17, annualFee: 0 } as Card,
  { id: "qa-amex-blue", institution: "American Express", issuer: "American Express", network: "Amex", name: "Blue Cash Everyday Card", nickname: "Blue Cash", mask: "1000", last4: "1000", limit: 10000, balance: 1709.81, apr: 29.99, minPayment: 90, statementCloseDay: 21, paymentDueDay: 17, annualFee: 0 } as Card,
  { id: "qa-amex-delta", institution: "American Express", issuer: "American Express", network: "Amex", name: "Delta SkyMiles Gold Business Card", nickname: "Delta Gold", mask: "1004", last4: "1004", limit: 3000, balance: 27.29, apr: 24.99, minPayment: 25, statementCloseDay: 21, paymentDueDay: 17, annualFee: 150 } as Card,
  { id: "qa-amex-gold", institution: "American Express", issuer: "American Express", network: "Amex", name: "American Express Gold Card", nickname: "Amex Gold", mask: "9876", last4: "9876", limit: 20000, balance: 0, apr: 0, minPayment: 0, statementCloseDay: 20, paymentDueDay: 17, annualFee: 325 } as Card,
  { id: "qa-amex-platinum", institution: "American Express", issuer: "American Express", network: "Amex", name: "The Platinum Card from American Express", nickname: "Platinum", mask: "4242", last4: "4242", limit: 25000, balance: 0, apr: 0, minPayment: 0, statementCloseDay: 20, paymentDueDay: 17, annualFee: 695 } as Card,
  { id: "qa-amex-bonvoy", institution: "American Express", issuer: "American Express", network: "Amex", name: "Marriott Bonvoy Brilliant American Express Card", nickname: "Bonvoy", mask: "8822", last4: "8822", limit: 15000, balance: 1260.39, apr: 24.99, minPayment: 60, statementCloseDay: 20, paymentDueDay: 17, annualFee: 650 } as Card,
  { id: "qa-chase-sapphire", institution: "Chase", issuer: "Chase", network: "Visa", name: "Chase Sapphire Preferred", nickname: "Sapphire", mask: "4321", last4: "4321", limit: 18000, balance: 0, apr: 24.99, minPayment: 0, statementCloseDay: 24, paymentDueDay: 21, annualFee: 95 } as Card,
  { id: "qa-chase-freedom", institution: "Chase", issuer: "Chase", network: "Visa", name: "Freedom Unlimited", nickname: "Freedom Unlimited", mask: "4211", last4: "4211", limit: 12000, balance: 1460, apr: 24.99, minPayment: 45, statementCloseDay: 21, paymentDueDay: 17, annualFee: 0 } as Card,
  { id: "qa-chase-prime", institution: "Chase", issuer: "Chase", network: "Visa", name: "Prime Visa", nickname: "Prime Visa", mask: "7788", last4: "7788", limit: 7000, balance: 245.18, apr: 24.99, minPayment: 35, statementCloseDay: 21, paymentDueDay: 17, annualFee: 0 } as Card,
  { id: "qa-citi-custom", institution: "Citi", issuer: "Citi", network: "Mastercard", name: "Citi Custom Cash Card", nickname: "Custom Cash", mask: "3310", last4: "3310", limit: 6000, balance: 95.42, apr: 24.99, minPayment: 25, statementCloseDay: 21, paymentDueDay: 17, annualFee: 0 } as Card,
  { id: "qa-capitalone-venture", institution: "Capital One", issuer: "Capital One", network: "Visa", name: "Venture Rewards", nickname: "Venture", mask: "1184", last4: "1184", limit: 12000, balance: 0, apr: 26.24, minPayment: 0, statementCloseDay: 20, paymentDueDay: 17, annualFee: 95 } as Card,
  { id: "qa-capitalone-savor", institution: "Capital One", issuer: "Capital One", network: "Mastercard", name: "Savor Cash Rewards", nickname: "Savor", mask: "8427", last4: "8427", limit: 6000, balance: 1380, apr: 29.24, minPayment: 45, statementCloseDay: 20, paymentDueDay: 17, annualFee: 95 } as Card,
  { id: "qa-capitalone-quicksilver", institution: "Capital One", issuer: "Capital One", network: "Mastercard", name: "Quicksilver Cash Rewards", nickname: "Quicksilver", mask: "2199", last4: "2199", limit: 7000, balance: 212.45, apr: 26.24, minPayment: 25, statementCloseDay: 20, paymentDueDay: 17, annualFee: 0 } as Card,
  { id: "qa-jetblue", institution: "Barclays", issuer: "Barclays", network: "Mastercard", name: "JetBlue Plus Card", nickname: "JetBlue", mask: "5005", last4: "5005", limit: 9000, balance: 0, apr: 24.99, minPayment: 0, statementCloseDay: 20, paymentDueDay: 17, annualFee: 99 } as Card,
];

export const FULL_PROFILE_QA_BANKS: BankAccount[] = [
  {
    id: "qa-checking-360",
    bank: "Capital One",
    accountType: "checking",
    name: "360 Checking",
    balance: 2103.91,
  },
  {
    id: "qa-savings-ally",
    bank: "Ally",
    accountType: "savings",
    name: "Savings Account",
    balance: 2493.81,
    apy: 4.2,
  },
];

export const FULL_PROFILE_QA_RENEWALS: Renewal[] = [
  { id: "qa-amazon-brickell-shampoo", name: "Brickell Shampoo", amount: 20, interval: 2, intervalUnit: "months", cadence: "2 months", category: "personal care", nextDue: "2026-06-02", source: "QA Seed", stackParentMerchant: "amazon", chargedToType: "card", chargedToId: "qa-amex-amazon", linkedCardId: "qa-amex-amazon", chargedTo: "Amazon Business Prime Card" },
  { id: "qa-amazon-inkey", name: "INKEY Moisturizer", amount: 21.5, interval: 2, intervalUnit: "months", cadence: "2 months", category: "personal care", nextDue: "2026-06-02", source: "QA Seed", stackParentMerchant: "amazon", chargedToType: "card", chargedToId: "qa-amex-amazon", linkedCardId: "qa-amex-amazon", chargedTo: "Amazon Business Prime Card" },
  { id: "qa-amazon-pens", name: "uni-ball 207 Pens", amount: 14, interval: 4, intervalUnit: "months", cadence: "4 months", category: "shopping", nextDue: "2026-09-02", source: "QA Seed", stackParentMerchant: "amazon", chargedToType: "card", chargedToId: "qa-amex-amazon", linkedCardId: "qa-amex-amazon", chargedTo: "Amazon Business Prime Card" },
  { id: "qa-amazon-conditioner", name: "Brickell Conditioner", amount: 20, interval: 6, intervalUnit: "months", cadence: "6 months", category: "personal care", nextDue: "2026-11-02", source: "QA Seed", stackParentMerchant: "amazon", chargedToType: "card", chargedToId: "qa-amex-amazon", linkedCardId: "qa-amex-amazon", chargedTo: "Amazon Business Prime Card" },
  { id: "qa-amazon-suave", name: "Suave Clarifying Shampoo", amount: 8, interval: 6, intervalUnit: "months", cadence: "6 months", category: "personal care", nextDue: "2026-07-02", source: "QA Seed", stackParentMerchant: "amazon", chargedToType: "card", chargedToId: "qa-amex-amazon", linkedCardId: "qa-amex-amazon", chargedTo: "Amazon Business Prime Card" },
  { id: "qa-amazon-cleanser", name: "La Roche-Posay Cleanser", amount: 19.99, interval: 5, intervalUnit: "months", cadence: "5 months", category: "personal care", nextDue: "2026-07-06", source: "QA Seed", stackParentMerchant: "amazon", chargedToType: "card", chargedToId: "qa-amex-amazon", linkedCardId: "qa-amex-amazon", chargedTo: "Amazon Business Prime Card" },
  { id: "qa-amazon-hepa", name: "HEPA Filter", amount: 20, interval: 3, intervalUnit: "months", cadence: "3 months", category: "shopping", nextDue: "2026-07-01", source: "QA Seed", stackParentMerchant: "amazon", chargedToType: "card", chargedToId: "qa-amex-amazon", linkedCardId: "qa-amex-amazon", chargedTo: "Amazon Business Prime Card" },
  { id: "qa-apple-care", name: "AppleCare+", amount: 10.88, interval: 1, intervalUnit: "months", cadence: "1 month", category: "software", nextDue: "2026-05-19", source: "QA Seed", stackParentMerchant: "apple", chargedToType: "card", chargedToId: "qa-amex-delta", linkedCardId: "qa-amex-delta", chargedTo: "Delta SkyMiles Gold Business Card" },
  { id: "qa-dentalsave", name: "DentalSave Plan", amount: 9.99, interval: 1, intervalUnit: "months", cadence: "1 month", category: "health", nextDue: "2026-05-15", source: "QA Seed", chargedToType: "card", chargedToId: "qa-amex-delta", linkedCardId: "qa-amex-delta", chargedTo: "Delta SkyMiles Gold Business Card" },
  { id: "qa-youtube", name: "YouTube Premium", amount: 7.99, interval: 1, intervalUnit: "months", cadence: "1 month", category: "streaming", nextDue: "2026-05-17", source: "QA Seed", chargedToType: "card", chargedToId: "qa-amex-delta", linkedCardId: "qa-amex-delta", chargedTo: "Delta SkyMiles Gold Business Card" },
  { id: "qa-ezpass", name: "Dad / EZPass", amount: 52.5, interval: 1, intervalUnit: "weeks", cadence: "1 week", category: "transport", nextDue: "2026-05-20", source: "QA Seed", chargedToType: "bank", chargedToId: "qa-checking-360", chargedTo: "360 Checking" },
  { id: "qa-vape", name: "Vape Bulk Order", amount: 188, interval: 3, intervalUnit: "weeks", cadence: "3 weeks", category: "shopping", nextDue: "2026-05-20", source: "QA Seed", chargedToType: "bank", chargedToId: "qa-savings-ally", chargedTo: "Savings Account" },
  { id: "qa-google-ai", name: "Google AI Pro", amount: 20, interval: 1, intervalUnit: "months", cadence: "1 month", category: "software", nextDue: "2026-05-23", source: "QA Seed", chargedToType: "card", chargedToId: "qa-amex-delta", linkedCardId: "qa-amex-delta", chargedTo: "Delta SkyMiles Gold Business Card" },
  { id: "qa-icloud", name: "iCloud+", amount: 2.99, interval: 1, intervalUnit: "months", cadence: "1 month", category: "cloud", nextDue: "2026-05-23", source: "QA Seed", chargedToType: "card", chargedToId: "qa-amex-delta", linkedCardId: "qa-amex-delta", chargedTo: "Delta SkyMiles Gold Business Card" },
  { id: "qa-active-fit", name: "Gym (Active & Fit Direct)", amount: 29.26, interval: 1, intervalUnit: "months", cadence: "1 month", category: "fitness", nextDue: "2026-05-28", source: "QA Seed", chargedToType: "card", chargedToId: "qa-amex-delta", linkedCardId: "qa-amex-delta", chargedTo: "Delta SkyMiles Gold Business Card" },
  { id: "qa-haircut", name: "Haircut (cash)", amount: 45, interval: 2, intervalUnit: "weeks", cadence: "2 weeks", category: "personal care", nextDue: "2026-05-28", source: "QA Seed", chargedToType: "bank", chargedToId: "qa-checking-360", chargedTo: "360 Checking" },
  { id: "qa-hevy", name: "Hevy Pro", amount: 2.99, interval: 1, intervalUnit: "months", cadence: "1 month", category: "fitness", nextDue: "2026-06-01", source: "QA Seed", chargedToType: "card", chargedToId: "qa-amex-delta", linkedCardId: "qa-amex-delta", chargedTo: "Delta SkyMiles Gold Business Card" },
  { id: "qa-spotify", name: "Spotify Student", amount: 5.99, interval: 1, intervalUnit: "months", cadence: "1 month", category: "music", nextDue: "2026-06-01", source: "QA Seed", chargedToType: "card", chargedToId: "qa-amex-delta", linkedCardId: "qa-amex-delta", chargedTo: "Delta SkyMiles Gold Business Card" },
  { id: "qa-sirius", name: "Sirius XM", amount: 5.99, interval: 1, intervalUnit: "months", cadence: "1 month", category: "music", nextDue: "2026-06-04", source: "QA Seed", chargedToType: "card", chargedToId: "qa-amex-delta", linkedCardId: "qa-amex-delta", chargedTo: "Delta SkyMiles Gold Business Card" },
  { id: "qa-acura", name: "Acura Payment", amount: 682, interval: 1, intervalUnit: "months", cadence: "1 month", category: "auto", nextDue: "2026-06-08", source: "QA Seed", chargedToType: "bank", chargedToId: "qa-savings-ally", chargedTo: "Savings Account" },
  { id: "qa-chatgpt", name: "ChatGPT Pro", amount: 19.99, interval: 1, intervalUnit: "months", cadence: "1 month", category: "software", nextDue: "2026-06-12", source: "QA Seed", chargedToType: "card", chargedToId: "qa-amex-delta", linkedCardId: "qa-amex-delta", chargedTo: "Delta SkyMiles Gold Business Card" },
  { id: "qa-hims", name: "Hims", amount: 175, interval: 5, intervalUnit: "months", cadence: "5 months", category: "health", nextDue: "2026-08-15", source: "QA Seed", chargedToType: "card", chargedToId: "qa-amex-delta", linkedCardId: "qa-amex-delta", chargedTo: "Delta SkyMiles Gold Business Card" },
  { id: "qa-geico", name: "Geico Auto Insurance", amount: 1600, interval: 6, intervalUnit: "months", cadence: "6 months", category: "insurance", nextDue: "2026-11-06", source: "QA Seed", chargedToType: "bank", chargedToId: "qa-savings-ally", chargedTo: "Savings Account" },
];

export const FULL_PROFILE_QA_STORAGE: BackupData = {
  "financial-config": FULL_PROFILE_QA_CONFIG as unknown as BackupData[string],
  "bank-accounts": FULL_PROFILE_QA_BANKS as unknown as BackupData[string],
  "card-portfolio": FULL_PROFILE_QA_CARDS as unknown as BackupData[string],
  renewals: FULL_PROFILE_QA_RENEWALS as unknown as BackupData[string],
  "ai-provider": "backend",
  "ai-model": "gpt-5.4-nano",
  "ai-consent-accepted": true,
  "personal-rules": "Prioritize cash safety first, then highest-interest debt payoff.",
  "onboarding-complete": true,
  "current-audit": null,
  "audit-history": [],
  "move-states": {},
};

export async function applyFullProfileQaSeed(db: { set: (key: string, value: unknown) => Promise<unknown> | unknown }) {
  for (const [key, value] of Object.entries(FULL_PROFILE_QA_STORAGE)) {
    await db.set(key, value);
  }
  await db.set(FULL_PROFILE_QA_ACTIVE_KEY, true);
}

const FULL_PROFILE_QA_CARD_IDS = new Set(FULL_PROFILE_QA_CARDS.map((card) => String(card.id || "").trim()).filter(Boolean));
const FULL_PROFILE_QA_BANK_IDS = new Set(FULL_PROFILE_QA_BANKS.map((account) => String(account.id || "").trim()).filter(Boolean));
const FULL_PROFILE_QA_RENEWAL_IDS = new Set(FULL_PROFILE_QA_RENEWALS.map((renewal) => String(renewal.id || "").trim()).filter(Boolean));

export function isFullProfileQaCard(card?: Partial<Card> | null) {
  return FULL_PROFILE_QA_CARD_IDS.has(String(card?.id || "").trim());
}

export function isFullProfileQaBankAccount(account?: Partial<BankAccount> | null) {
  return FULL_PROFILE_QA_BANK_IDS.has(String(account?.id || "").trim());
}

export function isFullProfileQaRenewal(renewal?: Partial<Renewal> | null) {
  const renewalId = String(renewal?.id || "").trim();
  return FULL_PROFILE_QA_RENEWAL_IDS.has(renewalId) || String(renewal?.source || "").trim() === "QA Seed";
}

export function stripFullProfileQaRecords({
  cards = [],
  bankAccounts = [],
  renewals = [],
}: {
  cards?: Card[];
  bankAccounts?: BankAccount[];
  renewals?: Renewal[];
}) {
  const filteredCards = cards.filter((card) => !isFullProfileQaCard(card));
  const filteredBankAccounts = bankAccounts.filter((account) => !isFullProfileQaBankAccount(account));
  const filteredRenewals = renewals.filter((renewal) => !isFullProfileQaRenewal(renewal));

  return {
    cards: filteredCards,
    bankAccounts: filteredBankAccounts,
    renewals: filteredRenewals,
    removedCardCount: cards.length - filteredCards.length,
    removedBankAccountCount: bankAccounts.length - filteredBankAccounts.length,
    removedRenewalCount: renewals.length - filteredRenewals.length,
  };
}

export function shouldRecoverFromFullProfileQaSeed({
  qaSeedActive = false,
  cards = [],
  bankAccounts = [],
  renewals = [],
  plaidConnections = [],
}: {
  qaSeedActive?: boolean;
  cards?: Card[];
  bankAccounts?: BankAccount[];
  renewals?: Renewal[];
  plaidConnections?: Array<{ id?: string | null }>;
}) {
  const hasPlaidConnections = plaidConnections.some((connection) => String(connection?.id || "").trim());
  if (!hasPlaidConnections) return false;

  const hasLocalPlaidLinks =
    cards.some((card) => card?._plaidAccountId || card?._plaidConnectionId) ||
    bankAccounts.some((account) => account?._plaidAccountId || account?._plaidConnectionId);
  if (hasLocalPlaidLinks) return false;

  const stripped = stripFullProfileQaRecords({ cards, bankAccounts, renewals });
  const removedFixtureCount =
    stripped.removedCardCount + stripped.removedBankAccountCount + stripped.removedRenewalCount;

  return qaSeedActive || removedFixtureCount > 0;
}
