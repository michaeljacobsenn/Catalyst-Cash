import { parseIssuerCardPickerPayload } from "../../shared/otaDataSections.js";
import { replaceValidatedIssuerCardPicker } from "./issuerCardPickerCatalog.js";

export function injectIssuerCardPickerPayload(payload, options = {}) {
  const result = parseIssuerCardPickerPayload(payload, options);
  if (!result.ok) return false;
  replaceValidatedIssuerCardPicker(result.value);
  return true;
}
