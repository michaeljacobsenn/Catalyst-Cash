export function getOtherAssetSourceId(asset = {}, index = 0) {
  return `other-asset:${asset?.id || `${index}:${String(asset?.name || "asset").trim().toLowerCase()}`}`;
}
