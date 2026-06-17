import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  dbGet: vi.fn(),
  dbSet: vi.fn(),
  inspectICloudBackup: vi.fn(),
  restoreBackupPayload: vi.fn(),
}));

vi.mock("./backup.js", () => ({
  restoreBackupPayload: mocks.restoreBackupPayload,
}));

vi.mock("./cloudSync.js", () => ({
  inspectICloudBackup: mocks.inspectICloudBackup,
}));

vi.mock("./utils.js", () => ({
  db: {
    get: mocks.dbGet,
    set: mocks.dbSet,
  },
}));

import { hasMeaningfulLocalData, restoreFirstRunICloudBackup } from "./firstRunRestore.js";

function storageFrom(values = {}) {
  return {
    async get(key) {
      return values[key] ?? null;
    },
  };
}

describe("firstRunRestore", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("detects a truly empty first-run profile", async () => {
    await expect(hasMeaningfulLocalData(storageFrom())).resolves.toBe(false);
  });

  it("does not overwrite partially entered setup data", async () => {
    await expect(
      hasMeaningfulLocalData(storageFrom({ "financial-config": { preferredName: "Michael" } }))
    ).resolves.toBe(true);
  });

  it("ignores demo-only audit history while checking for user data", async () => {
    await expect(
      hasMeaningfulLocalData(storageFrom({ "audit-history": [{ isDemoHistory: true }] }))
    ).resolves.toBe(false);
  });

  it("restores data without changing backup or app-lock defaults", async () => {
    mocks.inspectICloudBackup.mockResolvedValue({
      available: true,
      encrypted: true,
      backup: { exportedAt: "2026-06-16T12:00:00Z", data: { "financial-config": { preferredName: "Michael" } } },
      reason: null,
    });
    mocks.restoreBackupPayload.mockResolvedValue({ count: 3, exportedAt: "2026-06-16T12:00:00Z", plaidReconnectCount: 0 });

    await expect(restoreFirstRunICloudBackup({ passphrase: "123456" })).resolves.toMatchObject({ restored: true, count: 3 });

    expect(mocks.inspectICloudBackup).toHaveBeenCalledWith("123456");
    expect(mocks.restoreBackupPayload).toHaveBeenCalledTimes(1);
    expect(mocks.dbSet).toHaveBeenCalledTimes(1);
    expect(mocks.dbSet).toHaveBeenCalledWith("onboarding-complete", true);
    expect(mocks.dbSet).not.toHaveBeenCalledWith("auto-backup-interval", expect.anything());
    expect(mocks.dbSet).not.toHaveBeenCalledWith("require-auth", expect.anything());
    expect(mocks.dbSet).not.toHaveBeenCalledWith("lock-timeout", expect.anything());
  });
});
