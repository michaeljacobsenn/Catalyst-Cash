  import { useEffect,useState } from "react";
  import { Capacitor } from "@capacitor/core";
  import { T } from "../constants.js";
  import { clearErrorLog,getErrorLog } from "../errorReporter.js";
  import { useResponsiveLayout } from "../hooks/useResponsiveLayout.js";
  import { Cloud,Download,Loader2,ShieldCheck,Upload } from "../icons";
  import { clearLogs,getLogsAsText } from "../logger.js";
  import { Label,NoticeBanner } from "../ui.js";
  import { db } from "../utils.js";

function formatBackupAge(ageMs: number) {
  if (!Number.isFinite(ageMs) || ageMs < 0) return "unknown age";
  const minuteMs = 60 * 1000;
  const hourMs = 60 * minuteMs;
  const dayMs = 24 * hourMs;
  if (ageMs < hourMs) return `${Math.max(1, Math.round(ageMs / minuteMs))} min`;
  if (ageMs < dayMs) return `${Math.round(ageMs / hourMs)} hr`;
  return `${Math.round(ageMs / dayMs)} day${Math.round(ageMs / dayMs) === 1 ? "" : "s"}`;
}

export default function BackupSection({ activeMenu, ...props }) {
  const {
    backupStatus,
    restoreStatus,
    statusMsg,
    setStatusMsg,
    handleExport,
    handleImport,
    householdId,
    setShowHouseholdModal,
    appleLinkedId,
    appPasscode,
    secretStorageStatus,
    handleAppleSignIn,
    unlinkApple,
    autoBackupInterval,
    setAutoBackupInterval,
    lastBackupTS,
    lastPortableBackupTS,
    lastPortableBackupKind,
    restoreReadiness,
    isCheckingRestoreReadiness,
    runICloudRestoreCheck,
    recoveryVaultId,
    linkedRecoveryVaultId,
    continuityRecoveryVaultId,
    recoveryVaultContinuityEnabled,
    recoveryVaultContinuityHasStoredPassphrase,
    trustedContinuityRecoveryVaultId,
    recoveryVaultTrustedContinuityEnabled,
    recoveryVaultLastSyncTs,
    recoveryVaultLastError,
    recoveryVaultRevealKey,
    setRecoveryVaultRevealKey,
    isRecoveryVaultSyncing,
    handleCreateRecoveryVault,
    handleSyncRecoveryVault,
    handleRotateRecoveryVault,
    handleDeleteRecoveryVault,
    handleRevealRecoveryVaultKey,
    handleCopyRecoveryVaultKit,
    handleEnableRecoveryVaultContinuity,
    handleDisableRecoveryVaultContinuity,
    handleEnableTrustedRecoveryVaultContinuity,
    handleDisableTrustedRecoveryVaultContinuity,
    isForceSyncing,
    forceICloudSync,
    onClear,
    onClearDemoData,
    onFactoryReset,
    confirmClear,
    setConfirmClear,
    confirmFactoryReset,
    setConfirmFactoryReset,
  } = props;
  const [householdMergeReport, setHouseholdMergeReport] = useState<{ overwrittenKeys?: string[] } | null>(null);
  const [householdConflict, setHouseholdConflict] = useState<{ overwrittenKeys?: string[] } | null>(null);
  const [showContinuityForm, setShowContinuityForm] = useState(false);
  const [continuityPassphrase, setContinuityPassphrase] = useState("");
  const [continuityConfirm, setContinuityConfirm] = useState("");
  const { isNarrowPhone, isTablet } = useResponsiveLayout();

  const isWeb = Capacitor.getPlatform() === "web";
  const householdSupported = Boolean(secretStorageStatus?.canPersistSecrets);
  const cloudBackupSupported = !isWeb;
  const essentialsGridTemplate = isTablet ? "repeat(2, minmax(0, 1fr))" : "1fr";
  const splitActionColumns = isNarrowPhone ? "1fr" : "repeat(2, minmax(0, 1fr))";
  const portableBackupLabel =
    lastPortableBackupKind === "icloud"
      ? "iCloud backup"
    : lastPortableBackupKind === "encrypted-export"
          ? "Encrypted file export"
        : "Portable backup";
  const recoveryVaultLinkStatus =
    !recoveryVaultId
      ? "No Recovery Vault configured yet."
      : linkedRecoveryVaultId === recoveryVaultId
        ? "Linked to this protected device identity for faster restore on another device."
        : linkedRecoveryVaultId
        ? "A different Recovery Vault is linked to this protected identity. Sync this vault to replace it."
          : "Not linked to a protected device identity yet. Syncing on a secure device will link it automatically.";
  const recoveryVaultContinuityStatus =
    !recoveryVaultId
      ? "Create a Recovery Vault before enabling account-backed encrypted continuity."
      : recoveryVaultContinuityEnabled && continuityRecoveryVaultId === recoveryVaultId
        ? recoveryVaultContinuityHasStoredPassphrase
          ? "Account-backed encrypted continuity is enabled and this device can refresh it automatically."
          : "Account-backed encrypted continuity exists for this vault, but this device does not have the local continuity passphrase stored."
        : recoveryVaultContinuityEnabled
          ? "A different Recovery Vault currently has account-backed continuity enabled for this identity."
          : "Account-backed continuity is not enabled yet. Add a strong passphrase and a new device can restore with identity + that passphrase.";
  const recoveryVaultTrustedContinuityStatus =
    !recoveryVaultId
      ? "Create a Recovery Vault before enabling seamless account restore."
      : recoveryVaultTrustedContinuityEnabled && trustedContinuityRecoveryVaultId === recoveryVaultId
        ? "Seamless account restore is enabled. After protected sign-in, this Recovery Vault can restore without the Recovery Key or a passphrase."
        : recoveryVaultTrustedContinuityEnabled
          ? "A different Recovery Vault currently has seamless account restore enabled for this identity."
          : "Seamless account restore is disabled. Enable it only if you want the fastest sign-in-and-restore path and accept the server-trusted security tradeoff.";
  const prettifyKeys = (keys: string[] = []) =>
    keys
      .map((key) => ({
        "financial-config": "Financial Profile",
        "card-portfolio": "Cards",
        "bank-accounts": "Bank Accounts",
        renewals: "Bills & Renewals",
        "personal-rules": "Personal Rules",
        "audit-history": "Audit History",
        "current-audit": "Current Audit",
      }[String(key)] || String(key).replace(/-/g, " ")))
      .slice(0, 4);
  const portableBackupStatus = lastPortableBackupTS
    ? `${portableBackupLabel}: ${new Date(lastPortableBackupTS).toLocaleString()}.`
    : "No manual backup file saved yet.";
  const autoBackupStatus = !cloudBackupSupported
    ? "Automatic iCloud backup is available in the native iPhone app only."
    : !appPasscode
      ? "Set an App Passcode first to enable encrypted iCloud backup."
    : lastBackupTS
      ? `Last backup: ${new Date(lastBackupTS).toLocaleString()}.`
      : autoBackupInterval !== "off"
        ? "On. Catalyst will save the first encrypted iCloud backup when data changes."
        : "Off. Choose a schedule to enable encrypted iCloud backup.";
  const recoveryVaultLastSyncLabel = recoveryVaultLastSyncTs
    ? new Date(recoveryVaultLastSyncTs).toLocaleString()
    : null;
  const restoreCheckTone = restoreReadiness?.ready ? T.status.green : T.status.amber;
  const restoreCheckStatus = restoreReadiness
    ? restoreReadiness.ready
      ? `Readable ${restoreReadiness.exportedAt ? `from ${new Date(Number(restoreReadiness.exportedAtTs)).toLocaleString()}` : "backup found"}${typeof restoreReadiness.ageMs === "number" ? ` (${formatBackupAge(Number(restoreReadiness.ageMs))} old)` : ""}.`
      : String(restoreReadiness.message || "Restore check did not pass.")
    : "Run a read-only restore check before relying on delete-and-redownload recovery.";
  const restoreCheckDetail = restoreReadiness?.ready
    ? `${Number(restoreReadiness.keyCount || 0)} restorable sections${Number(restoreReadiness.plaidReconnectCount || 0) > 0 ? `; ${Number(restoreReadiness.plaidReconnectCount)} Plaid connection${Number(restoreReadiness.plaidReconnectCount) === 1 ? "" : "s"} will need reconnecting` : ""}.`
    : restoreReadiness?.checkedAt
      ? `Checked ${new Date(Number(restoreReadiness.checkedAt)).toLocaleString()}.`
      : "This does not import or overwrite local data.";

  useEffect(() => {
    let cancelled = false;
    if (activeMenu !== "backup") return () => { cancelled = true; };
    void Promise.all([
      db.get("household-last-merge-report"),
      db.get("household-last-conflict"),
    ]).then(([mergeReport, conflict]) => {
      if (cancelled) return;
      setHouseholdMergeReport(mergeReport || null);
      setHouseholdConflict(conflict || null);
    });
    return () => {
      cancelled = true;
    };
  }, [activeMenu, householdId]);

  return (
    <>
      {statusMsg && activeMenu === "backup" && (
        <NoticeBanner
          compact
          style={{ marginBottom: 12 }}
          tone={backupStatus === "error" || restoreStatus === "error" ? "error" : "success"}
          title={backupStatus === "error" || restoreStatus === "error" ? "Backup Issue" : "Backup Update"}
          message={statusMsg}
        />
      )}

      <section
        style={{
          display: activeMenu === "backup" ? "block" : "none",
          padding: "18px 2px 22px",
          borderTop: `1px solid ${T.accent.emerald}32`,
          borderBottom: `1px solid ${T.border.subtle}`,
          background: "transparent",
        }}
      >
        <Label>Backup & restore</Label>
        <div
          style={{
            marginBottom: 12,
            padding: "12px 14px",
            borderRadius: T.radius.md,
            border: `1px solid ${T.accent.emerald}24`,
            background: `${T.accent.emerald}0D`,
          }}
        >
          <div style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.5 }}>
            Keep Auto-backup on for everyday protection. Use one encrypted file when switching phones or keeping an offline copy.
          </div>
        </div>

        <div style={{ display: "grid", gap: 12, gridTemplateColumns: essentialsGridTemplate, alignItems: "start" }}>
          <div
            style={{
              padding: "14px 14px 12px",
              borderRadius: 0,
              borderTop: `1px solid ${T.accent.emerald}24`,
              borderBottom: `1px solid ${T.border.subtle}`,
              background: "transparent",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start", flexWrap: "wrap", marginBottom: 10 }}>
              <div>
                <div style={{ fontSize: 11, fontWeight: 800, color: T.text.primary, letterSpacing: "0.05em", textTransform: "uppercase" }}>
                  Cloud backup
                </div>
                <div style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.55, marginTop: 5 }}>
                  Automatic encrypted backup for this iPhone.
                </div>
              </div>
              <div
                style={{
                  padding: "5px 8px",
                  borderRadius: 999,
                  fontSize: 10,
                  fontWeight: 800,
                  border: `1px solid ${cloudBackupSupported ? `${T.accent.emerald}35` : T.border.subtle}`,
                  color: cloudBackupSupported ? T.accent.emerald : T.text.dim,
                  background: cloudBackupSupported ? `${T.accent.emerald}10` : T.bg.surface,
                }}
              >
                {cloudBackupSupported ? "Best default" : "Native only"}
              </div>
            </div>

            <div
              style={{
                padding: "10px 0",
                borderTop: `1px solid ${T.border.subtle}`,
                borderBottom: `1px solid ${T.border.subtle}`,
                background: "transparent",
                fontSize: 11,
                color: T.text.secondary,
                lineHeight: 1.5,
              }}
            >
              {autoBackupStatus}
            </div>

            {!cloudBackupSupported ? (
              <div
                style={{
                  marginTop: 10,
                  padding: "10px 0",
                  borderTop: `1px solid ${T.status.amber}24`,
                  borderBottom: `1px solid ${T.border.subtle}`,
                  background: "transparent",
                  fontSize: 11,
                  color: T.text.secondary,
                  lineHeight: 1.5,
                }}
              >
                Use encrypted export files on web. iCloud backup and account restore stay limited to the native iPhone app.
              </div>
            ) : (
              <div style={{ display: "grid", gap: 10, marginTop: 10 }}>
                <div style={{ display: "grid", gridTemplateColumns: isNarrowPhone ? "1fr" : "minmax(0, 1fr) auto", gap: 10, alignItems: "center" }}>
                  <div style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.55 }}>
                    Encrypted before it leaves the device. A new iPhone on the same iCloud account can detect it before setup.
                  </div>
                  <select
                    value={autoBackupInterval}
                    onChange={e => {
                      const v = e.target.value;
                      setAutoBackupInterval(v);
                      db.set("auto-backup-interval", v);
                    }}
                    disabled={!appPasscode}
                    aria-label="Auto-backup schedule"
                    style={{
                      fontSize: 11,
                      padding: "8px 12px",
                      borderRadius: T.radius.md,
                      border: `1px solid ${T.border.default}`,
                      background: T.bg.surface,
                      color: T.text.primary,
                      fontFamily: T.font.mono,
                      fontWeight: 700,
                    }}
                  >
                    <option value="daily">Daily</option>
                    <option value="weekly">Weekly</option>
                    <option value="monthly">Monthly</option>
                    <option value="off">Off</option>
                  </select>
                </div>
                <div style={{ display: "flex", justifyContent: isNarrowPhone ? "stretch" : "flex-end" }}>
                  <button type="button"
                    onClick={forceICloudSync}
                    disabled={isForceSyncing}
                    style={{
                      padding: "10px 14px",
                      borderRadius: T.radius.md,
                      background: T.accent.primary,
                      color: "#fff",
                      fontSize: 11,
                      fontWeight: 800,
                      cursor: isForceSyncing ? "not-allowed" : "pointer",
                      border: "none",
                      opacity: isForceSyncing ? 0.7 : 1,
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      width: isNarrowPhone ? "100%" : undefined,
                      justifyContent: "center",
                    }}
                  >
                    {isForceSyncing ? <Loader2 size={12} className="spin" /> : <Cloud size={12} />}
                    {isForceSyncing ? "Backing up…" : "Back Up Now"}
                  </button>
                </div>
                <div
                  style={{
                    padding: "10px 0",
                    borderTop: `1px solid ${restoreReadiness ? `${restoreCheckTone}30` : T.border.subtle}`,
                    borderBottom: `1px solid ${T.border.subtle}`,
                    background: "transparent",
                    display: "grid",
                    gap: 8,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: isNarrowPhone ? "stretch" : "center", flexDirection: isNarrowPhone ? "column" : "row" }}>
                    <div>
                      <div style={{ fontSize: 10, fontWeight: 800, color: restoreReadiness ? restoreCheckTone : T.text.dim, textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 4 }}>
                        Restore readiness
                      </div>
                      <div style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.5 }}>
                        {restoreCheckStatus}
                      </div>
                    </div>
                    <button type="button"
                      onClick={runICloudRestoreCheck}
                      disabled={isCheckingRestoreReadiness || !appPasscode}
                      style={{
                        padding: "9px 12px",
                        borderRadius: T.radius.md,
                        border: `1px solid ${T.border.default}`,
                        background: T.bg.elevated,
                        color: T.text.primary,
                        fontSize: 11,
                        fontWeight: 800,
                        cursor: isCheckingRestoreReadiness || !appPasscode ? "not-allowed" : "pointer",
                        opacity: isCheckingRestoreReadiness || !appPasscode ? 0.55 : 1,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: 6,
                        width: isNarrowPhone ? "100%" : undefined,
                      }}
                    >
                      {isCheckingRestoreReadiness ? <Loader2 size={12} className="spin" /> : <ShieldCheck size={12} />}
                      {isCheckingRestoreReadiness ? "Checking…" : "Run Check"}
                    </button>
                  </div>
                  <div style={{ fontSize: 10.5, color: T.text.dim, lineHeight: 1.45 }}>
                    {restoreCheckDetail}
                  </div>
                </div>
                {!appleLinkedId && (
                  <button type="button"
                    onClick={handleAppleSignIn}
                    style={{
                      padding: "10px 12px",
                      borderRadius: T.radius.md,
                      border: `1px solid ${T.border.default}`,
                      background: T.bg.surface,
                      color: T.text.secondary,
                      fontSize: 11,
                      fontWeight: 800,
                      cursor: "pointer",
                    }}
                  >
                    Link Apple account restore
                  </button>
                )}
                {appleLinkedId && (
                  <button type="button"
                    onClick={unlinkApple}
                    style={{
                      padding: "10px 12px",
                      borderRadius: T.radius.md,
                      border: `1px solid ${T.border.default}`,
                      background: "transparent",
                      color: T.text.secondary,
                      fontSize: 11,
                      fontWeight: 800,
                      cursor: "pointer",
                    }}
                  >
                    Unlink Apple account restore
                  </button>
                )}
              </div>
            )}
          </div>

          <div
            style={{
              padding: "14px 14px 12px",
              borderRadius: 0,
              borderTop: `1px solid ${T.accent.primary}24`,
              borderBottom: `1px solid ${T.border.subtle}`,
              background: "transparent",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start", flexWrap: "wrap", marginBottom: 10 }}>
              <div>
                <div style={{ fontSize: 11, fontWeight: 800, color: T.text.primary, letterSpacing: "0.05em", textTransform: "uppercase" }}>
                  Backup file
                </div>
                <div style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.55, marginTop: 5 }}>
                  Export or restore a portable encrypted file.
                </div>
              </div>
              <div
                style={{
                  padding: "5px 8px",
                  borderRadius: 999,
                  fontSize: 10,
                  fontWeight: 800,
                  border: `1px solid ${T.accent.primary}35`,
                  color: T.accent.primary,
                  background: `${T.accent.primary}10`,
                }}
              >
                Portable
              </div>
            </div>
            <div
              style={{
                padding: "10px 0",
                borderTop: `1px solid ${T.border.subtle}`,
                borderBottom: `1px solid ${T.border.subtle}`,
                background: "transparent",
                fontSize: 11,
                color: T.text.secondary,
                lineHeight: 1.55,
                marginBottom: 10,
              }}
            >
              {portableBackupStatus}
            </div>
            <div style={{ display: "grid", gap: 8 }}>
              <div style={{ display: "grid", gap: 8 }}>
                <button type="button"
                  onClick={handleExport}
                  disabled={backupStatus === "exporting"}
                  style={{
                    padding: "12px 0",
                    borderRadius: T.radius.md,
                    border: `1px solid ${T.accent.emerald}30`,
                    background: T.accent.emeraldDim,
                    color: T.accent.emerald,
                    fontSize: 12,
                    fontWeight: 800,
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 6,
                    fontFamily: T.font.mono,
                    opacity: backupStatus === "exporting" ? 0.7 : 1,
                  }}
                >
                  {backupStatus === "exporting" ? <Loader2 size={14} className="spin" /> : <Download size={14} />}
                  Export encrypted file
                </button>
              </div>
              <div style={{ position: "relative" }}>
                <input
                  type="file"
                  accept=".enc,.json,application/json,application/octet-stream,text/plain"
                  onChange={handleImport}
                  disabled={restoreStatus === "restoring"}
                  aria-label="Restore backup file"
                  style={{ position: "absolute", inset: 0, opacity: 0, cursor: "pointer", zIndex: 2 }}
                />
                <div
                  style={{
                    width: "100%",
                    padding: "12px 0",
                    borderRadius: T.radius.md,
                    border: `1px solid ${T.border.default}`,
                    background: T.bg.elevated,
                    color: T.text.primary,
                    fontSize: 12,
                    fontWeight: 800,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 6,
                    fontFamily: T.font.mono,
                    opacity: restoreStatus === "restoring" ? 0.7 : 1,
                  }}
                >
                  {restoreStatus === "restoring" ? <Loader2 size={14} className="spin" /> : <Upload size={14} />}
                  Restore from file
                </div>
              </div>
            </div>
            <div style={{ marginTop: 10, fontSize: 11, color: T.text.secondary, lineHeight: 1.55 }}>
              Restore brings back settings, planning data, and saved account metadata. Plaid may still ask you to reconnect.
            </div>
          </div>

          <details
            style={{
              gridColumn: "1 / -1",
              borderRadius: 0,
              border: `1px solid ${T.border.subtle}`,
              background: "transparent",
              overflow: "hidden",
            }}
          >
            <summary
              style={{
                listStyle: "none",
                cursor: "pointer",
                padding: "13px 14px",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                color: T.text.primary,
                fontSize: 12,
                fontWeight: 800,
              }}
            >
              <span>Optional shared sync</span>
              <span style={{ color: T.text.dim, fontSize: 11, fontWeight: 700 }}>Household Cloud</span>
            </summary>
            <div
              style={{
                padding: "0 14px 12px",
              }}
            >
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start", flexWrap: "wrap", marginBottom: 10 }}>
              <div>
                <div style={{ fontSize: 11, fontWeight: 800, color: T.text.primary, letterSpacing: "0.05em", textTransform: "uppercase" }}>
                  Household Cloud
                </div>
                <div style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.55, marginTop: 5 }}>
                  Use this only if you intentionally want shared encrypted sync across devices or between household members.
                </div>
              </div>
              <div
                style={{
                  padding: "5px 8px",
                  borderRadius: 999,
                  fontSize: 10,
                  fontWeight: 800,
                  border: `1px solid ${householdId ? `${T.accent.primary}35` : T.border.subtle}`,
                  color: householdId ? T.accent.primary : T.text.dim,
                  background: householdId ? `${T.accent.primary}10` : T.bg.surface,
                }}
              >
                {householdId ? "Active" : "Optional"}
              </div>
            </div>
            <div
              style={{
                padding: "10px 0",
                borderTop: `1px solid ${T.border.subtle}`,
                borderBottom: `1px solid ${T.border.subtle}`,
                background: "transparent",
                fontSize: 11,
                color: T.text.secondary,
                lineHeight: 1.55,
              }}
            >
              {householdId
                ? `Linked as ${householdId}.`
                : householdSupported
                  ? "Not configured yet."
                  : "Requires native secure device storage, so it is limited to the native iPhone app."}
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: isNarrowPhone ? "stretch" : "center", marginTop: 10, flexWrap: "wrap", flexDirection: isNarrowPhone ? "column" : "row" }}>
              <div style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.5 }}>
                Household Cloud is for shared encrypted sync, not your main backup method.
              </div>
              <button type="button"
                onClick={() => {
                  if (!householdSupported) return;
                  setShowHouseholdModal(true);
                }}
                disabled={!householdSupported}
                style={{
                  padding: "8px 14px",
                  background: householdId ? "transparent" : T.accent.primary,
                  border: householdId ? `1px solid ${T.accent.primary}50` : "none",
                  color: householdId ? T.accent.primary : "#fff",
                  borderRadius: T.radius.md,
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: householdSupported ? "pointer" : "not-allowed",
                  opacity: householdSupported ? 1 : 0.5,
                  width: isNarrowPhone ? "100%" : undefined,
                }}
              >
                {householdId ? "Manage" : "Set up"}
              </button>
            </div>
            {householdId && (householdConflict || (householdMergeReport?.overwrittenKeys?.length || 0) > 0) && (
              <div
                style={{
                  marginTop: 12,
                  padding: "12px 12px 10px",
                  borderRadius: T.radius.md,
                  border: `1px solid ${householdConflict ? T.status.amber : T.border.default}`,
                  background: householdConflict ? `${T.status.amber}10` : T.bg.card,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "flex-start" }}>
                  <div>
                    <div style={{ fontSize: 11, fontWeight: 800, color: householdConflict ? T.status.amber : T.text.primary, letterSpacing: "0.05em", textTransform: "uppercase" }}>
                      {householdConflict ? "Sync Review Needed" : "Last Household Merge"}
                    </div>
                    <div style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.55, marginTop: 4 }}>
                      {householdConflict
                        ? `A newer device changed ${householdConflict.overwrittenKeys?.length || 0} section${(householdConflict.overwrittenKeys?.length || 0) === 1 ? "" : "s"} in your local profile.`
                        : `Last sync merged ${householdMergeReport?.overwrittenKeys?.length || 0} section${(householdMergeReport?.overwrittenKeys?.length || 0) === 1 ? "" : "s"} from another device.`}
                    </div>
                  </div>
                  {householdConflict && (
                    <button type="button"
                      onClick={async () => {
                        await db.del("household-last-conflict");
                        setHouseholdConflict(null);
                      }}
                      style={{
                        padding: "6px 10px",
                        borderRadius: 8,
                        border: `1px solid ${T.border.default}`,
                        background: "transparent",
                        color: T.text.dim,
                        fontSize: 11,
                        fontWeight: 700,
                        cursor: "pointer",
                      }}
                    >
                      Dismiss
                    </button>
                  )}
                </div>
                {((householdConflict?.overwrittenKeys?.length || 0) > 0 || (householdMergeReport?.overwrittenKeys?.length || 0) > 0) && (
                  <div style={{ marginTop: 10, display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {prettifyKeys(householdConflict?.overwrittenKeys || householdMergeReport?.overwrittenKeys || []).map((label) => (
                      <span
                        key={label}
                        style={{
                          padding: "5px 8px",
                          borderRadius: 999,
                          fontSize: 10,
                          fontWeight: 700,
                          background: T.bg.glass,
                          color: T.text.secondary,
                          border: `1px solid ${T.border.subtle}`,
                        }}
                      >
                        {label}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
            </div>
          </details>
        </div>
      </section>

      <section
        style={{
          display: activeMenu === "backup" ? "block" : "none",
          padding: 0,
          overflow: "hidden",
          borderTop: `1px solid ${T.accent.primary}32`,
          borderBottom: `1px solid ${T.border.subtle}`,
          background: "transparent",
        }}
      >
        <details
          open={Boolean(recoveryVaultId || recoveryVaultLastError || recoveryVaultRevealKey || showContinuityForm) || undefined}
          style={{ padding: "14px" }}
        >
          <summary
            style={{
              listStyle: "none",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              color: T.text.primary,
              fontSize: 12,
              fontWeight: 800,
            }}
          >
            <span>Advanced recovery</span>
            <span style={{ color: recoveryVaultId ? T.accent.emerald : T.text.dim, fontSize: 11, fontWeight: 700 }}>
              {recoveryVaultId ? "Recovery Vault on" : "Recovery Vault"}
            </span>
          </summary>
          <div style={{ paddingTop: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start", flexWrap: "wrap", marginBottom: 10 }}>
          <div>
            <Label style={{ marginBottom: 0 }}>Recovery Vault</Label>
            <div style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.55, marginTop: 6 }}>
              Advanced recovery for people who want an extra encrypted restore path outside the normal Auto-Backup or encrypted export flow.
            </div>
          </div>
          <div
            style={{
              padding: "5px 8px",
              borderRadius: 999,
              fontSize: 10,
              fontWeight: 800,
              border: `1px solid ${secretStorageStatus?.canPersistSecrets ? `${T.status.green}35` : T.border.subtle}`,
              color: secretStorageStatus?.canPersistSecrets ? T.status.green : T.text.dim,
              background: secretStorageStatus?.canPersistSecrets ? `${T.status.green}10` : T.bg.surface,
            }}
          >
            {secretStorageStatus?.canPersistSecrets ? "Advanced" : "Native setup only"}
          </div>
        </div>

        <div style={{ display: "grid", gap: 8 }}>
          {!recoveryVaultId ? (
            <div
              style={{
                padding: "10px 0",
                borderTop: `1px solid ${T.border.subtle}`,
                borderBottom: `1px solid ${T.border.subtle}`,
                background: "transparent",
                fontSize: 11,
                color: T.text.secondary,
                lineHeight: 1.5,
              }}
            >
              No Recovery Vault configured yet. Create one to add an encrypted restore path that works independently of iCloud and exported files.
            </div>
          ) : (
            <>
              <div
                style={{
                  padding: "10px 0",
                  borderTop: `1px solid ${T.border.subtle}`,
                  borderBottom: `1px solid ${T.border.subtle}`,
                  background: "transparent",
                  fontSize: 11,
                  color: T.text.secondary,
                  lineHeight: 1.5,
                  wordBreak: "break-word",
                }}
              >
                {`Recovery ID: ${recoveryVaultId}${recoveryVaultLastSyncLabel ? ` • Last sync ${recoveryVaultLastSyncLabel}` : ""}`}
              </div>
              <div
                style={{
                  padding: "10px 0",
                  borderTop: `1px solid ${linkedRecoveryVaultId === recoveryVaultId ? `${T.status.green}30` : T.border.subtle}`,
                  borderBottom: `1px solid ${T.border.subtle}`,
                  background: "transparent",
                  fontSize: 11,
                  color: linkedRecoveryVaultId === recoveryVaultId ? T.status.green : T.text.secondary,
                  lineHeight: 1.5,
                }}
              >
                {recoveryVaultLinkStatus}
              </div>
              <div
                style={{
                  padding: "10px 0",
                  borderTop: `1px solid ${recoveryVaultContinuityEnabled && continuityRecoveryVaultId === recoveryVaultId ? `${T.accent.emerald}30` : T.border.subtle}`,
                  borderBottom: `1px solid ${T.border.subtle}`,
                  background: "transparent",
                  fontSize: 11,
                  color: recoveryVaultContinuityEnabled && continuityRecoveryVaultId === recoveryVaultId ? T.accent.emerald : T.text.secondary,
                  lineHeight: 1.5,
                }}
              >
                {recoveryVaultContinuityStatus}
              </div>
              <div
                style={{
                  padding: "10px 0",
                  borderTop: `1px solid ${recoveryVaultTrustedContinuityEnabled && trustedContinuityRecoveryVaultId === recoveryVaultId ? `${T.status.amber}30` : T.border.subtle}`,
                  borderBottom: `1px solid ${T.border.subtle}`,
                  background: "transparent",
                  fontSize: 11,
                  color: recoveryVaultTrustedContinuityEnabled && trustedContinuityRecoveryVaultId === recoveryVaultId ? T.status.amber : T.text.secondary,
                  lineHeight: 1.5,
                }}
              >
                {recoveryVaultTrustedContinuityStatus}
              </div>
            </>
          )}
          {recoveryVaultLastError ? (
            <NoticeBanner compact tone="warning" title="Recovery Vault issue" message={recoveryVaultLastError} />
          ) : null}
          {recoveryVaultRevealKey ? (
            <div
              style={{
                padding: "10px 12px",
                borderRadius: T.radius.md,
                border: `1px solid ${T.status.amber}30`,
                background: `${T.status.amber}10`,
              }}
            >
              <div style={{ fontSize: 11, fontWeight: 800, color: T.status.amber, textTransform: "uppercase", letterSpacing: "0.05em", marginBottom: 6 }}>
                Save this once
              </div>
              <div style={{ fontSize: 13, color: T.text.primary, fontWeight: 700, fontFamily: T.font.mono, wordBreak: "break-word" }}>
                {recoveryVaultRevealKey}
              </div>
              <div style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.5, marginTop: 6 }}>
                This key is required to restore on a new device. Store it outside the app.
              </div>
            </div>
          ) : null}
          <div style={{ display: "grid", gridTemplateColumns: splitActionColumns, gap: 8 }}>
            {!recoveryVaultId ? (
              <button type="button"
                onClick={handleCreateRecoveryVault}
                disabled={!secretStorageStatus?.canPersistSecrets || isRecoveryVaultSyncing}
                style={{
                  gridColumn: "1 / -1",
                  padding: "12px 14px",
                  borderRadius: T.radius.md,
                  border: `1px solid ${T.accent.primary}35`,
                  background: `${T.accent.primary}12`,
                  color: T.accent.primary,
                  fontSize: 12,
                  fontWeight: 800,
                  cursor: "pointer",
                  opacity: !secretStorageStatus?.canPersistSecrets || isRecoveryVaultSyncing ? 0.55 : 1,
                }}
              >
                {isRecoveryVaultSyncing ? "Creating…" : "Create Recovery Vault"}
              </button>
            ) : (
              <>
                <button type="button"
                  onClick={handleSyncRecoveryVault}
                  disabled={isRecoveryVaultSyncing}
                  style={{
                    padding: "12px 14px",
                    borderRadius: T.radius.md,
                    border: `1px solid ${T.accent.primary}35`,
                    background: `${T.accent.primary}12`,
                    color: T.accent.primary,
                    fontSize: 12,
                    fontWeight: 800,
                    cursor: "pointer",
                    opacity: isRecoveryVaultSyncing ? 0.55 : 1,
                  }}
                >
                  {isRecoveryVaultSyncing ? "Syncing…" : "Sync Now"}
                </button>
                <button type="button"
                  onClick={handleRotateRecoveryVault}
                  disabled={isRecoveryVaultSyncing}
                  style={{
                    padding: "12px 14px",
                    borderRadius: T.radius.md,
                    border: `1px solid ${T.border.default}`,
                    background: T.bg.surface,
                    color: T.text.primary,
                    fontSize: 12,
                    fontWeight: 800,
                    cursor: "pointer",
                    opacity: isRecoveryVaultSyncing ? 0.55 : 1,
                  }}
                >
                  Rotate Key
                </button>
                <button type="button"
                  onClick={recoveryVaultRevealKey ? () => setRecoveryVaultRevealKey(null) : handleRevealRecoveryVaultKey}
                  disabled={isRecoveryVaultSyncing}
                  style={{
                    padding: "12px 14px",
                    borderRadius: T.radius.md,
                    border: `1px solid ${T.border.default}`,
                    background: T.bg.surface,
                    color: T.text.primary,
                    fontSize: 12,
                    fontWeight: 800,
                    cursor: "pointer",
                    opacity: isRecoveryVaultSyncing ? 0.55 : 1,
                  }}
                >
                  {recoveryVaultRevealKey ? "Hide Key" : "Reveal Key"}
                </button>
                <button type="button"
                  onClick={handleCopyRecoveryVaultKit}
                  disabled={isRecoveryVaultSyncing}
                  style={{
                    padding: "12px 14px",
                    borderRadius: T.radius.md,
                    border: `1px solid ${T.accent.emerald}35`,
                    background: `${T.accent.emerald}10`,
                    color: T.accent.emerald,
                    fontSize: 12,
                    fontWeight: 800,
                    cursor: "pointer",
                    opacity: isRecoveryVaultSyncing ? 0.55 : 1,
                  }}
                >
                  Copy Recovery Kit
                </button>
                <button type="button"
                  onClick={() => {
                    setShowContinuityForm((current) => !current);
                    if (showContinuityForm) {
                      setContinuityPassphrase("");
                      setContinuityConfirm("");
                    }
                  }}
                  disabled={isRecoveryVaultSyncing}
                  style={{
                    padding: "12px 14px",
                    borderRadius: T.radius.md,
                    border: `1px solid ${T.accent.primary}35`,
                    background: `${T.accent.primary}10`,
                    color: T.accent.primary,
                    fontSize: 12,
                    fontWeight: 800,
                    cursor: "pointer",
                    opacity: isRecoveryVaultSyncing ? 0.55 : 1,
                  }}
                >
                  {recoveryVaultContinuityEnabled && continuityRecoveryVaultId === recoveryVaultId ? "Manage Passphrase Sync" : "Enable Passphrase Sync"}
                </button>
                <button type="button"
                  onClick={() => {
                    void (
                      recoveryVaultTrustedContinuityEnabled
                        ? handleDisableTrustedRecoveryVaultContinuity()
                        : handleEnableTrustedRecoveryVaultContinuity()
                    );
                  }}
                  disabled={isRecoveryVaultSyncing}
                  style={{
                    padding: "12px 14px",
                    borderRadius: T.radius.md,
                    border: `1px solid ${T.status.amber}35`,
                    background: `${T.status.amber}10`,
                    color: T.status.amber,
                    fontSize: 12,
                    fontWeight: 800,
                    cursor: "pointer",
                    opacity: isRecoveryVaultSyncing ? 0.55 : 1,
                  }}
                >
                  {recoveryVaultTrustedContinuityEnabled && trustedContinuityRecoveryVaultId === recoveryVaultId ? "Disable Seamless Restore" : "Enable Seamless Restore"}
                </button>
                <button type="button"
                  onClick={handleDeleteRecoveryVault}
                  disabled={isRecoveryVaultSyncing}
                  style={{
                    gridColumn: "1 / -1",
                    padding: "12px 14px",
                    borderRadius: T.radius.md,
                    border: `1px solid ${T.status.red}25`,
                    background: `${T.status.red}10`,
                    color: T.status.red,
                    fontSize: 12,
                    fontWeight: 800,
                    cursor: "pointer",
                    opacity: isRecoveryVaultSyncing ? 0.55 : 1,
                  }}
                >
                  Delete Vault
                </button>
              </>
            )}
          </div>
          {showContinuityForm && recoveryVaultId ? (
            <div
              style={{
                display: "grid",
                gap: 10,
                marginTop: 10,
                padding: "12px 0",
                borderTop: `1px solid ${T.border.default}`,
                borderBottom: `1px solid ${T.border.subtle}`,
                background: "transparent",
              }}
            >
              <div style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.5 }}>
                Use a strong passphrase that is different from your Recovery Key. This encrypts the Recovery Vault key before it is stored server-side for account-backed restore.
              </div>
              <input
                type="password"
                value={continuityPassphrase}
                onChange={(event) => setContinuityPassphrase(event.target.value)}
                placeholder="Account sync passphrase"
                className="app-input"
                style={{
                  width: "100%",
                  padding: "12px 14px",
                  borderRadius: T.radius.md,
                  background: T.bg.elevated,
                  border: `1px solid ${T.border.default}`,
                  color: T.text.primary,
                  fontSize: 13,
                  boxSizing: "border-box",
                }}
              />
              <input
                type="password"
                value={continuityConfirm}
                onChange={(event) => setContinuityConfirm(event.target.value)}
                placeholder="Confirm passphrase"
                className="app-input"
                style={{
                  width: "100%",
                  padding: "12px 14px",
                  borderRadius: T.radius.md,
                  background: T.bg.elevated,
                  border: `1px solid ${T.border.default}`,
                  color: T.text.primary,
                  fontSize: 13,
                  boxSizing: "border-box",
                }}
              />
              <div style={{ display: "grid", gridTemplateColumns: splitActionColumns, gap: 8 }}>
                <button type="button"
                  onClick={() => {
                    if (continuityPassphrase !== continuityConfirm) {
                      window.toast?.error?.("Account sync passphrases do not match.");
                      return;
                    }
                    void handleEnableRecoveryVaultContinuity(continuityPassphrase).then(() => {
                      setContinuityPassphrase("");
                      setContinuityConfirm("");
                      setShowContinuityForm(false);
                    });
                  }}
                  disabled={isRecoveryVaultSyncing || continuityPassphrase.length < 10 || continuityConfirm.length < 10}
                  style={{
                    padding: "12px 14px",
                    borderRadius: T.radius.md,
                    border: `1px solid ${T.accent.emerald}35`,
                    background: `${T.accent.emerald}10`,
                    color: T.accent.emerald,
                    fontSize: 12,
                    fontWeight: 800,
                    cursor: "pointer",
                    opacity: isRecoveryVaultSyncing || continuityPassphrase.length < 10 || continuityConfirm.length < 10 ? 0.55 : 1,
                  }}
                >
                  {recoveryVaultContinuityEnabled ? "Refresh Passphrase Sync" : "Save Passphrase Sync"}
                </button>
                {recoveryVaultContinuityEnabled ? (
                  <button type="button"
                    onClick={() => {
                      void handleDisableRecoveryVaultContinuity().then(() => {
                        setContinuityPassphrase("");
                        setContinuityConfirm("");
                        setShowContinuityForm(false);
                      });
                    }}
                    disabled={isRecoveryVaultSyncing}
                    style={{
                      padding: "12px 14px",
                      borderRadius: T.radius.md,
                      border: `1px solid ${T.border.default}`,
                      background: T.bg.elevated,
                      color: T.text.primary,
                      fontSize: 12,
                      fontWeight: 800,
                      cursor: "pointer",
                      opacity: isRecoveryVaultSyncing ? 0.55 : 1,
                    }}
                  >
                    Disable Passphrase Sync
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
          </div>
        </details>
      </section>

      <section
        style={{
          display: activeMenu === "backup" ? "block" : "none",
          padding: 0,
          overflow: "hidden",
          borderTop: `1px solid ${T.text.dim}32`,
          borderBottom: `1px solid ${T.border.subtle}`,
          background: "transparent",
        }}
      >
        <details style={{ padding: "14px" }}>
          <summary
            style={{
              listStyle: "none",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              color: T.text.primary,
              fontSize: 12,
              fontWeight: 800,
            }}
          >
            <span>Support tools</span>
            <span style={{ color: T.text.dim, fontSize: 11, fontWeight: 700 }}>Logs</span>
          </summary>
        <p style={{ fontSize: 11, color: T.text.secondary, margin: "12px 0", lineHeight: 1.6 }}>
          Export logs only if support asks. Logs exclude balances, prompts, and personal notes.
        </p>
        <div style={{ display: "flex", gap: 8, flexDirection: isNarrowPhone ? "column" : "row" }}>
          <button type="button"
            onClick={async () => {
              try {
                let text = await getLogsAsText();
                const errors = await getErrorLog();
                if (errors.length > 0) {
                  text =
                    (text || "") +
                    "\n\n\u2550\u2550\u2550 ERROR TELEMETRY \u2550\u2550\u2550\n" +
                    errors.map(e => `[${e.timestamp}] ${e.component}/${e.action}: ${e.message}`).join("\n");
                }
                if (!text) {
                  setStatusMsg("No logs to export.");
                  return;
                }
                const blob = new Blob([text], { type: "text/plain" });
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = `CatalystCash_DebugLog_${new Date().toISOString().split("T")[0]}.txt`;
                a.click();
                URL.revokeObjectURL(url);
                setStatusMsg("Debug log exported.");
              } catch (e: unknown) {
                setStatusMsg(`Export failed: ${e instanceof Error ? e.message : "Unknown error"}`);
              }
            }}
            style={{
              flex: 1,
              padding: "10px 14px",
              borderRadius: T.radius.md,
              border: `1px solid ${T.border.default}`,
              background: T.bg.elevated,
              color: T.text.primary,
              fontSize: 12,
              fontWeight: 700,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              fontFamily: T.font.mono,
              cursor: "pointer",
            }}
          >
            <Download size={14} /> EXPORT LOG
          </button>
          <button type="button"
            onClick={async () => {
              await clearLogs();
              await clearErrorLog();
              setStatusMsg("Debug log cleared.");
            }}
            style={{
              padding: "10px 14px",
              borderRadius: T.radius.md,
              border: `1px solid ${T.border.default}`,
              background: "transparent",
              color: T.text.dim,
              fontSize: 12,
              fontWeight: 700,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontFamily: T.font.mono,
              cursor: "pointer",
              width: isNarrowPhone ? "100%" : undefined,
            }}
          >
            CLEAR
          </button>
        </div>
        </details>
      </section>

      {/* ── Danger Zone ─────────────────────────────────────── */}
      <section
        style={{
          display: activeMenu === "backup" ? "block" : "none",
          padding: 0,
          overflow: "hidden",
          borderTop: `1px solid ${T.status.red}32`,
          borderBottom: `1px solid ${T.border.subtle}`,
          background: "transparent",
        }}
      >
        <details style={{ padding: "14px" }}>
          <summary
            style={{
              listStyle: "none",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              color: T.status.red,
              fontSize: 12,
              fontWeight: 800,
            }}
          >
            <span>Danger zone</span>
            <span style={{ color: T.text.dim, fontSize: 11, fontWeight: 700 }}>Reset tools</span>
          </summary>
        <p style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.6, margin: "12px 0 14px" }}>
          Permanent actions. Keep an encrypted backup before using these.
        </p>

        {/* Clear Audit History */}
        {!confirmClear ? (
          <button type="button"
            onClick={() => setConfirmClear(true)}
            style={{
              width: "100%",
              padding: 14,
              borderRadius: T.radius.md,
              border: `1px solid ${T.accent.amber}40`,
              background: T.accent.amberDim,
              color: T.accent.amber,
              fontSize: 13,
              fontWeight: 700,
              cursor: "pointer",
              marginBottom: 8,
            }}
          >
            Clear Audit History
          </button>
        ) : (
          <div style={{ marginBottom: 8 }}>
            <p style={{ fontSize: 12, color: T.accent.amber, marginBottom: 12, fontWeight: 500 }}>
              Delete all audit history?
            </p>
            <div style={{ display: "flex", gap: 8, flexDirection: isNarrowPhone ? "column" : "row" }}>
              <button type="button"
                onClick={() => {
                  onClear();
                  setConfirmClear(false);
                }}
                style={{
                  flex: 1,
                  padding: 12,
                  borderRadius: T.radius.md,
                  border: "none",
                  background: T.status.red,
                  color: "white",
                  fontSize: 13,
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Delete
              </button>
              <button type="button"
                onClick={() => setConfirmClear(false)}
                style={{
                  flex: 1,
                  padding: 12,
                  borderRadius: T.radius.md,
                  border: `1px solid ${T.border.default}`,
                  background: "transparent",
                  color: T.text.secondary,
                  fontSize: 13,
                  cursor: "pointer",
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Clear Demo Data */}
        <button type="button"
          onClick={() => {
            if (window.confirm("Are you sure you want to exit demo mode and clear all sample data?")) {
              if (onClearDemoData) onClearDemoData();
            }
          }}
          style={{
            width: "100%",
            padding: 14,
            borderRadius: T.radius.md,
            border: `1px solid ${T.accent.primary}40`,
            background: T.accent.primaryDim,
            color: T.accent.primary,
            fontSize: 13,
            fontWeight: 700,
            cursor: "pointer",
            marginBottom: 8,
          }}
        >
          Clear Demo Data
        </button>

        {/* Factory Reset */}
        {!confirmFactoryReset ? (
          <button type="button"
            onClick={() => setConfirmFactoryReset(true)}
            style={{
              width: "100%",
              padding: 14,
              borderRadius: T.radius.md,
              border: `1px solid ${T.status.red}20`,
              background: T.status.redDim,
              color: T.status.red,
              fontSize: 13,
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            Factory Reset
          </button>
        ) : (
          <div>
            <p style={{ fontSize: 12, color: T.status.red, marginBottom: 12, fontWeight: 700 }}>
              Wipe EVERYTHING and reset to defaults?
            </p>
            <div style={{ display: "flex", gap: 8, flexDirection: isNarrowPhone ? "column" : "row" }}>
              <button type="button"
                onClick={() => {
                  onFactoryReset();
                  setConfirmFactoryReset(false);
                }}
                style={{
                  flex: 1,
                  padding: 12,
                  borderRadius: T.radius.md,
                  border: "none",
                  background: T.status.red,
                  color: "white",
                  fontSize: 13,
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Wipe Data
              </button>
              <button type="button"
                onClick={() => setConfirmFactoryReset(false)}
                style={{
                  flex: 1,
                  padding: 12,
                  borderRadius: T.radius.md,
                  border: `1px solid ${T.border.default}`,
                  background: "transparent",
                  color: T.text.secondary,
                  fontSize: 13,
                  cursor: "pointer",
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}
        </details>
      </section>
    </>
  );
}
