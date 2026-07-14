import { parseBrandAssetRegistryPayload } from "../../../shared/otaDataSections.js";
import { replaceValidatedBrandAssetRegistry } from "./brandAssetRegistryCatalog.js";

export function injectBrandAssetRegistryPayload(payload: unknown) {
  const result = parseBrandAssetRegistryPayload(payload);
  if (!result.ok) return false;
  replaceValidatedBrandAssetRegistry(result.value);
  return true;
}
