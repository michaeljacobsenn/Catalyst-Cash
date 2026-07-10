export function getCatalogArtCoverageKeys(rewardsCatalog = {}) {
  return Object.keys(rewardsCatalog)
    .filter((key) => !rewardsCatalog[key]?.variantOf && !rewardsCatalog[key]?.abstract)
    .sort((left, right) => left.localeCompare(right));
}
