import {
  parseManualBankApy,
  parseManualBankBalance,
  parseManualFinancialInput,
} from "../../manualFinancialInput.js";

export function optionalNumber(value: string) {
  const parsed = parseManualFinancialInput(value);
  return parsed.valid ? parsed.value : null;
}

export function optionalInteger(value: string) {
  if (value === "") return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

export function createInitialCardForm() {
  return {
    institution: "",
    cardChoice: "",
    customName: "",
    nickname: "",
    balance: "",
    limit: "",
    annualFee: "",
    ownedSince: "",
    apr: "",
    hasPromoApr: false,
    promoAprAmount: "",
    promoAprExp: "",
    annualFeeDue: "",
    annualFeeWaived: false,
    statementCloseDay: "",
    paymentDueDay: "",
    minPayment: "",
    notes: "",
    selectedBonusCategories: [] as string[],
    activeRotatingCategories: [] as string[],
    activeHighestSpendCategories: [] as string[],
  };
}

export function createInitialBankForm() {
  return {
    bank: "",
    accountType: "checking",
    productName: "",
    customName: "",
    balance: "",
    apy: "",
    notes: "",
  };
}

export function createInitialGoalForm() {
  return { name: "", targetAmount: "", currentAmount: "", targetDate: "" };
}

export function createInitialDebtForm() {
  return {
    name: "",
    type: "personal",
    balance: "",
    apr: "",
    minPayment: "",
    originalCreditor: "",
    collectionAgency: "",
    collectionStatus: "active",
  };
}

export function createInitialAssetForm() {
  return { name: "", value: "", liquid: false };
}

export function canSubmitBankForm(addBankForm: ReturnType<typeof createInitialBankForm>) {
  const balance = parseManualBankBalance(addBankForm.balance);
  const apy = parseManualBankApy(addBankForm.apy);
  return !!(
    addBankForm.bank &&
    (addBankForm.productName === "__other__"
      ? addBankForm.customName?.trim()
      : addBankForm.productName?.trim()) &&
    balance.valid &&
    apy.valid
  );
}

export function buildBankPayload(
  addBankForm: ReturnType<typeof createInitialBankForm>,
  observedAt = new Date().toISOString()
) {
  const parsedBalance = parseManualBankBalance(addBankForm.balance);
  const parsedApy = parseManualBankApy(addBankForm.apy);
  const balance = parsedBalance.valid ? parsedBalance.value : null;
  const apy = parsedApy.valid ? parsedApy.value : null;
  return {
    bank: addBankForm.bank,
    accountType: addBankForm.accountType,
    name: (addBankForm.productName === "__other__"
      ? addBankForm.customName
      : addBankForm.productName
    ).trim(),
    balance,
    apy,
    ...(parsedBalance.valid && parsedBalance.value !== null ? { balanceObservedAt: observedAt } : {}),
    ...(parsedApy.valid && parsedApy.value !== null ? { apyObservedAt: observedAt } : {}),
    notes: addBankForm.notes,
  };
}
