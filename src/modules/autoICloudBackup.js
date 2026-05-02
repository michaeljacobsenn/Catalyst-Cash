import { performCloudBackup } from "./backup.js";
import { uploadToICloud } from "./cloudSync.js";

/**
 * @param {{
 *   passphrase?: string | null;
 *   personalRules?: string;
 *   interval?: "off" | "daily" | "weekly" | "monthly" | null;
 *   force?: boolean;
 * }} [options]
 */
export async function performAutoICloudBackup({
  passphrase = null,
  personalRules = "",
  interval = null,
  force = false,
} = {}) {
  return performCloudBackup({
    upload: uploadToICloud,
    passphrase,
    personalRules,
    interval,
    force,
  });
}
