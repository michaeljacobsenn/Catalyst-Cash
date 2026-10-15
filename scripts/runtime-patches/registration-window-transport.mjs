// Registration-only transform of the original archive producer; ordinary native roots never accept it.
import crypto from "node:crypto";
export const ORIGINAL_REGISTRATION_TRANSPORT_SHA256 = "25e02028ff71b2a8639de4d68a8f3c5f84d3cba9761f4d3d12359d5ba270669f";
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
export function registrationWindowTransport(original) {
  if (hash(original) !== ORIGINAL_REGISTRATION_TRANSPORT_SHA256) throw new Error("REGISTRATION_ORIGINAL_TRANSPORT_REQUIRED");
  let text = original.toString("utf8");
  const replace = (before, after) => {
    if (text.split(before).length !== 2) throw new Error("REGISTRATION_TRANSFORM_ANCHOR");
    text = text.replace(before, after);
  };
  replace('import https from "node:https";', 'import https from "node:https";\nimport { currentRegistrationIdentity } from "./registration-window-context.mjs";');
  replace('await requestScheduler(hostname, runAttempt, { deadlineAt })',
    'await requestScheduler(hostname, runAttempt, { deadlineAt, registrationUrl: cacheKey })');
  replace('      protocol: "https:",', '      agent: false,\n      rejectUnauthorized: true,\n      protocol: "https:",');
  replace('  if (redirectCount > MAX_REDIRECTS) throw new Error("FETCH_REDIRECT_LIMIT");',
    '  if (!currentRegistrationIdentity()) throw new Error("REGISTRATION_IDENTITY_REQUIRED");\n  if (redirectCount > 1) throw new Error("FETCH_REDIRECT_LIMIT");\n  if (conditionalCache !== null || retryOptions.maximumAttempts !== 1 || maximumBytes !== MAX_RESPONSE_BYTES) throw new Error("REGISTRATION_FIXED_BODY_PROFILE_REQUIRED");');
  return Buffer.from(text);
}
