import { useState, type Dispatch, type SetStateAction } from "react";

import type { Card as PortfolioCard } from "../../types/index.js";
import {
  upsertCardIncentive,
  type TrackedCardIncentive,
} from "../cardIncentives.js";
import { haptic } from "../haptics.js";
import {
  EMPTY_MANUAL_FORM,
  type ManualCardIncentiveForm,
  type ManualEditorState,
} from "./cardIncentivesPanelModel.js";

interface ToastApi {
  info: (message: string) => void;
  success: (message: string) => void;
  warning: (message: string) => void;
}

interface UseManualCardIncentiveEditorOptions {
  activeCreditCards: PortfolioCard[];
  setTracked: Dispatch<SetStateAction<TrackedCardIncentive[]>>;
  setSectionExpanded: (expanded: boolean) => void;
  setShowBrowse: Dispatch<SetStateAction<boolean>>;
  closeCatalogEditor: () => void;
  toast: ToastApi;
}

export default function useManualCardIncentiveEditor({
  activeCreditCards,
  setTracked,
  setSectionExpanded,
  setShowBrowse,
  closeCatalogEditor,
  toast,
}: UseManualCardIncentiveEditorOptions) {
  const [manualEditor, setManualEditor] = useState<ManualEditorState | null>(null);
  const [manualForm, setManualForm] =
    useState<ManualCardIncentiveForm>(EMPTY_MANUAL_FORM);

  const closeManualEditor = () => {
    setManualEditor(null);
    setManualForm(EMPTY_MANUAL_FORM);
  };

  const openManualAdd = () => {
    setSectionExpanded(true);
    if (activeCreditCards.length === 0) {
      haptic.selection();
      toast.info("Add a card to your Vault before adding an incentive.");
      return;
    }
    setShowBrowse(false);
    closeCatalogEditor();
    setManualForm({
      ...EMPTY_MANUAL_FORM,
      cardId:
        activeCreditCards.length === 1
          ? String(activeCreditCards[0]?.id || "")
          : "",
    });
    setManualEditor({ mode: "add" });
    haptic.selection();
  };

  const openManualEdit = (incentive: TrackedCardIncentive) => {
    setManualForm({
      ...EMPTY_MANUAL_FORM,
      cardId: incentive.cardId,
      title: incentive.title || "",
      manualType: incentive.manualType || "other",
      estimatedValue: incentive.projection
        ? String(incentive.projection.estimatedValueUsd)
        : "",
      startsAt: incentive.accountOpenedAt || "",
      deadlineAt: incentive.matchEndsAt || "",
      notes: incentive.notes || "",
      eligibilityConfirmed: Boolean(incentive.eligibilityConfirmedAt),
    });
    setManualEditor({ mode: "edit", incentive });
  };

  const openManualConfirmation = (incentive: TrackedCardIncentive) => {
    setManualForm({
      ...EMPTY_MANUAL_FORM,
      cardId: incentive.cardId,
      title: incentive.title || "",
      manualType: incentive.manualType || "other",
      postedAmount: incentive.confirmedPayout
        ? String(incentive.confirmedPayout.valueUsd)
        : "",
      postedAt: incentive.confirmedPayout?.postedAt || "",
    });
    setManualEditor({ mode: "confirm", incentive });
  };

  const saveManual = async () => {
    if (!manualEditor || manualEditor.mode === "confirm") return;
    const title = manualForm.title.trim();
    const card = activeCreditCards.find(
      (candidate) => String(candidate.id) === manualForm.cardId
    );
    if (!card || !title) {
      haptic.warning();
      toast.warning("Choose a card and enter the issuer program name.");
      return;
    }
    const estimatedValue = Number(manualForm.estimatedValue);
    if (
      manualForm.estimatedValue.trim() &&
      (!(estimatedValue > 0) || estimatedValue > 1_000_000)
    ) {
      haptic.warning();
      toast.warning("Enter a valid estimated value or leave it blank.");
      return;
    }
    if (
      manualForm.startsAt &&
      manualForm.deadlineAt &&
      manualForm.deadlineAt < manualForm.startsAt
    ) {
      haptic.warning();
      toast.warning("The deadline must be on or after the start date.");
      return;
    }
    if (!manualForm.eligibilityConfirmed) {
      haptic.warning();
      toast.warning("Confirm the card eligibility and issuer details.");
      return;
    }

    const now = new Date().toISOString();
    const cardId = String(card.id);
    const manualId =
      manualEditor.incentive?.id ||
      `incentive:manual:${cardId}:${Date.now()}`;
    const next: TrackedCardIncentive = {
      id: manualId,
      definitionId: manualEditor.incentive?.definitionId || manualId,
      kind: "manual",
      cardId,
      cardName: card.nickname || card.name,
      issuer: card.issuer || card.institution || card.name,
      title,
      manualType: manualForm.manualType,
      status: manualEditor.incentive?.status || "tracking",
      createdAt: manualEditor.incentive?.createdAt || now,
      updatedAt: now,
      eligibilityConfirmedAt:
        manualEditor.incentive?.eligibilityConfirmedAt || now,
      ...(manualForm.startsAt ? { accountOpenedAt: manualForm.startsAt } : {}),
      ...(manualForm.deadlineAt ? { matchEndsAt: manualForm.deadlineAt } : {}),
      ...(manualForm.notes.trim() ? { notes: manualForm.notes.trim() } : {}),
      ...(estimatedValue > 0
        ? {
            projection: {
              estimatedValueUsd: estimatedValue,
              calculatedAt: now,
              label: "estimate" as const,
            },
          }
        : {}),
      ...(manualEditor.incentive?.confirmedPayout
        ? { confirmedPayout: manualEditor.incentive.confirmedPayout }
        : {}),
    };

    const saved = await upsertCardIncentive(next);
    setTracked(saved);
    closeManualEditor();
    haptic.success();
    toast.success(
      manualEditor.mode === "edit"
        ? "Manual incentive updated"
        : "Manual incentive added"
    );
  };

  const confirmManualPosting = async () => {
    if (!manualEditor?.incentive || manualEditor.mode !== "confirm") return;
    const valueUsd = Number(manualForm.postedAmount);
    if (!(valueUsd > 0) || !manualForm.postedAt) {
      haptic.warning();
      toast.warning("Enter the amount and date shown in the issuer account.");
      return;
    }
    const now = new Date().toISOString();
    const saved = await upsertCardIncentive({
      ...manualEditor.incentive,
      status: "received",
      updatedAt: now,
      confirmedPayout: {
        valueUsd,
        postedAt: manualForm.postedAt,
        confirmedAt: now,
        confirmationSource: "user",
      },
    });
    setTracked(saved);
    closeManualEditor();
    haptic.success();
    toast.success("Posted incentive confirmed");
  };

  return {
    manualEditor,
    manualForm,
    setManualForm,
    closeManualEditor,
    openManualAdd,
    openManualEdit,
    openManualConfirmation,
    saveManual,
    confirmManualPosting,
  };
}
