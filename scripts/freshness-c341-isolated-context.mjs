import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { compiledC341IsolatedTarget } from "../shared/c341IsolatedPilotTarget.js";
import { readC341AdoptedProgramme } from "./freshness-k1-pilot-purpose.mjs";
import { readAnchorRenewalConfiguration } from "./freshness-pilot-anchor-renewal.mjs";

function refuse() {
  throw new Error("C341_ISOLATED_TARGET_NOT_ADOPTED");
}

/** A compiled destination cannot be selected by input. Read its same protected main adoption. */
export function readC341IsolatedMacContext({ stateRoot, renewalRoot, endpoint } = {}) {
  const target = compiledC341IsolatedTarget();
  if (!target) return null;
  const programme = readC341AdoptedProgramme();
  const bytes = Buffer.from(target.publicKeySpki, "base64url");
  if (bytes.toString("base64url") !== target.publicKeySpki
    || createHash("sha256").update(bytes).digest("hex") !== target.signingPublicSpkiSha256
    || !programme || programme.descriptor?.schemaVersion !== 2
    || programme.descriptor.core?.isolatedTargetDigest !== target.targetDigest
    || programme.descriptor.purposeCoreId !== target.purposeCoreId
    || (renewalRoot !== undefined && programme.renewalRoot !== renewalRoot)
    || (stateRoot !== undefined && readAnchorRenewalConfiguration(programme.renewalRoot).stateRoot !== stateRoot)
    || (endpoint !== undefined && endpoint !== target.origin)) refuse();
  return Object.freeze({ target, programme, keyId: target.signingKeyId,
    pinnedKeys: Object.freeze({ [target.signingKeyId]: target.publicKeySpki }) });
}

/** Only the adopted target's flat, purpose-bound references work with the existing credential reader. */
export function c341IsolatedRoleFile(target, role) {
  if (!/^[a-f0-9]{64}$/u.test(target?.targetDigest ?? "") || !/^c341-isolated-[a-z0-9-]+$/u.test(role)) refuse();
  return path.join(os.homedir(), ".config", "catalystcash", "freshness", target.targetDigest + "-" + role);
}

export function assertC341IsolatedRole(target, reference, role, scheme = "") {
  if (target && reference !== scheme + c341IsolatedRoleFile(target, role)) refuse();
}
