import type { Dispatch, SetStateAction } from "react";

import type { TaskChainTimeline } from "../cardIncentiveTaskChain.js";
import { T } from "../constants.js";
import DatePickerField from "../DatePickerField.js";
import {
  ManualAffixField,
  ManualEntrySection,
  ManualField,
  ManualFieldGrid,
  manualEntryInputStyle,
  manualEntryMonoInputStyle,
  manualEntryPrimaryActionStyle,
  manualEntrySecondaryActionStyle,
} from "../portfolio/manualEntry.js";
import RewardsConfirmationToggle from "./RewardsConfirmationToggle.js";
import RewardsEntrySheet from "./RewardsEntrySheet.js";
import {
  dateLabel,
  type CardIncentiveForm,
  type EditorState,
} from "./cardIncentivesPanelModel.js";

interface CardIncentiveEditorSheetProps {
  editor: EditorState;
  form: CardIncentiveForm;
  editorTimeline: TaskChainTimeline | null;
  setForm: Dispatch<SetStateAction<CardIncentiveForm>>;
  closeEditor: () => void;
  onBack?: () => void;
  confirmPosting: () => Promise<void>;
  completeTask: () => Promise<void>;
  saveTracking: () => Promise<void>;
}

export default function CardIncentiveEditorSheet({
  editor,
  form,
  editorTimeline,
  setForm,
  closeEditor,
  onBack,
  confirmPosting,
  completeTask,
  saveTracking,
}: CardIncentiveEditorSheetProps) {
  return (
        <RewardsEntrySheet
          open
          onClose={closeEditor}
          {...(onBack ? { onBack, backLabel: "Back to browse incentives" } : {})}
          eyebrow="Card incentive"
          title={
            editor.mode === "confirm"
              ? "Confirm issuer posting"
              : editor.mode === "complete_task"
                ? editor.taskId === editorTimeline?.enrollmentTaskId
                  ? "Record auto-pay enrollment"
                  : "Confirm 90-day enrollment"
                : editor.mode === "edit"
                  ? "Edit incentive tracker"
                  : "Track card incentive"
          }
          description={
            editor.mode === "confirm"
              ? "Realized value is recorded only from the amount you confirm in the issuer account."
              : editor.mode === "complete_task"
                ? "Use the actual date from your account activity. Checklist completion never counts as realized value."
                : "Use exact issuer-account dates. Catalog values stay withheld until you confirm a posted payout."
          }
          accent={T.status.purple}
        >
          {editor.mode === "confirm" ? (
            <>
              <ManualEntrySection
                label="Issuer-confirmed payout"
                description="Copy the final posted amount and posting date from your card account."
                accent={T.status.green}
                variant="plain"
              >
                <ManualFieldGrid minWidth={140}>
                  <ManualField label="Posted amount" hint="Required">
                    <ManualAffixField prefix="$">
                      <input
                        aria-label="Posted incentive amount"
                        inputMode="decimal"
                        value={form.postedAmount}
                        onChange={(event) => setForm((value) => ({ ...value, postedAmount: event.target.value }))}
                        style={{ ...manualEntryMonoInputStyle, paddingLeft: 30 }}
                      />
                    </ManualAffixField>
                  </ManualField>
                  <ManualField label="Posted date" hint="Required">
                    <DatePickerField
                      value={form.postedAt}
                      onChange={(postedAt) => setForm((value) => ({ ...value, postedAt }))}
                      ariaLabel="Incentive posted date"
                      title="Select incentive posted date"
                      style={manualEntryInputStyle}
                    />
                  </ManualField>
                </ManualFieldGrid>
              </ManualEntrySection>
              <button type="button" onClick={() => void confirmPosting()} style={manualEntryPrimaryActionStyle(T.status.green)}>
                Confirm posted payout
              </button>
            </>
          ) : editor.mode === "complete_task" ? (
            <>
              <ManualEntrySection
                label={
                  editor.taskId === editorTimeline?.enrollmentTaskId
                    ? "Auto-pay enrollment"
                    : "90-day enrollment"
                }
                description={
                  editor.taskId === editorTimeline?.enrollmentTaskId
                    ? `Must be completed by ${dateLabel(editorTimeline?.enrollmentDeadlineAt)}.`
                    : `Confirm only after ${dateLabel(editorTimeline?.holdEndsAt)}.`
                }
                accent={T.status.purple}
                variant="plain"
              >
                <ManualField label="Completed date" hint="Required">
                  <DatePickerField
                    value={form.taskCompletedAt}
                    onChange={(taskCompletedAt) => setForm((value) => ({ ...value, taskCompletedAt }))}
                    ariaLabel="Incentive task completed date"
                    title="Select checklist completion date"
                    style={manualEntryInputStyle}
                  />
                </ManualField>
              </ManualEntrySection>
              <div style={{ display: "grid", gridTemplateColumns: "minmax(86px, 0.4fr) minmax(0, 1fr)", gap: 8 }}>
                <button type="button" onClick={closeEditor} style={manualEntrySecondaryActionStyle}>
                  Cancel
                </button>
                <button type="button" onClick={() => void completeTask()} style={manualEntryPrimaryActionStyle(T.status.purple)}>
                  Save checklist progress
                </button>
              </div>
            </>
          ) : (
            <>
              <ManualEntrySection
                label="Eligibility and deadline"
                description={
                  editor.definition.kind === "task_chain"
                    ? "The catalog checklist is an unverified reference. Confirm the enrollment deadline and hold rule in your issuer account."
                    : "Discover sets the exact account-specific match end. Do not infer it from the calendar alone."
                }
                accent={T.status.purple}
                variant="plain"
              >
                <ManualFieldGrid minWidth={140}>
                  <ManualField label="Account opened" hint="Required">
                    <DatePickerField
                      value={form.accountOpenedAt}
                      onChange={(accountOpenedAt) => setForm((value) => ({ ...value, accountOpenedAt }))}
                      ariaLabel="Incentive account opened date"
                      title="Select account opened date"
                      style={manualEntryInputStyle}
                    />
                  </ManualField>
                  {editor.definition.kind === "earnings_match" ? (
                    <ManualField label="Issuer match ends" hint="Required">
                      <DatePickerField
                        value={form.matchEndsAt}
                        onChange={(matchEndsAt) => setForm((value) => ({ ...value, matchEndsAt }))}
                        ariaLabel="Issuer match end date"
                        title="Select issuer match end date"
                        style={manualEntryInputStyle}
                      />
                    </ManualField>
                  ) : null}
                </ManualFieldGrid>
                {editor.definition.kind === "task_chain" && editorTimeline ? (
                  <div style={{ marginTop: 8, color: T.text.secondary, fontSize: 10.5 }}>
                    Reference enrollment deadline: <strong>{dateLabel(editorTimeline.enrollmentDeadlineAt)}</strong> · verify with the issuer
                  </div>
                ) : null}
              </ManualEntrySection>
              <RewardsConfirmationToggle
                checked={form.eligibilityConfirmed}
                onChange={(eligibilityConfirmed) =>
                  setForm((value) => ({ ...value, eligibilityConfirmed }))
                }
                ariaLabel="Confirm new cardmember incentive eligibility"
                accent={T.status.purple}
              >
                {editor.definition.kind === "task_chain"
                  ? "I checked this account’s issuer terms and confirmed its automatic-payments statement-credit eligibility."
                  : "I checked this account’s issuer terms and confirmed its new-cardmember match eligibility."}
              </RewardsConfirmationToggle>
              <div style={{ fontSize: 10.5, color: T.text.dim, lineHeight: 1.4 }}>
                Catalog link (terms unverified): <a href={editor.definition.source} target="_blank" rel="noreferrer" style={{ color: T.accent.primary }}>issuer reference</a>. Confirm all terms before relying on this tracking aid. {editor.definition.notes}
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "minmax(86px, 0.4fr) minmax(0, 1fr)", gap: 8 }}>
                <button type="button" onClick={closeEditor} style={manualEntrySecondaryActionStyle}>
                  Cancel
                </button>
                <button type="button" onClick={() => void saveTracking()} style={manualEntryPrimaryActionStyle(T.status.purple)}>
                  {editor.mode === "edit" ? "Save changes" : "Start tracking"}
                </button>
              </div>
            </>
          )}
        </RewardsEntrySheet>
  );
}
