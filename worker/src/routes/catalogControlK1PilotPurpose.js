// An independently approved final candidate may pin one exact purpose core.
// Runtime bindings can further restrict that build but cannot reopen publication.
export const C341_WORKER_PURPOSE_CORE_ID = null;
export const C341_WORKER_PURPOSE_BINDING = "CATALOG_K1_SUPERVISED_PILOT_PURPOSE_SHA256";
export const C341_PUBLIC_HOLD = "catalog_held_for_supervised_pilot";

export function c341PublicCatalogHeld() {
  return C341_WORKER_PURPOSE_CORE_ID !== null;
}
