import { useEffect, useMemo, useState } from "react";

import {
  estimateEarningsMatchFromCatalogMath,
} from "../cardIncentiveEarningsMatch.js";
import {
  cancelCardIncentiveReminders,
  scheduleCardIncentiveReminders,
} from "../cardIncentiveNotifications.js";
import {
  buildTaskChainReminderSchedule,
  getTaskChainStatus,
} from "../cardIncentiveTaskChain.js";
import {
  CARD_INCENTIVES_UPDATED_EVENT,
  archiveCardIncentive,
  loadCardIncentives,
  normalizeCardIncentives,
  upsertCardIncentive,
  type TrackedCardIncentive,
} from "../cardIncentives.js";
import { haptic } from "../haptics.js";
import { shouldShowGating } from "../subscription.js";
import { useToast } from "../Toast.js";
import type { RewardsEntryRequest } from "./RewardsActionPanel.js";
import type { TransactionRecord } from "./transactionFeed/types.js";
import CardIncentivesPanelView from "./CardIncentivesPanelView.js";
import {
  useCardIncentiveBrowseState,
  useCardIncentiveEntryRequest,
} from "./useCardIncentiveBrowseEntry.js";
import useManualCardIncentiveEditor from "./useManualCardIncentiveEditor.js";
import { useRewardsSectionDisclosure } from "./RewardsSectionDisclosure.js";
import {
  EMPTY_FORM,
  taskChainTimeline,
  todayKey,
  type BrowseableIncentive,
  type CardIncentivesPanelProps,
  type EditorState,
} from "./cardIncentivesPanelModel.js";

type CardIncentivesPanelComponentProps = CardIncentivesPanelProps & {
  entryRequest?: RewardsEntryRequest | null;
  proEnabled?: boolean;
  onUpgrade?: () => void;
};

export default function CardIncentivesPanel({
  activeCreditCards,
  transactions,
  customValuations,
  activeOffers = [],
  demoIncentives = null,
  entryRequest = null,
  proEnabled = false,
  onUpgrade,
}: CardIncentivesPanelComponentProps) {
  const toast = useToast();
  const { expanded: sectionExpanded, setExpanded: setSectionExpanded, toggleExpanded: toggleSectionExpanded } = useRewardsSectionDisclosure("card-incentives");
  const [tracked, setTracked] = useState<TrackedCardIncentive[]>([]);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const {
    showBrowse, setShowBrowse, selectedBrowseCardId,
    setSelectedBrowseCardId, browseable, openTrack,
  } = useCardIncentiveBrowseState({ activeCreditCards, tracked, setEditor, setForm });

  useEffect(() => {
    if (demoIncentives) {
      setTracked(normalizeCardIncentives(demoIncentives));
      return undefined;
    }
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
  }, [demoIncentives, toast]);

  useEffect(() => {
    if (demoIncentives || typeof window === "undefined") return undefined;
    const refresh = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      setTracked(normalizeCardIncentives(detail));
    };
    window.addEventListener(CARD_INCENTIVES_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(CARD_INCENTIVES_UPDATED_EVENT, refresh);
  }, [demoIncentives]);

  const visibleTracked = useMemo(
    () => tracked.filter((incentive) =>
      !incentive.archivedAt &&
      incentive.status !== "received" &&
      incentive.status !== "missed" &&
      incentive.status !== "cancelled"
    ),
    [tracked]
  );
  const closeEditor = () => {
    setEditor(null);
    setForm(EMPTY_FORM);
  };

  const {
    manualEditor,
    manualForm,
    setManualForm,
    closeManualEditor,
    openManualAdd,
    openManualEdit,
    openManualConfirmation,
    saveManual,
    confirmManualPosting,
  } = useManualCardIncentiveEditor({
    activeCreditCards,
    setTracked,
    setSectionExpanded,
    setShowBrowse,
    closeCatalogEditor: closeEditor,
    toast,
  });

  const backToBrowse = () => {
    closeEditor();
    closeManualEditor();
    setShowBrowse(true);
    haptic.selection();
  };

  useCardIncentiveEntryRequest({
    entryRequest,
    setShowBrowse,
    closeCatalogEditor: closeEditor,
    closeManualEditor,
  });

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

  const hasSectionContent = visibleTracked.length > 0;
  const visibleSectionExpanded = sectionExpanded && hasSectionContent;

  const editorTimeline =
    editor?.definition.kind === "task_chain" && form.accountOpenedAt
      ? taskChainTimeline(editor.definition, {
          accountOpenedAt: form.accountOpenedAt,
          ...(editor.incentive?.taskProgress ? { taskProgress: editor.incentive.taskProgress } : {}),
        })
      : null;

  return (
    <CardIncentivesPanelView
      activeCreditCards={activeCreditCards}
      transactions={transactions}
      customValuations={customValuations}
      activeOffers={activeOffers}
      sectionExpanded={visibleSectionExpanded}
      sectionDisabled={!hasSectionContent}
      showBrowse={showBrowse}
      browseAllowed={!shouldShowGating() || proEnabled || Boolean(demoIncentives)}
      {...(onUpgrade ? { onUpgrade } : {})}
      onCloseBrowse={() => setShowBrowse(false)}
      {...(entryRequest?.target === "incentive" && entryRequest.onBack ? { onBackToChooser: entryRequest.onBack } : {})}
      onBackToBrowse={backToBrowse}
      onAddManually={() => {
        setShowBrowse(false);
        openManualAdd();
      }}
      selectedBrowseCardId={selectedBrowseCardId}
      onBrowseCardChange={setSelectedBrowseCardId}
      browseable={browseable}
      visibleTracked={visibleTracked}
      editor={editor}
      form={form}
      manualEditor={manualEditor}
      manualForm={manualForm}
      editorTimeline={editorTimeline}
      setForm={setForm}
      setManualForm={setManualForm}
      onToggleSection={() => {
        toggleSectionExpanded();
        haptic.selection();
      }}
      openTrack={openTrack}
      openEdit={openEdit}
      openManualEdit={openManualEdit}
      openConfirmation={openConfirmation}
      openManualConfirmation={openManualConfirmation}
      openTaskCompletion={openTaskCompletion}
      cancelTracking={cancelTracking}
      archiveTracking={archiveTracking}
      closeEditor={closeEditor}
      closeManualEditor={closeManualEditor}
      confirmPosting={confirmPosting}
      confirmManualPosting={confirmManualPosting}
      completeTask={completeTask}
      saveTracking={saveTracking}
      saveManual={saveManual}
    />
  );
}
