  import { T } from "../constants.js";
  import { haptic } from "../haptics.js";
  import { ExternalLink,Loader2,Shield } from "../icons";
  import { getConnections } from "../plaid/connectionState.js";
  import { removeConnection } from "../plaid/accountLifecycle.js";
  import { runSecurityDataDeletion } from "../recoveryFlows.js";
  import { Label,ListRow,NoticeBanner } from "../ui.js";
  import { db } from "../utils.js";

const Toggle = ({ value, onChange, ariaLabel, disabled = false }) => (
  <button
    type="button"
    onClick={() => onChange(!value)}
    aria-label={ariaLabel}
    aria-disabled={disabled}
    disabled={disabled}
    style={{
      width: 48,
      height: 28,
      minWidth: 48,
      minHeight: 28,
      borderRadius: 14,
      border: "none",
      padding: 0,
      margin: 0,
      WebkitAppearance: "none",
      appearance: "none",
      background: value ? T.accent.primary : T.text.muted,
      cursor: disabled ? "not-allowed" : "pointer",
      position: "relative",
      flexShrink: 0,
      transition: "background .25s ease",
      boxShadow: value ? `0 0 10px ${T.accent.primaryDim}` : "none",
      opacity: disabled ? 0.6 : 1,
    }}
  >
    <div
      style={{
        width: 22,
        height: 22,
        borderRadius: 11,
        background: "white",
        position: "absolute",
        top: 3,
        left: value ? 23 : 3,
        transition: "left .25s cubic-bezier(.16,1,.3,1)",
        boxShadow: "0 1px 3px rgba(0,0,0,0.3)",
      }}
    />
  </button>
);

export default function SecuritySection({
  activeMenu,
  appPasscode,
  handlePasscodeChange,
  requireAuth,
  handleRequireAuthToggle,
  useFaceId,
  handleUseFaceIdToggle,
  biometricToggleBusy,
  secretStorageStatus,
  lockTimeout,
  handleLockTimeoutChange,
  confirmDataDeletion,
  setConfirmDataDeletion,
  deletionInProgress,
  setDeletionInProgress,
  onConfirmDataDeletion,
}) {
  const nativeUnavailable = secretStorageStatus?.mode === "native-unavailable";
  const nativeChecking = secretStorageStatus?.mode === "native-checking";
  const webLimited = secretStorageStatus?.mode === "web-limited";
  const secureControlsDisabled = nativeUnavailable || nativeChecking || webLimited;

  return (
    <section
      style={{
        display: activeMenu === "security" ? "block" : "none",
        padding: "18px 2px 22px",
        borderTop: `1px solid ${T.status.red}32`,
        borderBottom: `1px solid ${T.border.subtle}`,
        background: "transparent",
      }}
    >
      <Label>Security Suite</Label>
      {(nativeUnavailable || webLimited) && (
        <NoticeBanner
          tone={nativeUnavailable ? "error" : "warning"}
          compact
          style={{ marginBottom: 14 }}
          title={nativeUnavailable ? "Secure Storage Unavailable" : "Native-Only Security On Web"}
          message={secretStorageStatus?.message}
        />
      )}
      <div style={{
        marginBottom: 18,
        background: "transparent",
        borderRadius: 0,
        border: "none",
        borderTop: `1px solid ${T.status.red}22`,
        borderBottom: `1px solid ${T.border.subtle}`,
        overflow: "hidden",
      }}>
        <ListRow
          title="App Passcode (4-8 Digits)"
          description={requireAuth ? "Protected while App Lock is on; turn off App Lock to change it" : "Required failsafe before enabling App Lock"}
          action={
            <>
              <form onSubmit={e => e.preventDefault()}>
                <input
                  type="password"
                  data-align="center"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={8}
                  value={appPasscode || ""}
                  onChange={handlePasscodeChange}
                  placeholder="••••"
                  aria-label="App passcode"
                  autoComplete="new-password"
                  disabled={secureControlsDisabled || requireAuth}
                  style={{
                    width: 96,
                    padding: "10px 8px",
                    borderRadius: T.radius.md,
                    border: `1px solid ${T.border.default}`,
                    background: T.bg.elevated,
                    color: T.text.primary,
                    fontSize: 16,
                    textAlign: "center",
                    letterSpacing: 4,
                    fontFamily: T.font.mono,
                    opacity: secureControlsDisabled || requireAuth ? 0.45 : 1,
                    cursor: secureControlsDisabled || requireAuth ? "not-allowed" : "text",
                  }}
                />
              </form>
              {/^[0-9]{4,8}$/.test(appPasscode || "") && (() => {
                const pin = appPasscode;
                const allSame = /^([0-9])\1+$/.test(pin);
                const ascending = "0123456789".includes(pin);
                const descending = "9876543210".includes(pin);
                const sequential = ascending || descending;
                const isWeak = allSame || sequential;
                const strengthLabel = isWeak ? "Weak" : "Good";
                const strengthColor = isWeak ? T.status.amber : T.status.green;
                return (
                  <div style={{ marginTop: 6, fontSize: 10, fontWeight: 700, color: strengthColor, textAlign: "right" }}>
                    {strengthLabel}
                    {isWeak && (
                      <span style={{ fontWeight: 500, color: T.text.muted, display: "block", marginTop: 2 }}>
                        {allSame ? "Avoid repeated digits" : "Avoid sequences"}
                      </span>
                    )}
                  </div>
                );
              })()}
            </>
          }
        />

        <ListRow
          title="Require Passcode"
          description="Lock app natively on launch or background"
          isLast={!requireAuth}
          style={{ opacity: /^[0-9]{4,8}$/.test(appPasscode || "") ? 1 : 0.5 }}
          action={
            <div style={{ pointerEvents: secureControlsDisabled ? "none" : "auto", opacity: secureControlsDisabled ? 0.45 : 1 }}>
              <Toggle value={requireAuth} onChange={handleRequireAuthToggle} ariaLabel="Require Passcode" />
            </div>
          }
        />

      {requireAuth && (
        <>
          <ListRow
            title="Enable Face ID / Touch ID"
            description={biometricToggleBusy ? "Verifying biometrics..." : "Use biometrics for faster unlocking"}
            action={
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  pointerEvents: secureControlsDisabled || biometricToggleBusy ? "none" : "auto",
                  opacity: secureControlsDisabled ? 0.45 : 1,
                }}
              >
                {biometricToggleBusy ? <Loader2 size={14} style={{ color: T.text.muted, animation: "spin 1s linear infinite" }} /> : null}
                <Toggle
                  value={useFaceId}
                  onChange={handleUseFaceIdToggle}
                  ariaLabel="Enable Face ID / Touch ID"
                  disabled={secureControlsDisabled || biometricToggleBusy}
                />
              </div>
            }
          />
          <ListRow
            title="Relock After"
            description="Time before requiring re-authentication"
            isLast
            action={
              <select
                value={lockTimeout}
                onChange={e => {
                  const v = parseInt(e.target.value);
                  void handleLockTimeoutChange(v);
                }}
                aria-label="Relock timeout"
                style={{
                  fontSize: 12,
                  padding: "8px 12px",
                  borderRadius: T.radius.md,
                  border: `1px solid ${T.border.default}`,
                  background: T.bg.elevated,
                  color: T.text.primary,
                  fontFamily: T.font.mono,
                  fontWeight: 600,
                }}
              >
                <option value={0}>Immediately</option>
                <option value={60}>1 minute</option>
                <option value={300}>5 minutes</option>
                <option value={900}>15 minutes</option>
                <option value={1800}>30 minutes</option>
                <option value={3600}>1 hour</option>
              </select>
            }
          />
        </>
      )}
      </div>

      <div style={{ marginTop: 24, paddingTop: 20, borderTop: `1px solid ${T.border.subtle}` }}>
        <Label>Legal & Privacy</Label>
        <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 8 }}>
          <a
            href="https://catalystcash.app/privacy"
            target="_blank"
            rel="noreferrer"
            style={{
              textAlign: "left",
              padding: "12px 16px",
              borderRadius: 0,
              background: "transparent",
              border: "none",
              borderBottom: `1px solid ${T.border.subtle}`,
              color: T.text.primary,
              fontSize: 13,
              fontWeight: 600,
              cursor: "pointer",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              textDecoration: "none",
            }}
          >
            <span>Privacy Policy</span>
            <ExternalLink size={14} color={T.text.dim} />
          </a>
          <a
            href="https://catalystcash.app/terms"
            target="_blank"
            rel="noreferrer"
            style={{
              textAlign: "left",
              padding: "12px 16px",
              borderRadius: 0,
              background: "transparent",
              border: "none",
              borderBottom: `1px solid ${T.border.subtle}`,
              color: T.text.primary,
              fontSize: 13,
              fontWeight: 600,
              cursor: "pointer",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              textDecoration: "none",
            }}
          >
            <span>Terms of Service</span>
            <ExternalLink size={14} color={T.text.dim} />
          </a>
          <NoticeBanner
            tone="warning"
            compact
            title="AI Disclaimer"
            message="Catalyst Cash is not a fiduciary and does not replace licensed financial, tax, or legal advice. Use AI guidance to frame decisions, not to bypass professional judgment."
          />
          <NoticeBanner
            tone="info"
            compact
            title="Card designs"
            message="Card designs and issuer marks are the property of their respective issuers and are shown for identification only."
          />
          <NoticeBanner
            tone="info"
            compact
            title="Privacy"
            message="Core financial data stays on-device. Chat history is encrypted at rest, auto-expires after 24 hours, and AI requests are scrubbed before leaving the device."
          />

          {/* CCPA/GDPR Data Deletion */}
          <div style={{ marginTop: 12, paddingTop: 12, borderTop: `1px solid ${T.border.subtle}` }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: T.text.secondary, marginBottom: 6 }}>
              Your Data Rights (CCPA / GDPR)
            </div>
            <p style={{ fontSize: 10, color: T.text.muted, lineHeight: 1.5, margin: "0 0 10px" }}>
              Under the California Consumer Privacy Act (CCPA) and General Data Protection Regulation (GDPR),
              you have the right to request deletion of all personal data.
            </p>
            {!confirmDataDeletion ? (
              <button type="button"
                onClick={() => {
                  setConfirmDataDeletion(true);
                  haptic.medium();
                }}
                style={{
                  width: "100%",
                  padding: "12px 16px",
                  borderRadius: T.radius.md,
                  border: `1px solid ${T.status.red}30`,
                  background: T.status.redDim,
                  color: T.status.red,
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 8,
                  transition: "transform .2s, opacity .2s, background-color .2s, border-color .2s, color .2s, box-shadow .2s",
                }}
              >
                <Shield size={14} />
                Request Data Deletion
              </button>
            ) : (
              <div
                style={{
                  padding: 14,
                  borderRadius: T.radius.md,
                  background: T.status.redDim,
                  border: `1px solid ${T.status.red}40`,
                  animation: "fadeIn .3s ease-out",
                }}
              >
                <p
                  style={{
                    fontSize: 11,
                    color: T.status.red,
                    fontWeight: 600,
                    margin: "0 0 8px",
                    lineHeight: 1.5,
                  }}
                >
                  This will permanently erase all data from your device:
                </p>
                <ul
                  style={{
                    fontSize: 10,
                    color: T.text.secondary,
                    lineHeight: 1.6,
                    margin: "0 0 12px",
                    paddingLeft: 16,
                  }}
                >
                  <li>All financial data, audit history, and settings</li>
                  <li>Encrypted chat history and session memory</li>
                  <li>All connected bank accounts (Plaid access revoked)</li>
                  <li>API keys and secure keychain items</li>
                </ul>
                <div style={{ display: "flex", gap: 8 }}>
                  <button type="button"
                    onClick={() => setConfirmDataDeletion(false)}
                    style={{
                      flex: 1,
                      padding: "10px 0",
                      borderRadius: T.radius.md,
                      border: "none",
                      background: "transparent",
                      color: T.status.red,
                      opacity: 0.8,
                      fontSize: 11,
                      fontWeight: 700,
                      cursor: "pointer",
                    }}
                  >
                    Cancel
                  </button>
                  <button type="button"
                    disabled={deletionInProgress}
                    onClick={async () => {
                      setDeletionInProgress(true);
                      haptic.destructiveConfirmation();
                      try {
                        await runSecurityDataDeletion(onConfirmDataDeletion, async () => {
                          const { deleteRegisteredSecureItems } = await import("../secureDataDeletion.js");
                          await deleteRegisteredSecureItems();
                          await db.clear();
                        }, async () => {
                          const conns = await getConnections() as Array<{ id?: string }>;
                          for (const conn of conns) {
                            if (!conn?.id) continue;
                            await removeConnection(conn.id);
                          }
                        });
                      } catch {
                        setDeletionInProgress(false);
                        setConfirmDataDeletion(false);
                      }
                    }}
                    style={{
                      flex: 2,
                      padding: "10px 0",
                      borderRadius: T.radius.md,
                      border: "none",
                      background: T.status.red,
                      color: "white",
                      fontSize: 11,
                      fontWeight: 800,
                      cursor: deletionInProgress ? "wait" : "pointer",
                      opacity: deletionInProgress ? 0.7 : 1,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 6,
                    }}
                  >
                    {deletionInProgress ? <Loader2 size={12} className="spin" /> : <Shield size={12} />}
                    {deletionInProgress ? "Deleting..." : "Confirm Deletion"}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
