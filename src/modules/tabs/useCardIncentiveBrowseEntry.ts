import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";

import type { Card as PortfolioCard } from "../../types/index.js";
import {
  type TrackedCardIncentive,
} from "../cardIncentives.js";
import { haptic } from "../haptics.js";
import { getBrowseablePublicCardIncentivesForCards } from "../publicCardIncentiveCatalog.js";
import type { RewardsEntryRequest } from "./RewardsActionPanel.js";
import {
  EMPTY_FORM,
  type CardIncentiveForm,
  type EditorState,
} from "./cardIncentivesPanelModel.js";

interface CardIncentiveBrowseStateOptions {
  activeCreditCards: PortfolioCard[];
  tracked: TrackedCardIncentive[];
  setEditor: Dispatch<SetStateAction<EditorState | null>>;
  setForm: Dispatch<SetStateAction<CardIncentiveForm>>;
}

export function useCardIncentiveBrowseState({
  activeCreditCards,
  tracked,
  setEditor,
  setForm,
}: CardIncentiveBrowseStateOptions) {
  const [showBrowse, setShowBrowse] = useState(false);
  const [selectedBrowseCardId, setSelectedBrowseCardId] = useState("all");

  const browseCards = useMemo(() => {
    if (selectedBrowseCardId === "all") return activeCreditCards;
    const selected = activeCreditCards.find(
      (card) => String(card.id) === selectedBrowseCardId
    );
    return selected ? [selected] : activeCreditCards;
  }, [activeCreditCards, selectedBrowseCardId]);

  const matchedDefinitions = useMemo(
    () => getBrowseablePublicCardIncentivesForCards(browseCards),
    [browseCards]
  );
  const trackedKeys = useMemo(
    () =>
      new Set(
        tracked
          .filter((incentive) => !incentive.archivedAt)
          .map((incentive) => `${incentive.definitionId}:${incentive.cardId}`)
      ),
    [tracked]
  );
  const browseable = useMemo(
    () =>
      matchedDefinitions.filter(
        (definition) =>
          !trackedKeys.has(`${definition.id}:${definition.matchedCardId}`)
      ),
    [matchedDefinitions, trackedKeys]
  );

  useEffect(() => {
    if (selectedBrowseCardId === "all") return;
    if (
      !activeCreditCards.some(
        (card) => String(card.id) === selectedBrowseCardId
      )
    ) {
      setSelectedBrowseCardId("all");
    }
  }, [activeCreditCards, selectedBrowseCardId]);

  const openTrack = (
    definition: ReturnType<
      typeof getBrowseablePublicCardIncentivesForCards
    >[number]
  ) => {
    setShowBrowse(false);
    const card = activeCreditCards.find(
      (candidate) =>
        String(candidate.id) === String(definition.matchedCardId || "")
    );
    const ownedSince =
      card?.ownedSince && !card.ownedSinceEstimated
        ? String(card.ownedSince).slice(0, 10)
        : "";
    setForm({
      ...EMPTY_FORM,
      accountOpenedAt: ownedSince,
    });
    setEditor({ mode: "track", definition });
  };

  return {
    showBrowse,
    setShowBrowse,
    selectedBrowseCardId,
    setSelectedBrowseCardId,
    browseable,
    openTrack,
  };
}

interface CardIncentiveEntryRequestOptions {
  entryRequest: RewardsEntryRequest | null;
  setShowBrowse: Dispatch<SetStateAction<boolean>>;
  closeCatalogEditor: () => void;
  closeManualEditor: () => void;
}

export function useCardIncentiveEntryRequest({
  entryRequest,
  setShowBrowse,
  closeCatalogEditor,
  closeManualEditor,
}: CardIncentiveEntryRequestOptions) {
  const consumedEntryRequestId = useRef(0);

  useEffect(() => {
    if (
      !entryRequest ||
      entryRequest.id === consumedEntryRequestId.current
    ) {
      return;
    }
    consumedEntryRequestId.current = entryRequest.id;
    if (entryRequest.target !== "incentive") {
      setShowBrowse(false);
      closeCatalogEditor();
      closeManualEditor();
      return;
    }
    closeCatalogEditor();
    closeManualEditor();
    setShowBrowse(true);
    haptic.selection();
  }, [closeManualEditor, entryRequest]);
}
