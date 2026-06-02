export function getOtherAssetSourceId(asset = {}, index = 0) {
  return `other-asset:${asset?.id || `${index}:${String(asset?.name || "asset").trim().toLowerCase()}`}`;
}

export function getDebtSourceId(debt = {}, index = 0) {
  return `non-card-debt:${debt?.id || debt?._plaidAccountId || `${index}:${String(debt?.name || "debt").trim().toLowerCase()}`}`;
}
