function normalizedCurrency(value: unknown) {
  const currency = String(value || "").trim().toUpperCase();
  return /^[A-Z][A-Z0-9_]{1,39}$/.test(currency) ? currency : null;
}

export function resolveSignupBonusFormRewardCurrency({
  sourceKind,
  formRewardCurrency,
  cardId,
  existingCardId,
  existingRewardCurrency,
  inferredCardCurrency,
}: {
  sourceKind: "catalog" | "manual";
  formRewardCurrency?: unknown;
  cardId?: unknown;
  existingCardId?: unknown;
  existingRewardCurrency?: unknown;
  inferredCardCurrency?: unknown;
}) {
  const formCurrency = normalizedCurrency(formRewardCurrency);
  // Catalog denomination is an offer fact. Never replace it with the card's
  // everyday earn currency (for example, a cash offer on a points card).
  if (sourceKind === "catalog") return formCurrency;

  // A manual choice is an explicit offer fact and outranks card inference.
  if (formCurrency) return formCurrency;

  const sameExistingCard = Boolean(
    String(cardId || "").trim() &&
    String(cardId || "").trim() === String(existingCardId || "").trim()
  );
  if (sameExistingCard) {
    const existingCurrency = normalizedCurrency(existingRewardCurrency);
    if (existingCurrency) return existingCurrency;
  }
  return normalizedCurrency(inferredCardCurrency);
}
