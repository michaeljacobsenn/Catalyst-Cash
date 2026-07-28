const CURRENCY_PATTERN = /^[A-Z]{3}$/;
const MAX_ANNUAL_FEE = 100_000;
const hasOwn = (value, key) => Object.prototype.hasOwnProperty.call(value, key);

function normalizeCurrencyCode(value, fallback = "") {
  const normalized = String(value || fallback || "").trim().toUpperCase();
  return CURRENCY_PATTERN.test(normalized) ? normalized : "";
}

function normalizeAnnualFeeAmount(value) {
  if (value == null || value === "") return null;
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 && amount <= MAX_ANNUAL_FEE
    ? Math.round(amount * 100) / 100
    : null;
}

function isAllowedUserConfirmedAnnualFee(record, currencyCode) {
  const requestedCurrency = normalizeCurrencyCode(currencyCode);
  const storedCurrency = normalizeCurrencyCode(
    record?.annualFeeCurrencyCode ?? record?.currencyCode
  );
  return record?.annualFeeSource === "user_confirmed"
    && requestedCurrency !== ""
    && storedCurrency === requestedCurrency
    && normalizeAnnualFeeAmount(record?.annualFee ?? record?.amount) != null;
}

export function sanitizeAnnualFeeCard(card, currencyCode) {
  if (!card || typeof card !== "object" || Array.isArray(card)) return card;
  const hasAnnualFeeData = [
    "annualFee",
    "annualFeeSource",
    "annualFeeCurrencyCode",
    "annualFeeRecordBinding",
  ].some((key) => hasOwn(card, key));
  if (!hasAnnualFeeData) return { ...card };
  if (isAllowedUserConfirmedAnnualFee(card, currencyCode)) {
    return {
      ...card,
      annualFee: normalizeAnnualFeeAmount(card.annualFee),
      annualFeeSource: "user_confirmed",
      annualFeeCurrencyCode: normalizeCurrencyCode(card.annualFeeCurrencyCode),
      annualFeeRecordBinding: null,
    };
  }
  return {
    ...card,
    annualFee: null,
    annualFeeSource: null,
    annualFeeCurrencyCode: null,
    annualFeeRecordBinding: null,
  };
}

export function sanitizeAnnualFeeCards(cards, currencyCode) {
  return Array.isArray(cards)
    ? cards.map((card) => sanitizeAnnualFeeCard(card, currencyCode))
    : [];
}

function isCardAnnualFeeRenewal(renewal) {
  if (!renewal || typeof renewal !== "object") return false;
  const category = String(renewal.category || "").trim().toLowerCase();
  const name = String(renewal.name || "");
  return renewal.isCardAF === true
    || renewal.annualFeeSource != null
    || category === "af"
    || /\bannual\s+fee\b/i.test(name);
}

function sanitizeRenewalCollection(renewals, currencyCode) {
  const items = [];
  let removedCount = 0;
  for (const renewal of Array.isArray(renewals) ? renewals : []) {
    if (!renewal || typeof renewal !== "object") continue;
    if (!isCardAnnualFeeRenewal(renewal)) {
      items.push({ ...renewal });
      continue;
    }
    if (!isAllowedUserConfirmedAnnualFee(renewal, currencyCode)) {
      removedCount += 1;
      continue;
    }
    items.push({
      ...renewal,
      amount: normalizeAnnualFeeAmount(renewal.amount ?? renewal.annualFee),
      annualFeeSource: "user_confirmed",
      currencyCode: normalizeCurrencyCode(
        renewal.currencyCode ?? renewal.annualFeeCurrencyCode
      ),
    });
  }
  return { items, removedCount };
}

export function sanitizeAnnualFeeRenewals(renewals, currencyCode) {
  return sanitizeRenewalCollection(renewals, currencyCode).items;
}

function normalizeCardName(value) {
  return String(value || "").trim().toLowerCase();
}

function sanitizeCardRetentionReview(review, safeCards, currencyCode) {
  if (!review || typeof review !== "object" || Array.isArray(review)) return review;
  const cardsByName = new Map(
    safeCards
      .filter((card) => card && typeof card === "object")
      .map((card) => [normalizeCardName(card.name), card])
      .filter(([name]) => Boolean(name))
  );
  const findings = (Array.isArray(review.findings) ? review.findings : []).map((finding) => {
    if (!finding || typeof finding !== "object") return finding;
    const safeCard = cardsByName.get(normalizeCardName(finding.cardName));
    const allowedAmount = isAllowedUserConfirmedAnnualFee(safeCard, currencyCode)
      ? normalizeAnnualFeeAmount(safeCard.annualFee)
      : null;
    const findingAmount = normalizeAnnualFeeAmount(finding.annualFee);
    if (allowedAmount != null
      && finding.annualFeeKnown === true
      && findingAmount === allowedAmount) {
      return { ...finding, annualFee: allowedAmount };
    }
    return {
      ...finding,
      verdict: finding.verdict === "close_candidate" || finding.verdict === "downgrade_candidate"
        ? "monitor"
        : finding.verdict,
      reasons: [
        "Annual-fee evidence was withheld by the server; verify the amount before monetary retention guidance.",
      ],
      blockers: [
        ...(Array.isArray(finding.blockers) ? finding.blockers : []),
        "Annual-fee amount is not server-eligible.",
      ],
      annualFee: 0,
      annualFeeKnown: false,
      annualFeeWaived: false,
      netFeeCost: null,
    };
  });
  return {
    ...review,
    findings,
    notes: (Array.isArray(review.notes) ? review.notes : [])
      .filter((note) => !/annual\s+fee|\bfee\b/i.test(String(note || ""))),
  };
}

function sanitizeBriefRenewals(renewals, currencyCode) {
  if (!renewals || typeof renewals !== "object" || Array.isArray(renewals)) {
    return renewals;
  }
  const sanitized = sanitizeRenewalCollection(renewals.items, currencyCode);
  const result = { ...renewals, items: sanitized.items };
  if (sanitized.removedCount > 0) {
    result.monthlyEstimate = sanitized.items.reduce((sum, item) => {
      const monthly = Number(item?.monthlyAmount);
      return sum + (Number.isFinite(monthly) ? monthly : 0);
    }, 0);
  }
  if (Array.isArray(renewals.stacks)) {
    result.stacks = renewals.stacks
      .map((stack) => {
        const children = sanitizeRenewalCollection(stack?.children, currencyCode);
        if (children.items.length === 0 && children.removedCount > 0) return null;
        return {
          ...stack,
          children: children.items,
          ...(children.removedCount > 0
            ? {
                childCount: children.items.length,
                total: children.items.reduce((sum, child) => {
                  const amount = Number(child?.amount);
                  return sum + (Number.isFinite(amount) ? amount : 0);
                }, 0),
              }
            : {}),
        };
      })
      .filter(Boolean);
  }
  return result;
}

function sanitizeNearTerm(nearTerm, currencyCode) {
  if (!nearTerm || typeof nearTerm !== "object" || Array.isArray(nearTerm)) {
    return nearTerm;
  }
  const sanitized = sanitizeRenewalCollection(nearTerm.items, currencyCode);
  if (sanitized.removedCount === 0) return { ...nearTerm, items: sanitized.items };
  const sourceMap = new Map();
  for (const item of sanitized.items) {
    const label = item.chargedTo || "Unassigned";
    const current = sourceMap.get(label) || { label, total: 0, itemCount: 0, nextDue: null };
    current.total += Number(item.amount) || 0;
    current.itemCount += 1;
    if (!current.nextDue || (item.nextDue && item.nextDue < current.nextDue)) {
      current.nextDue = item.nextDue || null;
    }
    sourceMap.set(label, current);
  }
  return {
    ...nearTerm,
    items: sanitized.items,
    totalDue14Days: sanitized.items.reduce((sum, item) => sum + (Number(item.amount) || 0), 0),
    byFundingSource: [...sourceMap.values()],
  };
}

function sanitizeFinancialBrief(financialBrief, currencyCode) {
  if (!financialBrief || typeof financialBrief !== "object" || Array.isArray(financialBrief)) {
    return financialBrief;
  }
  const hasCards = Array.isArray(financialBrief.cards);
  const safeCards = hasCards
    ? sanitizeAnnualFeeCards(financialBrief.cards, currencyCode)
    : [];
  return {
    ...financialBrief,
    ...(hasCards ? { cards: safeCards } : {}),
    ...(hasOwn(financialBrief, "renewals")
      ? { renewals: sanitizeBriefRenewals(financialBrief.renewals, currencyCode) }
      : {}),
    ...(hasOwn(financialBrief, "nearTerm")
      ? { nearTerm: sanitizeNearTerm(financialBrief.nearTerm, currencyCode) }
      : {}),
    ...(hasOwn(financialBrief, "cardReview")
      ? {
          cardReview: sanitizeCardRetentionReview(
            financialBrief.cardReview,
            safeCards,
            currencyCode
          ),
        }
      : {}),
  };
}

export function sanitizeAnnualFeePromptContext(context = {}, fallbackCurrencyCode = "USD") {
  if (!context || typeof context !== "object" || Array.isArray(context)) return {};
  const currencyCode = normalizeCurrencyCode(
    context?.financialConfig?.currencyCode
      ?? context?.financialBrief?.currencyCode
      ?? fallbackCurrencyCode,
    "USD"
  );
  const hasCards = Array.isArray(context.cards);
  const cards = hasCards ? sanitizeAnnualFeeCards(context.cards, currencyCode) : [];
  const hasFinancialBrief = hasOwn(context, "financialBrief");
  const financialBrief = hasFinancialBrief
    ? sanitizeFinancialBrief(context.financialBrief, currencyCode)
    : undefined;
  const reviewCards = financialBrief?.cards?.length ? financialBrief.cards : cards;
  const computedStrategy = context.computedStrategy
    && typeof context.computedStrategy === "object"
    && !Array.isArray(context.computedStrategy)
    ? {
        ...context.computedStrategy,
        ...(Array.isArray(context.computedStrategy.strategyCards)
          ? {
              strategyCards: sanitizeAnnualFeeCards(
                context.computedStrategy.strategyCards,
                currencyCode
              ),
            }
          : {}),
      }
    : context.computedStrategy;
  return {
    ...context,
    ...(hasCards ? { cards } : {}),
    ...(hasOwn(context, "renewals")
      ? { renewals: sanitizeAnnualFeeRenewals(context.renewals, currencyCode) }
      : {}),
    ...(hasFinancialBrief ? { financialBrief } : {}),
    ...(hasOwn(context, "computedStrategy") ? { computedStrategy } : {}),
    ...(hasOwn(context, "cardRetentionReview")
      ? {
          cardRetentionReview: sanitizeCardRetentionReview(
            context.cardRetentionReview,
            reviewCards,
            currencyCode
          ),
        }
      : {}),
  };
}
