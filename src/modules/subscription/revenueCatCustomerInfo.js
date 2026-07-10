import { Capacitor } from "@capacitor/core";
import { Purchases } from "@revenuecat/purchases-capacitor";

import { log } from "../logger.js";
import { applyCustomerInfo, initRevenueCat } from "../revenuecat.js";

const ENTITLEMENT_ID = "Catalyst Cash Pro";
const TIMEOUT_MS = 1500;

function getE2EMock() {
  return globalThis.__E2E_REVENUECAT__ || (typeof window !== "undefined" ? window.__E2E_REVENUECAT__ : null);
}

function unwrap(payload) {
  if (!payload || typeof payload !== "object") return null;
  return payload.customerInfo && typeof payload.customerInfo === "object" ? payload.customerInfo : payload;
}

async function withTimeout(factory) {
  let timer;
  return Promise.race([
    Promise.resolve().then(factory),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("RevenueCat getCustomerInfo timed out")), TIMEOUT_MS);
    }),
  ]).finally(() => clearTimeout(timer));
}

export async function refreshRevenueCatCustomerInfo() {
  const e2eMock = getE2EMock();
  if (e2eMock?.customerInfo) {
    const mocked = typeof e2eMock.customerInfo === "function"
      ? await e2eMock.customerInfo({ entitlementId: ENTITLEMENT_ID })
      : e2eMock.customerInfo;
    const customerInfo = unwrap(mocked);
    if (customerInfo) await applyCustomerInfo(customerInfo);
    return customerInfo;
  }
  const nativeIos = Capacitor.isNativePlatform() && Capacitor.getPlatform() === "ios";
  if (!nativeIos || !String(import.meta.env.VITE_REVENUECAT_KEY || "").trim()) return null;
  await initRevenueCat();

  try {
    const { customerInfo } = await withTimeout(() => Purchases.getCustomerInfo());
    await applyCustomerInfo(customerInfo);
    return unwrap(customerInfo);
  } catch {
    log.error("revenuecat", "Error refreshing customer info");
    return null;
  }
}
