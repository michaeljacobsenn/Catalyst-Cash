import {
  getBrandAssetRegistry,
  type OfficialBrandIcon,
} from "./brandAssetRegistryCatalog.js";

export type { OfficialBrandIcon } from "./brandAssetRegistryCatalog.js";

export function getOfficialBrandIcon(identifier: string | null | undefined): OfficialBrandIcon | null {
  if (!identifier) return null;
  return getBrandAssetRegistry().officialIcons[identifier] || null;
}
