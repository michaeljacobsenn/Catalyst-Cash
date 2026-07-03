export function optionalNumber(value: string) {
  if (value === "") return null;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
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
  return !!(
    addBankForm.bank &&
    (addBankForm.productName === "__other__"
      ? addBankForm.customName?.trim()
      : addBankForm.productName?.trim())
  );
}

export function buildBankPayload(addBankForm: ReturnType<typeof createInitialBankForm>) {
  return {
    bank: addBankForm.bank,
    accountType: addBankForm.accountType,
    name: (addBankForm.productName === "__other__"
      ? addBankForm.customName
      : addBankForm.productName
    ).trim(),
    balance: addBankForm.balance === "" ? null : optionalNumber(addBankForm.balance) ?? 0,
    apy: optionalNumber(addBankForm.apy),
    notes: addBankForm.notes,
  };
}
