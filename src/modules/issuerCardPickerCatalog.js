import bundledPayload from "../../catalog/sections/issuer-card-picker.json" with { type: "json" };

function freezeSnapshot(value) {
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

function createCatalogView(snapshot) {
  return Object.freeze({
    lastUpdated: snapshot.lastUpdated,
    issuers: snapshot.issuers,
    popular: snapshot.popular,
  });
}

const BUNDLED_ISSUER_CARD_PICKER = freezeSnapshot(bundledPayload);
let activeIssuerCardPicker = BUNDLED_ISSUER_CARD_PICKER;

export let INSTITUTIONS = activeIssuerCardPicker.institutions;
export let DEFAULT_CATALOG = createCatalogView(activeIssuerCardPicker);
export let DEFAULT_POPULAR = activeIssuerCardPicker.popular;

function activateSnapshot(snapshot) {
  activeIssuerCardPicker = freezeSnapshot(snapshot);
  INSTITUTIONS = activeIssuerCardPicker.institutions;
  DEFAULT_CATALOG = createCatalogView(activeIssuerCardPicker);
  DEFAULT_POPULAR = activeIssuerCardPicker.popular;
}

export function getIssuerCardPicker() {
  return activeIssuerCardPicker;
}

export function replaceValidatedIssuerCardPicker(snapshot) {
  activateSnapshot(snapshot);
}

export function resetIssuerCardPickerForTests() {
  activateSnapshot(BUNDLED_ISSUER_CARD_PICKER);
}
