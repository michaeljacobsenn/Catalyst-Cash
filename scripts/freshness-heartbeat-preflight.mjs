// Local compatibility preflight only: no Worker deployment, network channel, or readiness claim.
import { requireValue } from "./freshness-notification-outbox.mjs";

function responseStatus(response) {
  return Number.isInteger(response?.status) && response.status >= 100 && response.status <= 599
    ? response.status : null;
}

export async function preflightSyntheticCatalogControlHeartbeat({ heartbeat, intake }) {
  requireValue(intake?.mode === "SYNTHETIC" && typeof intake.submit === "function", "LIVE_TRANSPORT_PROHIBITED");
  requireValue(heartbeat && typeof heartbeat === "object" && !Array.isArray(heartbeat), "INVALID_SYNTHETIC_HEARTBEAT");
  let response;
  try {
    response = await intake.submit(structuredClone(heartbeat));
  } catch {
    return Object.freeze({ status: "REFUSED", scope: "LOCAL_SYNTHETIC_PREP", reason: "FAKE_INTAKE_UNAVAILABLE", operationalReady: false, deliveryProof: "NONE" });
  }
  const status = responseStatus(response);
  if (status === null) return Object.freeze({ status: "REFUSED", scope: "LOCAL_SYNTHETIC_PREP", reason: "FAKE_INTAKE_RESPONSE_INVALID", operationalReady: false, deliveryProof: "NONE" });
  let body = null;
  try { body = await response.json(); } catch { /* Non-JSON responses retain null and fail closed below. */ }
  if (status >= 200 && status < 300 && body?.ok === true) {
    return Object.freeze({ status: "SCOPED_COMPATIBLE", scope: "LOCAL_SYNTHETIC_PREP", reason: "FAKE_INTAKE_ACCEPTED", operationalReady: false, deliveryProof: "NONE" });
  }
  return Object.freeze({ status: "REFUSED", scope: "LOCAL_SYNTHETIC_PREP", reason: "FAKE_INTAKE_REJECTED_" + status, operationalReady: false, deliveryProof: "NONE" });
}
