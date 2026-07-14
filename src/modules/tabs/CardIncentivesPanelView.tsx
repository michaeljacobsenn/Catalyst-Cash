import type { Dispatch, SetStateAction } from "react";

import type { Card as PortfolioCard, CustomValuations } from "../../types/index.js";
import {
  CARD_INCENTIVE_ESTIMATE_LABEL,
  estimateEarningsMatchFromCatalogMath,
} from "../cardIncentiveEarningsMatch.js";
import { getTaskChainStatus, type TaskChainTimeline } from "../cardIncentiveTaskChain.js";
import {
  getEffectiveCardIncentiveStatus,
  type TrackedCardIncentive,
} from "../cardIncentives.js";
import BrandMark from "../components/BrandMark.js";
import { T } from "../constants.js";
import { ChevronUp, Gift, Plus } from "../icons";
import type { RewardOffer } from "../rewardOffers.js";
import type { TransactionRecord } from "./transactionFeed/types.js";
import CardIncentiveEditorSheet from "./CardIncentiveEditorSheet.js";
import { RewardsSectionDisclosureToggle } from "./RewardsSectionDisclosure.js";
import {
  rewardsCatalogRowHeaderStyle,
  rewardsCatalogRowIdentityStyle,
  rewardsResponsiveHeaderStyle,
  rewardsResponsivePanelStyle,
} from "./rewardsResponsiveStyles.js";
import {
  rewardsCompactActionClusterStyle,
  rewardsCompactBrowseRowStyle,
  rewardsCompactBrowseShellStyle,
  rewardsCompactInlineActionStyle,
  rewardsCompactListStyle,
  rewardsCompactMetaStyle,
  rewardsCompactRecordFooterStyle,
  rewardsCompactRecordStyle,
  rewardsCompactTrackButtonStyle,
  rewardsSectionActionClusterStyle,
  rewardsSectionActionStyle,
  rewardsSectionBoundaryStyle,
  rewardsSectionHeaderStyle,
  rewardsSectionHelperTextStyle,
  rewardsSectionIconStyle,
  rewardsSectionStatusPillStyle,
  rewardsSectionTitleClusterStyle,
  rewardsSectionTitleContentStyle,
  rewardsSectionTitleStyle,
} from "./rewardsCompactRecords.js";
import {
  dateLabel,
  definitionForTracked,
  money,
  taskChainTimeline,
  todayKey,
  type BrowseableIncentive,
  type CardIncentiveForm,
  type EditorState,
} from "./cardIncentivesPanelModel.js";

interface CardIncentivesPanelViewProps {
  activeCreditCards: PortfolioCard[];
  transactions: unknown[];
  customValuations?: CustomValuations | undefined;
  activeOffers: RewardOffer[];
  sectionExpanded: boolean;
  showBrowse: boolean;
  browseable: BrowseableIncentive[];
  visibleTracked: TrackedCardIncentive[];
  editor: EditorState | null;
  form: CardIncentiveForm;
  editorTimeline: TaskChainTimeline | null;
  setForm: Dispatch<SetStateAction<CardIncentiveForm>>;
  onToggleSection: () => void;
  onToggleBrowse: () => void;
  openTrack: (definition: BrowseableIncentive) => void;
  openEdit: (incentive: TrackedCardIncentive, definition: BrowseableIncentive) => void;
  openConfirmation: (
    incentive: TrackedCardIncentive,
    definition: BrowseableIncentive
  ) => void;
  openTaskCompletion: (
    incentive: TrackedCardIncentive,
    definition: BrowseableIncentive,
    taskId: string
  ) => void;
  cancelTracking: (incentive: TrackedCardIncentive) => Promise<void>;
  archiveTracking: (incentive: TrackedCardIncentive) => Promise<void>;
  closeEditor: () => void;
  confirmPosting: () => Promise<void>;
  completeTask: () => Promise<void>;
  saveTracking: () => Promise<void>;
}

export default function CardIncentivesPanelView({
  activeCreditCards,
  transactions,
  customValuations,
  activeOffers,
  sectionExpanded,
  showBrowse,
  browseable,
  visibleTracked,
  editor,
  form,
  editorTimeline,
  setForm,
  onToggleSection,
  onToggleBrowse,
  openTrack,
  openEdit,
  openConfirmation,
  openTaskCompletion,
  cancelTracking,
  archiveTracking,
  closeEditor,
  confirmPosting,
  completeTask,
  saveTracking,
}: CardIncentivesPanelViewProps) {
  return (
    <section
      className="fade-in"
      data-rewards-open-section="card-incentives"
      data-rewards-panel-card="card-incentives"
      style={{ ...rewardsSectionBoundaryStyle(10), ...rewardsResponsivePanelStyle }}
    >
      <div data-rewards-tracker-section-header="card-incentives" style={rewardsSectionHeaderStyle}>
        <div style={rewardsResponsiveHeaderStyle}>
          <RewardsSectionDisclosureToggle
            sectionId="card-incentives"
            label="Card Incentives"
            expanded={sectionExpanded}
            onToggle={onToggleSection}
          >
            <div style={rewardsSectionTitleClusterStyle}>
              <span style={rewardsSectionIconStyle(T.status.green)}>
                <Gift size={16} />
              </span>
              <div style={rewardsSectionTitleContentStyle}>
                <div style={rewardsSectionTitleStyle}>Card Incentives</div>
                <span style={rewardsSectionStatusPillStyle(T.status.green)}>
                  {visibleTracked.length} tracked
                </span>
              </div>
            </div>
          </RewardsSectionDisclosureToggle>
          <div style={rewardsSectionActionClusterStyle}>
            <button
              type="button"
              onClick={onToggleBrowse}
              aria-expanded={showBrowse}
              style={rewardsSectionActionStyle(T.status.green)}
            >
              {showBrowse ? <ChevronUp size={12} /> : <Plus size={12} />}
              {showBrowse ? "Close" : "Add"}
            </button>
          </div>
        </div>
        {sectionExpanded ? (
          <div data-rewards-tracker-body="true" style={{ minWidth: 0, display: "grid", gap: 6 }}>
            <div style={rewardsSectionHelperTextStyle}>
              Track issuer programs such as annual credits, spend bonuses, and temporary earning boosts.
            </div>
            {visibleTracked.length === 0 ? (
              <div style={rewardsSectionHelperTextStyle}>
                No incentive programs are being tracked yet. Add a confirmed issuer program to begin.
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      <div
        id="card-incentives-content"
        data-rewards-section-content="card-incentives"
        hidden={!sectionExpanded}
        style={{ display: sectionExpanded ? "contents" : "none" }}
      >
        {showBrowse && browseable.length > 0 ? (
          <div data-card-incentive-browse style={rewardsCompactBrowseShellStyle}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 900, color: T.text.primary, display: "flex", alignItems: "center", gap: 6 }}>
                <Gift size={14} /> Available card incentives
              </div>
              <div style={{ fontSize: 10, color: T.text.secondary, lineHeight: 1.3, marginTop: 1 }}>
                Matched to eligible cards already in your vault.
              </div>
            </div>
            <div style={rewardsCompactListStyle}>
              {browseable.map((definition) => {
                const issuerLabel = definition.issuer || definition.matchedCardName || definition.cardName;
                return (
                  <div key={`${definition.id}:${definition.matchedCardId}`} data-rewards-list-row="catalog-incentive" style={rewardsCompactBrowseRowStyle}>
                    <div style={rewardsCatalogRowHeaderStyle}>
                      <div style={rewardsCatalogRowIdentityStyle}>
                        <BrandMark
                          identifier={issuerLabel}
                          kind="institution"
                          size="sm"
                          fallback={issuerLabel}
                          style={{ width: 30, height: 30, minWidth: 30, minHeight: 30, borderRadius: 8, border: `1px solid ${T.border.subtle}`, background: T.bg.surface, boxShadow: "none" }}
                        />
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 13, fontWeight: 900, color: T.text.primary, lineHeight: 1.15, overflowWrap: "anywhere" }}>
                            {definition.title}
                          </div>
                          <div style={{ ...rewardsCompactMetaStyle, marginTop: 2 }}>
                            {definition.matchedCardName || definition.cardName} · verified {definition.verifiedAt}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => openTrack(definition)}
                        aria-label={`Track ${definition.title} for ${definition.matchedCardName || definition.cardName}`}
                        style={rewardsCompactTrackButtonStyle(T.status.purple, false)}
                      >
                        Track
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        {visibleTracked.length > 0 ? (
          <div data-card-incentive-list data-rewards-list="card-incentives" style={rewardsCompactListStyle}>
            {visibleTracked.map((incentive) => {
              const definition = definitionForTracked(incentive, activeCreditCards);
              if (!definition) return null;
              const isTaskChain = definition.kind === "task_chain";
              const reward = definition.reward as {
                rate?: number;
                capAmount?: number | null;
                amount?: number;
              };
              const estimate =
                !isTaskChain && incentive.accountOpenedAt && incentive.matchEndsAt
                  ? estimateEarningsMatchFromCatalogMath({
                      transactions: transactions as TransactionRecord[],
                      cards: activeCreditCards,
                      cardId: incentive.cardId,
                      windowStart: incentive.accountOpenedAt,
                      windowEnd: incentive.matchEndsAt,
                      matchRate: reward.rate,
                      capAmount: reward.capAmount,
                      customValuations,
                      activeOffers,
                    })
                  : null;
              const timeline = isTaskChain ? taskChainTimeline(definition, incentive) : null;
              const holdTaskId = timeline?.holdTaskId;
              const status =
                isTaskChain && timeline
                  ? getTaskChainStatus(timeline, incentive.status, todayKey())
                  : getEffectiveCardIncentiveStatus(incentive, todayKey()) || incentive.status;
              const received = status === "received" && incentive.confirmedPayout;
              const canConfirmHold = Boolean(
                timeline?.enrolledAt &&
                timeline.holdEndsAt &&
                todayKey() >= timeline.holdEndsAt &&
                !timeline.holdConfirmedAt
              );
              const tone = received
                ? T.status.green
                : status === "cancelled" || status === "missed"
                  ? T.status.red
                  : status === "action_required" || status === "awaiting_post"
                    ? T.status.amber
                    : T.status.purple;
              const statusLabel = received
                ? "Received"
                : status === "action_required"
                  ? "Action needed"
                  : status === "awaiting_post"
                    ? "Awaiting post"
                    : status === "cancelled"
                      ? "Cancelled"
                      : status === "missed"
                        ? "Missed"
                        : status === "holding"
                          ? "In progress"
                          : "Tracking";
              return (
                <div
                  key={incentive.id}
                  data-card-incentive-row={status}
                  data-card-incentive-kind={definition.kind}
                  data-rewards-list-row="card-incentive"
                  style={rewardsCompactRecordStyle}
                >
                  <div style={rewardsCatalogRowHeaderStyle}>
                    <div style={rewardsCatalogRowIdentityStyle}>
                      <BrandMark
                        identifier={incentive.issuer || incentive.cardName}
                        kind="institution"
                        size="sm"
                        fallback={incentive.issuer || incentive.cardName}
                        style={{ width: 30, height: 30, minWidth: 30, minHeight: 30, borderRadius: 8, border: `1px solid ${T.border.subtle}`, background: T.bg.surface, boxShadow: "none" }}
                      />
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 14, fontWeight: 950, color: T.text.primary, lineHeight: 1.2 }}>
                          {definition.title}
                        </div>
                        <div style={{ ...rewardsCompactMetaStyle, marginTop: 2 }}>
                          {incentive.cardName}
                          {isTaskChain
                            ? ` · enroll by ${dateLabel(timeline?.enrollmentDeadlineAt)}`
                            : ` · match ends ${incentive.matchEndsAt || "not set"}`}
                        </div>
                      </div>
                    </div>
                    <span style={{ padding: "2px 6px", borderRadius: 999, border: `1px solid ${tone}24`, background: "transparent", color: tone, fontSize: 9, fontWeight: 900, whiteSpace: "nowrap" }}>
                      {statusLabel}
                    </span>
                  </div>

                  <div style={{ display: "grid", gap: 3 }}>
                    <div style={{ fontSize: 11.5, fontWeight: 850, color: tone, lineHeight: 1.25 }}>
                      {received
                        ? `${money(incentive.confirmedPayout?.valueUsd || 0)} received · user confirmed`
                        : isTaskChain
                          ? `Expected issuer credit — not realized: ${money(Number(reward.amount) || 0)}`
                          : `${CARD_INCENTIVE_ESTIMATE_LABEL}: ${money(estimate?.estimatedMatchValueUsd || 0)}`}
                    </div>
                    {!received ? (
                      <div style={{ ...rewardsCompactMetaStyle, whiteSpace: "normal", overflow: "visible", textOverflow: "clip" }}>
                        {isTaskChain
                          ? "Checklist progress and the expected credit are not included in realized Value Proof."
                          : `Based on ${money(estimate?.eligibleRewardValueUsd || 0)} of eligible post-cap rewards. Not included in realized Value Proof.`}
                      </div>
                    ) : null}
                  </div>

                  {isTaskChain && timeline ? (
                    <div
                      data-card-incentive-checklist
                      style={{
                        marginTop: 2,
                        padding: "8px 0 0",
                        borderTop: `1px solid ${T.border.subtle}`,
                        display: "grid",
                        gap: 6,
                      }}
                    >
                      <div style={{ fontSize: 10.5, color: timeline.enrolledAt ? T.status.green : T.text.secondary }}>
                        {timeline.enrolledAt ? "Done:" : "Next:"} Enroll in automatic payments by {dateLabel(timeline.enrollmentDeadlineAt)}
                        {timeline.enrolledAt ? ` · recorded ${dateLabel(timeline.enrolledAt)}` : ""}
                      </div>
                      <div style={{ fontSize: 10.5, color: timeline.holdConfirmedAt ? T.status.green : T.text.secondary }}>
                        {timeline.holdConfirmedAt ? "Done:" : "Next:"} Remain enrolled for 90 consecutive days
                        {timeline.holdEndsAt ? ` · through ${dateLabel(timeline.holdEndsAt)}` : ""}
                      </div>
                      {timeline.holdConfirmedAt ? (
                        <div style={{ fontSize: 10.5, color: T.text.secondary }}>
                          Posting window: {dateLabel(timeline.postingEarliestAt)} to {dateLabel(timeline.postingLatestAt)}
                        </div>
                      ) : null}
                      <div style={{ fontSize: 10, color: T.text.dim }}>
                        Reminder plan: 14, 7, and 1 day before enrollment; then the 90-day and 8-week checks.
                      </div>
                    </div>
                  ) : null}

                  <div data-rewards-record-footer="card-incentive" style={rewardsCompactRecordFooterStyle}>
                    <div style={{ ...rewardsCompactMetaStyle, whiteSpace: "normal", overflow: "visible", textOverflow: "clip" }}>
                      {isTaskChain ? "Issuer checklist · manual confirmation" : "Issuer match · eligible rewards only"}
                    </div>
                    <div style={{ ...rewardsCompactActionClusterStyle, flexWrap: "wrap" }}>
                      {status !== "received" && status !== "cancelled" ? (
                        <>
                          <button type="button" onClick={() => openEdit(incentive, definition)} style={rewardsCompactInlineActionStyle(T.text.secondary)}>
                            Edit
                          </button>
                          {isTaskChain && timeline && !timeline.enrolledAt ? (
                            <button
                              type="button"
                              onClick={() => openTaskCompletion(incentive, definition, timeline.enrollmentTaskId)}
                              style={rewardsCompactInlineActionStyle(T.status.purple)}
                            >
                              Mark auto-pay enrolled
                            </button>
                          ) : null}
                          {isTaskChain && holdTaskId && canConfirmHold ? (
                            <button
                              type="button"
                              onClick={() => openTaskCompletion(incentive, definition, holdTaskId)}
                              style={rewardsCompactInlineActionStyle(T.status.purple)}
                            >
                              Confirm 90 days
                            </button>
                          ) : null}
                          {!isTaskChain || timeline?.holdConfirmedAt ? (
                            <button type="button" onClick={() => openConfirmation(incentive, definition)} style={rewardsCompactInlineActionStyle(T.status.green)}>
                              Confirm posted
                            </button>
                          ) : null}
                          <button type="button" onClick={() => void cancelTracking(incentive)} style={rewardsCompactInlineActionStyle(T.status.red)}>
                            Cancel
                          </button>
                        </>
                      ) : null}
                      <button type="button" onClick={() => void archiveTracking(incentive)} style={rewardsCompactInlineActionStyle(T.text.dim)}>
                        Archive
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}
      </div>

      {editor ? (
        <CardIncentiveEditorSheet
          editor={editor}
          form={form}
          editorTimeline={editorTimeline}
          setForm={setForm}
          closeEditor={closeEditor}
          confirmPosting={confirmPosting}
          completeTask={completeTask}
          saveTracking={saveTracking}
        />
      ) : null}
    </section>
  );
}
