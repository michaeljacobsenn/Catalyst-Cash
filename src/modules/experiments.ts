import { getAppConfig, getExperimentConfig, getFlag } from "./appConfig.js";
import { getOrCreateDeviceId } from "./subscription.js";

export type ExperimentArm = "control" | "treatment" | "off";

type ExperimentConfig = {
  enabled?: boolean;
  rolloutPct?: number;
  salt?: string;
};

const EXPERIMENT_FLAG_GATES: Record<string, string> = {
  paywallProofLed: "paywallProofLed",
};

function hashToUint32(value: string) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

export function getExperimentBucket(name: string, deviceId: string, salt = "") {
  const input = `${String(name || "").trim()}:${String(salt || "").trim()}:${String(deviceId || "").trim()}`;
  return hashToUint32(input) % 100;
}

export function resolveExperimentArm(
  name: string,
  deviceId: string,
  config: ExperimentConfig | null | undefined,
  { flagEnabled = true }: { flagEnabled?: boolean } = {}
): ExperimentArm {
  if (!flagEnabled || !config?.enabled) return "off";
  const rolloutPct = Math.max(0, Math.min(100, Math.trunc(Number(config.rolloutPct) || 0)));
  if (rolloutPct <= 0) return "control";
  const bucket = getExperimentBucket(name, deviceId, config.salt || "");
  return bucket < rolloutPct ? "treatment" : "control";
}

export async function getExperimentArm(name: string): Promise<ExperimentArm> {
  const experimentConfig = getExperimentConfig(name);
  const flagName = EXPERIMENT_FLAG_GATES[name];
  const flagEnabled = flagName ? getFlag(flagName) : true;
  if (!flagEnabled || !experimentConfig?.enabled) return "off";
  const deviceId = await getOrCreateDeviceId();
  return resolveExperimentArm(name, deviceId, experimentConfig, { flagEnabled });
}

export function getExperimentDebugConfig(name: string) {
  return getAppConfig().experiments?.[name] || null;
}
