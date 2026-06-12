import { describe, expect, it } from "vitest";

import { getExperimentBucket, resolveExperimentArm } from "./experiments.js";

function findDeviceForBucket(name: string, salt: string, bucket: number) {
  for (let index = 0; index < 10000; index += 1) {
    const deviceId = `device-${bucket}-${index}`;
    if (getExperimentBucket(name, deviceId, salt) === bucket) return deviceId;
  }
  throw new Error(`Unable to find test device for bucket ${bucket}`);
}

describe("experiment assignment", () => {
  it("returns off when disabled or flag-gated off", () => {
    const deviceId = findDeviceForBucket("paywallProofLed", "", 0);
    expect(resolveExperimentArm("paywallProofLed", deviceId, { enabled: false, rolloutPct: 100 })).toBe("off");
    expect(resolveExperimentArm("paywallProofLed", deviceId, { enabled: true, rolloutPct: 100 }, { flagEnabled: false })).toBe("off");
  });

  it("uses rollout bucket boundaries for control and treatment", () => {
    const bucketZero = findDeviceForBucket("paywallProofLed", "", 0);
    const bucketFifty = findDeviceForBucket("paywallProofLed", "", 50);
    const bucketNinetyNine = findDeviceForBucket("paywallProofLed", "", 99);

    expect(resolveExperimentArm("paywallProofLed", bucketZero, { enabled: true, rolloutPct: 0 })).toBe("control");
    expect(resolveExperimentArm("paywallProofLed", bucketZero, { enabled: true, rolloutPct: 1 })).toBe("treatment");
    expect(resolveExperimentArm("paywallProofLed", bucketFifty, { enabled: true, rolloutPct: 50 })).toBe("control");
    expect(resolveExperimentArm("paywallProofLed", bucketFifty, { enabled: true, rolloutPct: 51 })).toBe("treatment");
    expect(resolveExperimentArm("paywallProofLed", bucketNinetyNine, { enabled: true, rolloutPct: 99 })).toBe("control");
    expect(resolveExperimentArm("paywallProofLed", bucketNinetyNine, { enabled: true, rolloutPct: 100 })).toBe("treatment");
  });

  it("changes buckets when salt changes", () => {
    const deviceId = "stable-device-for-salt";
    expect(getExperimentBucket("paywallProofLed", deviceId, "salt-a")).not.toBe(
      getExperimentBucket("paywallProofLed", deviceId, "salt-b")
    );
  });
});
