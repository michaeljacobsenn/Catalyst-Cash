import bundledPayload from "../../../catalog/sections/brand-asset-registry.json" with { type: "json" };

export type OfficialBrandIcon = {
  source: "simple-icons" | "iconify-logos";
  title: string;
  path: string;
  viewBox: string;
  fill?: string;
  background: string;
  border?: string;
  scale: number;
};

export type BrandAssetRegistrySnapshot = {
  schemaVersion: 1;
  dataVersion: string;
  domains: {
    merchant: Record<string, string>;
    institution: Record<string, string>;
    issuer: Record<string, string>;
    asset: Record<string, string>;
  };
  institutionAliases: Record<string, string>;
  domainMetadata: Record<string, { needsLightPlate: boolean }>;
  officialIcons: Record<string, OfficialBrandIcon>;
};

function freezeSnapshot<T>(value: T): T {
  if (Array.isArray(value)) {
    value.forEach(freezeSnapshot);
    return Object.freeze(value);
  }
  if (value && typeof value === "object") {
    Object.values(value).forEach(freezeSnapshot);
    return Object.freeze(value);
  }
  return value;
}

const BUNDLED_BRAND_ASSET_REGISTRY = freezeSnapshot(
  bundledPayload as BrandAssetRegistrySnapshot,
);
let activeBrandAssetRegistry = BUNDLED_BRAND_ASSET_REGISTRY;

export function getBrandAssetRegistry() {
  return activeBrandAssetRegistry;
}

export function replaceValidatedBrandAssetRegistry(snapshot: BrandAssetRegistrySnapshot) {
  activeBrandAssetRegistry = freezeSnapshot(snapshot);
}

export function resetBrandAssetRegistryForTests() {
  activeBrandAssetRegistry = BUNDLED_BRAND_ASSET_REGISTRY;
}
