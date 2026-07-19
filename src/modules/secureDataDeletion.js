import { deleteSecureItem } from "./secureStore.js";

// Every application-owned value written through secureStore belongs here.
// Data deletion uses this registry instead of maintaining partial call-site lists.
export const SECURE_ITEM_KEYS_FOR_DELETION = Object.freeze([
  "app-passcode",
  "app-lock-policy-v1",
  "app-lock-attempt-state-v1",
  "apple-linked-id",
  "api-key",
  "api-key-openai",
  "api-key-anthropic",
  "api-key-google",
  "api-key-gemini",
  "plaid-connections",
  "household-id",
  "household-passcode",
  "identity-session",
  "identity-device-keypair-v1",
  "device-encryption-key",
  "recovery-vault-secret",
  "recovery-vault-continuity-passphrase",
  "cc-device-id",
  "cc-audit-state",
]);

export async function deleteRegisteredSecureItems(deleteItem = deleteSecureItem) {
  const results = await Promise.all(
    SECURE_ITEM_KEYS_FOR_DELETION.map(async (key) => ({
      key,
      deleted: await deleteItem(key),
    }))
  );
  const failures = results.filter((result) => result.deleted !== true);
  if (failures.length > 0) {
    throw new Error(`Secure deletion failed for ${failures.length} item${failures.length === 1 ? "" : "s"}.`);
  }
}
