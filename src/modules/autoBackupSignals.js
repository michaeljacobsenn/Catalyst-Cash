export const AUTO_BACKUP_IMPORTANT_CHANGE_EVENT = "catalyst-auto-backup-important-change";

export function requestImportantAutoBackup(reason = "important-change") {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(AUTO_BACKUP_IMPORTANT_CHANGE_EVENT, {
    detail: { reason, requestedAt: Date.now() },
  }));
}
