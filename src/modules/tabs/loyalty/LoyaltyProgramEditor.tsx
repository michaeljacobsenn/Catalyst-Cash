import type { Dispatch, FormEventHandler, SetStateAction } from "react";
import type { Card } from "../../../types/index.js";
import { T } from "../../constants.js";
import {
  ManualEntrySection,
  ManualField,
  ManualFieldGrid,
  manualEntryInputStyle,
  manualEntryMonoInputStyle,
  manualEntryPrimaryActionStyle,
  manualEntrySecondaryActionStyle,
} from "../../portfolio/manualEntry.js";
import type { LoyaltyExpirationMode, LoyaltyProgramType } from "../../loyaltyPrograms.js";
import RewardsEntrySheet from "../RewardsEntrySheet.js";

export interface LoyaltyProgramFormState {
  catalogId: string;
  name: string;
  type: LoyaltyProgramType;
  balance: string;
  eliteTier: string;
  expirationMode: LoyaltyExpirationMode;
  expiresAt: string;
  inactivityMonths: string;
  lastActivityDate: string;
  notes: string;
  trackingEnabled: boolean;
  trackingCardId: string;
}

interface LoyaltyProgramEditorProps {
  editing: boolean;
  form: LoyaltyProgramFormState;
  setForm: Dispatch<SetStateAction<LoyaltyProgramFormState>>;
  programOptions: Array<{ value: string; label: string }>;
  hasSelectedCatalogEntry: boolean;
  eligibleEstimateCards: Card[];
  gateProEnabled: boolean;
  trackingToggleActive: boolean;
  onSelectCatalogProgram: (catalogId: string) => void;
  onTrackingPreview: () => void;
  onUpgrade: (message: string) => void;
  onInfo: (message: string) => void;
  onClose: () => void;
  onSubmit: FormEventHandler<HTMLFormElement>;
}

const actionFooterStyle = {
  position: "sticky",
  bottom: -1,
  zIndex: 2,
  display: "grid",
  gridTemplateColumns: "94px minmax(0, 1fr)",
  gap: 8,
  margin: "0 -3px -3px",
  padding: "18px 3px 3px",
  background: `linear-gradient(180deg, transparent, ${T.bg.card} 38%)`,
} as const;

export default function LoyaltyProgramEditor({
  editing,
  form,
  setForm,
  programOptions,
  hasSelectedCatalogEntry,
  eligibleEstimateCards,
  gateProEnabled,
  trackingToggleActive,
  onSelectCatalogProgram,
  onTrackingPreview,
  onUpgrade,
  onInfo,
  onClose,
  onSubmit,
}: LoyaltyProgramEditorProps) {
  return (
    <RewardsEntrySheet
      open
      onClose={onClose}
      eyebrow="Loyalty workspace"
      title={editing ? "Edit loyalty balance" : "Add loyalty balance"}
      description="Keep the balance current and add only the expiration details you want Catalyst to monitor."
      accent={T.accent.primary}
    >
      <form data-loyalty-program-form="true" onSubmit={onSubmit} style={{ display: "grid", gap: 15 }}>
        <ManualEntrySection label="Program & balance" description="Select a program, or choose Other to add a custom one." variant="plain">
          <div style={{ display: "grid", gap: 11, paddingTop: 2 }}>
            <ManualField label="Select Program">
              <select aria-label="Select Program" value={form.catalogId} onChange={(event) => onSelectCatalogProgram(event.target.value)} style={manualEntryInputStyle}>
                {programOptions.map((option) => <option key={option.value || "other"} value={option.value}>{option.label}</option>)}
              </select>
            </ManualField>
            {!hasSelectedCatalogEntry && (
              <ManualFieldGrid minWidth={220}>
                <ManualField label="Program name">
                  <input aria-label="Program name" required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} style={manualEntryInputStyle} />
                </ManualField>
                <ManualField label="Type">
                  <select aria-label="Program type" value={form.type} onChange={(event) => setForm({ ...form, type: event.target.value as LoyaltyProgramType })} style={manualEntryInputStyle}>
                    <option value="bank">Card rewards</option><option value="hotel">Hotel</option><option value="airline">Airline</option><option value="rental">Rental</option><option value="other">Other</option>
                  </select>
                </ManualField>
              </ManualFieldGrid>
            )}
            <ManualFieldGrid minWidth={220}>
              <ManualField label="Official balance">
                <input aria-label="Point balance" inputMode="decimal" required disabled={editing} value={form.balance} onChange={(event) => setForm({ ...form, balance: event.target.value })} style={{ ...manualEntryMonoInputStyle, opacity: editing ? 0.62 : 1 }} />
              </ManualField>
              <ManualField label="Elite tier" hint="Optional">
                <input aria-label="Elite tier" value={form.eliteTier} onChange={(event) => setForm({ ...form, eliteTier: event.target.value })} style={manualEntryInputStyle} />
              </ManualField>
            </ManualFieldGrid>
            {editing && <div style={{ color: T.text.dim, fontSize: 10.5, fontWeight: 600, lineHeight: 1.4 }}>To correct the official balance, save these details and use Official on the program row.</div>}
          </div>
        </ManualEntrySection>

        <ManualEntrySection label="Card-earned estimate" description="Pro · estimate points from one exact, directly linked card. Transfers and cash-back cards are not included." variant="plain" style={{ paddingTop: 13, borderTop: `1px solid ${T.border.subtle}` }}>
          <div style={{ display: "grid", gap: 11, paddingTop: 2 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14 }}>
              <div style={{ minWidth: 0, color: T.text.secondary, fontSize: 12, lineHeight: 1.4 }}>
                <strong style={{ display: "block", color: T.text.primary, marginBottom: 2 }}>Estimate from linked-card purchases</strong>
                Starts after today so the official balance is never double-counted.
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={form.trackingEnabled}
                aria-label="Estimate points from card activity"
                data-loyalty-card-estimate-toggle="true"
                onClick={() => {
                  const nextEnabled = !form.trackingEnabled;
                  if (nextEnabled && !gateProEnabled) {
                    onTrackingPreview();
                    onUpgrade("Card-earned balance estimates are a Pro feature.");
                    return;
                  }
                  if (nextEnabled && eligibleEstimateCards.length === 0) {
                    onTrackingPreview();
                    onInfo("No linked card directly earns this program's currency. Link or identify the exact card product first.");
                    return;
                  }
                  setForm({ ...form, trackingEnabled: nextEnabled, trackingCardId: nextEnabled ? form.trackingCardId : "" });
                }}
                style={{ width: 48, height: 28, minWidth: 48, minHeight: 28, borderRadius: 999, border: "none", background: trackingToggleActive ? T.accent.primary : T.border.strong, padding: 3, cursor: "pointer", flexShrink: 0, position: "relative", overflow: "hidden", boxSizing: "border-box", transition: "background .18s ease" }}
              >
                <span aria-hidden="true" style={{ display: "block", position: "absolute", top: 3, left: 3, width: 22, height: 22, borderRadius: "50%", background: "#fff", transform: trackingToggleActive ? "translateX(20px)" : "translateX(0)", transition: "transform .2s cubic-bezier(.34,1.56,.64,1)" }} />
              </button>
            </div>
            {form.trackingEnabled && (eligibleEstimateCards.length > 0 ? (
              <ManualField label="Linked card" hint="One card in v1">
                <select aria-label="Linked card for estimate" required value={form.trackingCardId} onChange={(event) => setForm({ ...form, trackingCardId: event.target.value })} style={manualEntryInputStyle}>
                  <option value="">Choose a card</option>
                  {eligibleEstimateCards.map((card) => <option key={card.id} value={card.id}>{card.nickname || card.name}</option>)}
                </select>
              </ManualField>
            ) : <div style={{ color: T.status.amber, fontSize: 11.5, lineHeight: 1.4 }}>No linked card directly earns this program's currency. Link or identify the exact card product first.</div>)}
          </div>
        </ManualEntrySection>

        <ManualEntrySection label="Expiration" description="Leave this off when the program does not expire or you do not want reminders." variant="plain" style={{ paddingTop: 13, borderTop: `1px solid ${T.border.subtle}` }}>
          <div style={{ display: "grid", gap: 11, paddingTop: 2 }}>
            <ManualField label="Expiration tracking">
              <select aria-label="Expiration tracking" value={form.expirationMode} onChange={(event) => setForm({ ...form, expirationMode: event.target.value as LoyaltyExpirationMode })} style={manualEntryInputStyle}>
                <option value="none">No expiration set</option><option value="fixed">Fixed expiration date</option><option value="inactivity">Inactivity window {gateProEnabled ? "" : "— Pro"}</option>
              </select>
            </ManualField>
            {form.expirationMode === "fixed" && <ManualField label="Expiration date"><input aria-label="Expiration date" type="date" required value={form.expiresAt} onChange={(event) => setForm({ ...form, expiresAt: event.target.value })} style={manualEntryInputStyle} /></ManualField>}
            {form.expirationMode === "inactivity" && (
              <ManualFieldGrid minWidth={145}>
                <ManualField label="Inactive after" hint="Months"><input aria-label="Inactivity months" inputMode="numeric" required value={form.inactivityMonths} onChange={(event) => setForm({ ...form, inactivityMonths: event.target.value })} style={manualEntryMonoInputStyle} /></ManualField>
                <ManualField label="Last activity"><input aria-label="Last activity date" type="date" required value={form.lastActivityDate} onChange={(event) => setForm({ ...form, lastActivityDate: event.target.value })} style={manualEntryInputStyle} /></ManualField>
              </ManualFieldGrid>
            )}
          </div>
        </ManualEntrySection>

        <ManualField label="Notes" hint="Optional"><textarea aria-label="Program notes" rows={2} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} style={{ ...manualEntryInputStyle, minHeight: 78, resize: "vertical" }} /></ManualField>
        <div style={actionFooterStyle}>
          <button type="button" onClick={onClose} style={manualEntrySecondaryActionStyle}>Cancel</button>
          <button type="submit" style={manualEntryPrimaryActionStyle(T.accent.primary)}>{editing ? "Save changes" : "Save program"}</button>
        </div>
      </form>
    </RewardsEntrySheet>
  );
}
