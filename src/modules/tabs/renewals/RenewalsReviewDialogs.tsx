import DetectedSuggestionDecisionDialog from "./DetectedSuggestionDecisionDialog";
import ExpectedChargeReviewDialog from "./ExpectedChargeReviewDialog";
import { buildDetectedSubscriptionDraft } from "./detectedSubscriptionDraft";
import type { ExpectedChargeReviewController } from "./useExpectedChargeReview";
import type { useDetectedSuggestionDecisions } from "./useDetectedSuggestionDecisions";
import type { GroupedRenewalItem, RenewalDraftState } from "./model.js";
import type { DetectedRenewalSuggestion } from "../../renewalLedgerLinks/types.js";
import type { BankAccount, Card, Renewal } from "../../../types/index.js";

interface RenewalsReviewDialogsProps {
  detectedDecisions: ReturnType<typeof useDetectedSuggestionDecisions>;
  expectedChargeReview: ExpectedChargeReviewController;
  renewals: Renewal[];
  cards: Card[];
  bankAccounts: BankAccount[];
  onOpenAddReviewDraft: (draft: RenewalDraftState, suggestion?: DetectedRenewalSuggestion | null) => void;
  onCancelRenewal: (renewal: GroupedRenewalItem, renewalIndex: number) => void;
  onPauseRenewal: (renewal: GroupedRenewalItem, renewalIndex: number) => void;
  onOpenLedger: () => void;
}

/**
 * The renewals tab's two review dialogs and the decisions they hand back.
 *
 * Both answer the same question from different evidence: a detected suggestion asks
 * whether an unknown charge should become a tracked expense, and an expected-charge
 * review asks whether a tracked expense that did not post is still real. Keeping
 * them together keeps that shared vocabulary in one place, and keeps the tab free of
 * dialog wiring.
 */
export default function RenewalsReviewDialogs({
  detectedDecisions,
  expectedChargeReview,
  renewals,
  cards,
  bankAccounts,
  onOpenAddReviewDraft,
  onCancelRenewal,
  onPauseRenewal,
  onOpenLedger,
}: RenewalsReviewDialogsProps) {
  const expectedCharge = expectedChargeReview.active;
  return (
    <>
      {detectedDecisions.suggestion ? (
        <DetectedSuggestionDecisionDialog
          suggestion={detectedDecisions.suggestion}
          renewals={renewals}
          intent={detectedDecisions.intent}
          saving={detectedDecisions.saving}
          error={detectedDecisions.error}
          onClose={detectedDecisions.close}
          onCreateNew={() => {
            const suggestion = detectedDecisions.suggestion;
            if (!suggestion) return;
            const draft = buildDetectedSubscriptionDraft(suggestion, cards, bankAccounts);
            if (!draft) return;
            detectedDecisions.close();
            onOpenAddReviewDraft(draft, suggestion);
          }}
          onOneTime={detectedDecisions.dismissLane}
          onDismiss={detectedDecisions.dismissEvidence}
          onAlreadyTracked={detectedDecisions.linkSelectedRenewal}
        />
      ) : null}
      {expectedCharge ? (
        <ExpectedChargeReviewDialog
          candidate={expectedCharge}
          saving={expectedChargeReview.saving}
          error={expectedChargeReview.error}
          onClose={expectedChargeReview.close}
          onCancelled={() => {
            onCancelRenewal(expectedCharge.renewal as GroupedRenewalItem, expectedCharge.renewalIndex);
          }}
          onPaused={() => {
            expectedChargeReview.close();
            onPauseRenewal(
              {
                ...expectedCharge.renewal,
                nextDue: expectedCharge.expectedDate,
                originalIndex: expectedCharge.renewalIndex,
              } as GroupedRenewalItem,
              expectedCharge.renewalIndex
            );
          }}
          onReviewLedger={() => {
            expectedChargeReview.close();
            onOpenLedger();
          }}
          onWaived={() => {
            void expectedChargeReview.record(expectedCharge, "waived");
          }}
          onStillExpected={() => {
            void expectedChargeReview.record(expectedCharge, "still_expected");
          }}
        />
      ) : null}
    </>
  );
}
