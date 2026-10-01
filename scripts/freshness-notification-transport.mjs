// Provider adapters are explicit and injected; no ambient fetch or live credential discovery.
//
// The implementation moved to `shared/catalogEmailNotice.js` so the Worker can use the same
// adapter without pulling this lane's Node-only dependencies into its bundle. This file stays
// as the Mac lane's import path; the behaviour is the same module, not a copy of it.
export {
  createResendEmailTransport,
  createSyntheticEmailTransport,
  normalizeSyntheticEmailRequest,
  normalizeSyntheticEmailResult,
  RESEND_IDEMPOTENCY_SAFE_WINDOW_MS,
} from "../shared/catalogEmailNotice.js";
