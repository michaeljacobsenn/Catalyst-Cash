import { describe, expect, it, vi } from "vitest";
import { deleteRegisteredSecureItems, SECURE_ITEM_KEYS_FOR_DELETION } from "./secureDataDeletion.js";

describe("secure data deletion registry", () => {
  it("covers identity, encryption, recovery, app-lock, provider, and subscription material", () => {
    expect(SECURE_ITEM_KEYS_FOR_DELETION).toEqual(expect.arrayContaining([
      "app-passcode",
      "app-lock-policy-v1",
      "identity-session",
      "identity-device-keypair-v1",
      "device-encryption-key",
      "recovery-vault-secret",
      "recovery-vault-continuity-passphrase",
      "api-key-openai",
      "cc-device-id",
      "cc-audit-state",
      "household-id",
      "household-passcode",
    ]));
  });

  it("attempts every registered key", async () => {
    const deleteItem = vi.fn().mockResolvedValue(true);

    await deleteRegisteredSecureItems(deleteItem);

    expect(deleteItem).toHaveBeenCalledTimes(SECURE_ITEM_KEYS_FOR_DELETION.length);
    for (const key of SECURE_ITEM_KEYS_FOR_DELETION) {
      expect(deleteItem).toHaveBeenCalledWith(key);
    }
  });

  it("fails closed when any secure item cannot be deleted", async () => {
    const deleteItem = vi.fn().mockImplementation(async (key) => key !== "identity-session");

    await expect(deleteRegisteredSecureItems(deleteItem)).rejects.toThrow("Secure deletion failed for 1 item.");
  });
});
