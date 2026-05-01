import { performCloudBackup } from "./backup.js";
import { uploadToICloud } from "./cloudSync.js";

/**
 * @param {{
 *   passphrase?: string | null;
 *   personalRules?: string;
 *   interval?: "off" | "daily" | "weekly" | "monthly" | null;
 * }} [options]
 */
export async function performAutoICloudBackup({
  passphrase = null,
  personalRules = "",
  interval = null,
} = {}) {
  return performCloudBackup({
    upload: uploadToICloud,
    passphrase,
    personalRules,
    interval,
  });
}
