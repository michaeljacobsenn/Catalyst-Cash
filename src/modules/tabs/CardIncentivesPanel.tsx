import { useEffect, useMemo, useState } from "react";

import type { Card as PortfolioCard, CustomValuations } from "../../types/index.js";
import {
  CARD_INCENTIVE_ESTIMATE_LABEL,
  estimateEarningsMatchFromCatalogMath,
} from "../cardIncentiveEarningsMatch.js";
import {
  cancelCardIncentiveReminders,
  scheduleCardIncentiveReminders,
} from "../cardIncentiveNotifications.js";
import {
  buildTaskChainReminderSchedule,
  deriveTaskChainTimeline,
  getTaskChainStatus,
  type TaskChainQualification,
} from "../cardIncentiveTaskChain.js";
import {
  archiveCardIncentive,
  getEffectiveCardIncentiveStatus,
  loadCardIncentives,
  upsertCardIncentive,
  type TrackedCardIncentive,
} from "../cardIncentives.js";
import BrandMark from "../components/BrandMark.js";
import { T } from "../constants.js";
import { localIsoDate } from "../dateHelpers.js";
import DatePickerField from "../DatePickerField.js";
import { haptic } from "../haptics.js";
import { ChevronUp, Gift, Plus } from "../icons";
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
import {
  getActivePublicCardIncentives,
  getBrowseablePublicCardIncentivesForCards,
} from "../publicCardIncentiveCatalog.js";
import type { RewardOffer } from "../rewardOffers.js";
import { useToast } from "../Toast.js";
import type { TransactionRecord } from "./transactionFeed/types.js";
import RewardsEntrySheet from "./RewardsEntrySheet.js";
import { RewardsSectionDisclosureToggle, useRewardsSectionDisclosure } from "./RewardsSectionDisclosure.js";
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

interface CardIncentivesPanelProps {
  activeCreditCards: PortfolioCard[];
  transactions: unknown[];
  customValuations?: CustomValuations | undefined;
  activeOffers?: RewardOffer[];
}

type BrowseableIncentive = ReturnType<typeof getBrowseablePublicCardIncentivesForCards>[number];
type EditorMode = "track" | "edit" | "confirm" | "complete_task";

interface EditorState {
  mode: EditorMode;
  definition: BrowseableIncentive;
  incentive?: TrackedCardIncentive;
  taskId?: string;
}

const EMPTY_FORM = {
  accountOpenedAt: "",
  matchEndsAt: "",
  eligibilityConfirmed: false,
  postedAmount: "",
  postedAt: "",
  taskCompletedAt: "",
};

function money(value: number) {
  return (Number(value) || 0).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
  });
}

function todayKey() {
  return localIsoDate();
}

function taskChainTimeline(
  definition: BrowseableIncentive,
  incentive: Pick<TrackedCardIncentive, "accountOpenedAt" | "taskProgress">
) {
  if (definition.kind !== "task_chain" || !incentive.accountOpenedAt) return null;
  return deriveTaskChainTimeline({
    accountOpenedAt: incentive.accountOpenedAt,
    qualification: definition.qualification as TaskChainQualification,
    taskProgress: incentive.taskProgress || [],
  });
}

function dateLabel(value: string | null | undefined) {
  if (!value) return "not set";
  return new Date(`${value}T12:00:00`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function definitionForTracked(incentive: TrackedCardIncentive, cards: PortfolioCard[]) {
  const active = getActivePublicCardIncentives().find(
    (definition) => definition.id === incentive.definitionId
  );
  if (!active) return null;
  const card = cards.find((candidate) => String(candidate.id) === incentive.cardId);
  if (!card) return null;
  return {
    ...active,
    matchedCardId: incentive.cardId,
    matchedCardName: card.nickname || card.name,
    matchedCardCount: 1,
  } as BrowseableIncentive;
}

export default function CardIncentivesPanel({
  activeCreditCards,
  transactions,
  customValuations,
  activeOffers = [],
}: CardIncentivesPanelProps) {
  const toast = useToast();
  const { expanded: sectionExpanded, setExpanded: setSectionExpanded, toggleExpanded: toggleSectionExpanded } = useRewardsSectionDisclosure("card-incentives");
  const [tracked, setTracked] = useState<TrackedCardIncentive[]>([]);
  const [showBrowse, setShowBrowse] = useState(false);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);

  useEffect(() => {
    let mounted = true;
    void loadCardIncentives()
      .then((next) => {
        if (mounted) setTracked(next);
      })
      .catch(() => {
        if (mounted) toast.warning("Card incentive progress could not be loaded.");
      });
    return () => {
      mounted = false;
    };
  }, [toast]);

  const matchedDefinitions = useMemo(
    () => getBrowseablePublicCardIncentivesForCards(activeCreditCards),
    [activeCreditCards]
  );
  const visibleTracked = useMemo(
    () => tracked.filter((incentive) => !incentive.archivedAt),
    [tracked]
  );
  const trackedKeys = useMemo(
    () => new Set(visibleTracked.map((incentive) => `${incentive.definitionId}:${incentive.cardId}`)),
    [visibleTracked]
  );
  const browseable = useMemo(
    () => matchedDefinitions.filter(
      (definition) => !trackedKeys.has(`${definition.id}:${definition.matchedCardId}`)
    ),
    [matchedDefinitions, trackedKeys]
  );

  const closeEditor = () => {
    setEditor(null);
    setForm(EMPTY_FORM);
  };

  const openTrack = (definition: BrowseableIncentive) => {
    const card = activeCreditCards.find(
      (candidate) => String(candidate.id) === String(definition.matchedCardId || "")
    );
    const ownedSince =
      card?.ownedSince && !card.ownedSinceEstimated ? String(card.ownedSince).slice(0, 10) : "";
    setForm({
      ...EMPTY_FORM,
      accountOpenedAt: ownedSince,
    });
    setEditor({ mode: "track", definition });
  };

  const openEdit = (
    incentive: TrackedCardIncentive,
    definition: BrowseableIncentive
  ) => {
    setForm({
      ...EMPTY_FORM,
      accountOpenedAt: incentive.accountOpenedAt || "",
      matchEndsAt: incentive.matchEndsAt || "",
      eligibilityConfirmed: Boolean(incentive.eligibilityConfirmedAt),
    });
    setEditor({ mode: "edit", definition, incentive });
  };

  const syncTaskReminders = async (
    definition: BrowseableIncentive,
    incentive: TrackedCardIncentive
  ) => {
    const timeline = taskChainTimeline(definition, incentive);
    if (!timeline) return;
    await scheduleCardIncentiveReminders({
      incentiveId: incentive.id,
      reminders: buildTaskChainReminderSchedule({ timeline }),
    });
  };

  const openConfirmation = (
    incentive: TrackedCardIncentive,
    definition: BrowseableIncentive
  ) => {
    setForm({
      ...EMPTY_FORM,
      accountOpenedAt: incentive.accountOpenedAt || "",
      matchEndsAt: incentive.matchEndsAt || "",
      eligibilityConfirmed: Boolean(incentive.eligibilityConfirmedAt),
      postedAmount: incentive.confirmedPayout
        ? String(incentive.confirmedPayout.valueUsd)
        : "",
      postedAt: incentive.confirmedPayout?.postedAt || "",
    });
    setEditor({ mode: "confirm", definition, incentive });
  };

  const openTaskCompletion = (
    incentive: TrackedCardIncentive,
    definition: BrowseableIncentive,
    taskId: string
  ) => {
    const completedAt = incentive.taskProgress?.find((task) => task.taskId === taskId)?.completedAt;
    setForm({
      ...EMPTY_FORM,
      accountOpenedAt: incentive.accountOpenedAt || "",
      taskCompletedAt: completedAt || todayKey(),
    });
    setEditor({ mode: "complete_task", definition, incentive, taskId });
  };

  const saveTracking = async () => {
    if (!editor || editor.mode === "confirm" || editor.mode === "complete_task") return;
    const isTaskChain = editor.definition.kind === "task_chain";
    if (!form.accountOpenedAt || (!isTaskChain && !form.matchEndsAt)) {
      haptic.warning();
      toast.warning(
        isTaskChain
          ? "Enter the exact account-open date."
          : "Enter the account-open date and the exact issuer match-end date."
      );
      return;
    }
    if (!isTaskChain && form.matchEndsAt < form.accountOpenedAt) {
      haptic.warning();
      toast.warning("The match-end date must be on or after the account-open date.");
      return;
    }
    if (!form.eligibilityConfirmed) {
      haptic.warning();
      toast.warning("Confirm this account received the issuer incentive.");
      return;
    }

    const now = new Date().toISOString();
    const cardId = String(editor.definition.matchedCardId || editor.incentive?.cardId || "");
    const card = activeCreditCards.find((candidate) => String(candidate.id) === cardId);
    if (!card) {
      toast.warning("That card is no longer in your vault.");
      return;
    }
    let next: TrackedCardIncentive;
    if (isTaskChain) {
      const reward = editor.definition.reward as { amount?: number };
      const taskProgress = editor.incentive?.taskProgress || [];
      const draft: TrackedCardIncentive = {
        id: editor.incentive?.id || `${editor.definition.id}:${cardId}`,
        definitionId: editor.definition.id,
        kind: "task_chain",
        cardId,
        cardName: card.nickname || card.name,
        issuer: editor.definition.issuer,
        status: "action_required",
        createdAt: editor.incentive?.createdAt || now,
        updatedAt: now,
        accountOpenedAt: form.accountOpenedAt,
        eligibilityConfirmedAt: editor.incentive?.eligibilityConfirmedAt || now,
        ...(taskProgress.length > 0 ? { taskProgress } : {}),
        ...(Number(reward.amount) > 0
          ? {
              projection: {
                estimatedValueUsd: Number(reward.amount),
                calculatedAt: now,
                label: "estimate" as const,
              },
            }
          : {}),
        ...(editor.incentive?.confirmedPayout
          ? { confirmedPayout: editor.incentive.confirmedPayout }
          : {}),
      };
      const timeline = taskChainTimeline(editor.definition, draft);
      if (!timeline) {
        toast.warning("The issuer checklist could not be calculated.");
        return;
      }
      if (timeline.enrolledAt && timeline.enrolledAt > timeline.enrollmentDeadlineAt) {
        toast.warning("The auto-pay enrollment date is after the issuer deadline.");
        return;
      }
      next = {
        ...draft,
        status: getTaskChainStatus(timeline, draft.status, todayKey()) as TrackedCardIncentive["status"],
      };
    } else {
      const reward = editor.definition.reward as { rate?: number; capAmount?: number | null };
      const estimate = estimateEarningsMatchFromCatalogMath({
        transactions: transactions as TransactionRecord[],
        cards: activeCreditCards,
        cardId,
        windowStart: form.accountOpenedAt,
        windowEnd: form.matchEndsAt,
        matchRate: reward.rate,
        capAmount: reward.capAmount,
        customValuations,
        activeOffers,
      });
      next = {
        id: editor.incentive?.id || `${editor.definition.id}:${cardId}`,
        definitionId: editor.definition.id,
        kind: "earnings_match",
        cardId,
        cardName: card.nickname || card.name,
        issuer: editor.definition.issuer,
        status: todayKey() > form.matchEndsAt ? "awaiting_post" : "tracking",
        createdAt: editor.incentive?.createdAt || now,
        updatedAt: now,
        accountOpenedAt: form.accountOpenedAt,
        matchEndsAt: form.matchEndsAt,
        eligibilityConfirmedAt: editor.incentive?.eligibilityConfirmedAt || now,
        ...(estimate.estimatedMatchValueUsd > 0
          ? {
              projection: {
                estimatedValueUsd: estimate.estimatedMatchValueUsd,
                calculatedAt: now,
                label: "estimate" as const,
              },
            }
          : {}),
        ...(editor.incentive?.confirmedPayout
          ? { confirmedPayout: editor.incentive.confirmedPayout }
          : {}),
      };
    }

    const saved = await upsertCardIncentive(next);
    setTracked(saved);
    if (isTaskChain) await syncTaskReminders(editor.definition, next);
    closeEditor();
    setShowBrowse(false);
    haptic.success();
    toast.success(editor.mode === "edit" ? "Incentive updated" : "Incentive tracking started");
  };

  const completeTask = async () => {
    if (
      !editor?.incentive ||
      editor.mode !== "complete_task" ||
      !editor.taskId ||
      !form.taskCompletedAt
    ) return;
    if (form.taskCompletedAt > todayKey()) {
      toast.warning("A checklist completion date cannot be in the future.");
      return;
    }
    const timeline = taskChainTimeline(editor.definition, editor.incentive);
    if (!timeline || !editor.incentive.accountOpenedAt) {
      toast.warning("The issuer checklist could not be calculated.");
      return;
    }
    if (form.taskCompletedAt < editor.incentive.accountOpenedAt) {
      toast.warning("The completion date cannot be before the account-open date.");
      return;
    }
    if (
      editor.taskId === timeline.enrollmentTaskId &&
      form.taskCompletedAt > timeline.enrollmentDeadlineAt
    ) {
      toast.warning("Auto-pay must be enrolled by the issuer deadline.");
      return;
    }
    if (
      editor.taskId === timeline.holdTaskId &&
      (!timeline.holdEndsAt || form.taskCompletedAt < timeline.holdEndsAt)
    ) {
      toast.warning("Confirm the 90-day enrollment only after the hold period ends.");
      return;
    }

    const taskProgress = [
      ...(editor.incentive.taskProgress || []).filter((task) => task.taskId !== editor.taskId),
      { taskId: editor.taskId, completedAt: form.taskCompletedAt },
    ];
    const updatedTimeline = taskChainTimeline(editor.definition, {
      accountOpenedAt: editor.incentive.accountOpenedAt,
      taskProgress,
    });
    if (!updatedTimeline) return;
    const now = new Date().toISOString();
    const next: TrackedCardIncentive = {
      ...editor.incentive,
      status: getTaskChainStatus(
        updatedTimeline,
        editor.incentive.status,
        todayKey()
      ) as TrackedCardIncentive["status"],
      updatedAt: now,
      taskProgress,
    };
    const saved = await upsertCardIncentive(next);
    setTracked(saved);
    await syncTaskReminders(editor.definition, next);
    closeEditor();
    haptic.success();
    toast.success(
      editor.taskId === timeline.enrollmentTaskId
        ? "Auto-pay enrollment recorded"
        : "90-day enrollment confirmed"
    );
  };

  const confirmPosting = async () => {
    if (!editor?.incentive || editor.mode !== "confirm") return;
    const valueUsd = Number(form.postedAmount);
    if (!(valueUsd > 0) || !form.postedAt) {
      haptic.warning();
      toast.warning("Enter the amount and date shown in the issuer account.");
      return;
    }
    const now = new Date().toISOString();
    const saved = await upsertCardIncentive({
      ...editor.incentive,
      status: "received",
      updatedAt: now,
      confirmedPayout: {
        valueUsd,
        postedAt: form.postedAt,
        confirmedAt: now,
        confirmationSource: "user",
      },
    });
    setTracked(saved);
    await cancelCardIncentiveReminders(editor.incentive.id);
    closeEditor();
    haptic.success();
    toast.success("Posted incentive confirmed");
  };

  const cancelTracking = async (incentive: TrackedCardIncentive) => {
    if (!window.confirm(`Cancel tracking for ${incentive.cardName}?`)) return;
    const now = new Date().toISOString();
    const saved = await upsertCardIncentive({
      ...incentive,
      status: "cancelled",
      updatedAt: now,
    });
    setTracked(saved);
    await cancelCardIncentiveReminders(incentive.id);
    haptic.warning();
  };

  const archiveTracking = async (incentive: TrackedCardIncentive) => {
    const saved = await archiveCardIncentive(incentive.id);
    setTracked(saved);
    await cancelCardIncentiveReminders(incentive.id);
    haptic.success();
    toast.success("Incentive archived");
  };

  const editorTimeline =
    editor?.definition.kind === "task_chain" && form.accountOpenedAt
      ? taskChainTimeline(editor.definition, {
          accountOpenedAt: form.accountOpenedAt,
          ...(editor.incentive?.taskProgress ? { taskProgress: editor.incentive.taskProgress } : {}),
        })
      : null;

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
            label="Card incentives"
            expanded={sectionExpanded}
            onToggle={() => {
              toggleSectionExpanded();
              haptic.selection();
            }}
          >
            <div style={rewardsSectionTitleClusterStyle}>
              <span style={rewardsSectionIconStyle(T.status.purple)}>
                <Gift size={16} />
              </span>
              <div style={rewardsSectionTitleContentStyle}>
                <div style={rewardsSectionTitleStyle}>Card incentives</div>
                <span style={rewardsSectionStatusPillStyle(T.status.purple)}>
                  {visibleTracked.length} tracked
                </span>
              </div>
            </div>
          </RewardsSectionDisclosureToggle>
          <div style={rewardsSectionActionClusterStyle}>
            <button
              type="button"
              onClick={() => {
                setSectionExpanded(true);
                if (browseable.length === 0) {
                  haptic.selection();
                  toast.info("Add an eligible card to see available issuer incentives.");
                  return;
                }
                setShowBrowse((value) => !value);
                haptic.selection();
              }}
              aria-expanded={showBrowse}
              style={rewardsSectionActionStyle(T.accent.primary)}
            >
              {showBrowse ? <ChevronUp size={12} /> : <Plus size={12} />}
              {showBrowse ? "Close" : "Add"}
            </button>
          </div>
        </div>
        {sectionExpanded && visibleTracked.length === 0 ? (
          <div data-rewards-tracker-body="true" style={{ minWidth: 0, display: "grid", gap: 6 }}>
            <div style={rewardsSectionHelperTextStyle}>
              No incentive programs are being tracked yet. Add a confirmed issuer program to begin.
            </div>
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
                          {isTaskChain && timeline?.holdTaskId && canConfirmHold ? (
                            <button
                              type="button"
                              onClick={() => openTaskCompletion(incentive, definition, timeline.holdTaskId!)}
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
        <RewardsEntrySheet
          open
          onClose={closeEditor}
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
                : "Use the exact dates shown by the issuer. Estimates never count as realized value."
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
                    ? "The enrollment deadline is three calendar months from account opening; the 90-day hold starts on the actual enrollment date."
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
                    Auto-pay enrollment deadline: <strong>{dateLabel(editorTimeline.enrollmentDeadlineAt)}</strong>
                  </div>
                ) : null}
              </ManualEntrySection>
              <label style={{ display: "flex", alignItems: "flex-start", gap: 9, color: T.text.secondary, fontSize: 11, lineHeight: 1.4 }}>
                <input
                  type="checkbox"
                  checked={form.eligibilityConfirmed}
                  onChange={(event) => setForm((value) => ({ ...value, eligibilityConfirmed: event.target.checked }))}
                  aria-label="Confirm new cardmember incentive eligibility"
                  style={{ marginTop: 2, width: 16, height: 16, flex: "0 0 auto" }}
                />
                {editor.definition.kind === "task_chain"
                  ? "I confirmed this account is eligible for the issuer’s automatic-payments statement credit."
                  : "I confirmed this account received the issuer’s new-cardmember match offer."}
              </label>
              <div style={{ fontSize: 10.5, color: T.text.dim, lineHeight: 1.4 }}>
                Source: <a href={editor.definition.source} target="_blank" rel="noreferrer" style={{ color: T.accent.primary }}>issuer terms</a>. {editor.definition.notes}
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
      ) : null}
    </section>
  );
}
