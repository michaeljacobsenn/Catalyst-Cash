import { useEffect, useMemo, useState } from "react";

import type { Card as PortfolioCard, CustomValuations } from "../../types/index.js";
import {
  CARD_INCENTIVE_ESTIMATE_LABEL,
  estimateEarningsMatchFromCatalogMath,
} from "../cardIncentiveEarningsMatch.js";
import {
  archiveCardIncentive,
  getEffectiveCardIncentiveStatus,
  loadCardIncentives,
  upsertCardIncentive,
  type TrackedCardIncentive,
} from "../cardIncentives.js";
import { T } from "../constants.js";
import DatePickerField from "../DatePickerField.js";
import { haptic } from "../haptics.js";
import { Gift, Plus } from "../icons";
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

interface CardIncentivesPanelProps {
  activeCreditCards: PortfolioCard[];
  transactions: unknown[];
  customValuations?: CustomValuations | undefined;
  activeOffers?: RewardOffer[];
}

type BrowseableIncentive = ReturnType<typeof getBrowseablePublicCardIncentivesForCards>[number];
type EditorMode = "track" | "edit" | "confirm";

interface EditorState {
  mode: EditorMode;
  definition: BrowseableIncentive;
  incentive?: TrackedCardIncentive;
}

const EMPTY_FORM = {
  accountOpenedAt: "",
  matchEndsAt: "",
  eligibilityConfirmed: false,
  postedAmount: "",
  postedAt: "",
};

function money(value: number) {
  return (Number(value) || 0).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
  });
}

function todayKey() {
  return new Date().toISOString().slice(0, 10);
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

  const saveTracking = async () => {
    if (!editor || editor.mode === "confirm") return;
    if (!form.accountOpenedAt || !form.matchEndsAt) {
      haptic.warning();
      toast.warning("Enter the account-open date and the exact issuer match-end date.");
      return;
    }
    if (form.matchEndsAt < form.accountOpenedAt) {
      haptic.warning();
      toast.warning("The match-end date must be on or after the account-open date.");
      return;
    }
    if (!form.eligibilityConfirmed) {
      haptic.warning();
      toast.warning("Confirm this account received the new-cardmember match offer.");
      return;
    }

    const now = new Date().toISOString();
    const cardId = String(editor.definition.matchedCardId || editor.incentive?.cardId || "");
    const card = activeCreditCards.find((candidate) => String(candidate.id) === cardId);
    if (!card) {
      toast.warning("That card is no longer in your vault.");
      return;
    }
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
    const next: TrackedCardIncentive = {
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

    const saved = await upsertCardIncentive(next);
    setTracked(saved);
    closeEditor();
    setShowBrowse(false);
    haptic.success();
    toast.success(editor.mode === "edit" ? "Incentive updated" : "Incentive tracking started");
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
    haptic.warning();
  };

  const archiveTracking = async (incentive: TrackedCardIncentive) => {
    const saved = await archiveCardIncentive(incentive.id);
    setTracked(saved);
    haptic.success();
    toast.success("Incentive archived");
  };

  if (matchedDefinitions.length === 0 && visibleTracked.length === 0) return null;

  return (
    <section
      data-rewards-panel-card="card-incentives"
      style={{
        marginTop: 12,
        padding: 14,
        borderRadius: 18,
        border: `1px solid ${T.border.subtle}`,
        background: T.bg.card,
        display: "grid",
        gap: 12,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 7, color: T.text.primary, fontWeight: 950 }}>
            <Gift size={16} /> Card incentives
          </div>
          <div style={{ marginTop: 3, color: T.text.secondary, fontSize: 11, lineHeight: 1.35 }}>
            Track issuer programs that need deadlines, tasks, or a confirmed payout.
          </div>
        </div>
        {browseable.length > 0 ? (
          <button
            type="button"
            onClick={() => setShowBrowse((value) => !value)}
            aria-expanded={showBrowse}
            style={smallButtonStyle(T.accent.primary)}
          >
            <Plus size={12} /> {showBrowse ? "Close" : "Add"}
          </button>
        ) : null}
      </div>

      {showBrowse ? (
        <div data-card-incentive-browse style={{ display: "grid", gap: 8 }}>
          {browseable.map((definition) => (
            <div key={`${definition.id}:${definition.matchedCardId}`} style={rowStyle}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 900, color: T.text.primary }}>
                  {definition.title}
                </div>
                <div style={{ fontSize: 11, color: T.text.secondary, marginTop: 2 }}>
                  {definition.matchedCardName || definition.cardName} · verified {definition.verifiedAt}
                </div>
              </div>
              <button
                type="button"
                onClick={() => openTrack(definition)}
                aria-label={`Track ${definition.title} for ${definition.matchedCardName || definition.cardName}`}
                style={smallButtonStyle(T.status.purple)}
              >
                Track
              </button>
            </div>
          ))}
        </div>
      ) : null}

      {visibleTracked.length > 0 ? (
        <div data-card-incentive-list style={{ display: "grid", gap: 8 }}>
          {visibleTracked.map((incentive) => {
            const definition = definitionForTracked(incentive, activeCreditCards);
            if (!definition) return null;
            const reward = definition.reward as { rate?: number; capAmount?: number | null };
            const estimate =
              incentive.accountOpenedAt && incentive.matchEndsAt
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
            const status = getEffectiveCardIncentiveStatus(incentive) || incentive.status;
            const received = status === "received" && incentive.confirmedPayout;
            return (
              <div key={incentive.id} data-card-incentive-row={status} style={rowStyle}>
                <div style={{ minWidth: 0, display: "grid", gap: 3 }}>
                  <div style={{ fontSize: 13, fontWeight: 950, color: T.text.primary }}>
                    {definition.title}
                  </div>
                  <div style={{ fontSize: 11, color: T.text.secondary }}>
                    {incentive.cardName} · match ends {incentive.matchEndsAt || "not set"}
                  </div>
                  <div style={{ fontSize: 11, fontWeight: 850, color: received ? T.status.green : T.status.purple }}>
                    {received
                      ? `${money(incentive.confirmedPayout?.valueUsd || 0)} received · user confirmed`
                      : `${CARD_INCENTIVE_ESTIMATE_LABEL}: ${money(estimate?.estimatedMatchValueUsd || 0)}`}
                  </div>
                  {!received ? (
                    <div style={{ fontSize: 10, color: T.text.dim }}>
                      Based on {money(estimate?.eligibleRewardValueUsd || 0)} of eligible post-cap rewards. Not included in realized Value Proof.
                    </div>
                  ) : null}
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
                  {status !== "received" && status !== "cancelled" ? (
                    <>
                      <button type="button" onClick={() => openEdit(incentive, definition)} style={smallButtonStyle(T.text.secondary)}>
                        Edit
                      </button>
                      <button type="button" onClick={() => openConfirmation(incentive, definition)} style={smallButtonStyle(T.status.green)}>
                        Confirm posted
                      </button>
                      <button type="button" onClick={() => void cancelTracking(incentive)} style={smallButtonStyle(T.status.red)}>
                        Cancel
                      </button>
                    </>
                  ) : null}
                  <button type="button" onClick={() => void archiveTracking(incentive)} style={smallButtonStyle(T.text.dim)}>
                    Archive
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div style={{ color: T.text.dim, fontSize: 11 }}>
          No incentive programs are being tracked yet.
        </div>
      )}

      {editor ? (
        <RewardsEntrySheet
          open
          onClose={closeEditor}
          eyebrow="Card incentive"
          title={
            editor.mode === "confirm"
              ? "Confirm issuer posting"
              : editor.mode === "edit"
                ? "Edit incentive tracker"
                : "Track card incentive"
          }
          description={
            editor.mode === "confirm"
              ? "Realized value is recorded only from the amount you confirm in the issuer account."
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
          ) : (
            <>
              <ManualEntrySection
                label="Eligibility and deadline"
                description="Discover sets the exact account-specific match end. Do not infer it from the calendar alone."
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
                  <ManualField label="Issuer match ends" hint="Required">
                    <DatePickerField
                      value={form.matchEndsAt}
                      onChange={(matchEndsAt) => setForm((value) => ({ ...value, matchEndsAt }))}
                      ariaLabel="Issuer match end date"
                      title="Select issuer match end date"
                      style={manualEntryInputStyle}
                    />
                  </ManualField>
                </ManualFieldGrid>
              </ManualEntrySection>
              <label style={{ display: "flex", alignItems: "flex-start", gap: 9, color: T.text.secondary, fontSize: 11, lineHeight: 1.4 }}>
                <input
                  type="checkbox"
                  checked={form.eligibilityConfirmed}
                  onChange={(event) => setForm((value) => ({ ...value, eligibilityConfirmed: event.target.checked }))}
                  aria-label="Confirm new cardmember incentive eligibility"
                  style={{ marginTop: 2 }}
                />
                I confirmed this account received the issuer’s new-cardmember match offer.
              </label>
              <div style={{ fontSize: 10.5, color: T.text.dim, lineHeight: 1.4 }}>
                Source: <a href={editor.definition.source} target="_blank" rel="noreferrer" style={{ color: T.accent.primary }}>issuer terms</a>. {editor.definition.notes}
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "90px minmax(0, 1fr)", gap: 8 }}>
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

function smallButtonStyle(color: string) {
  return {
    minHeight: 30,
    padding: "0 10px",
    borderRadius: 10,
    border: `1px solid ${color}38`,
    background: `${color}0d`,
    color,
    fontSize: 10.5,
    fontWeight: 900,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    cursor: "pointer",
    whiteSpace: "nowrap",
  } as const;
}

const rowStyle = {
  padding: 11,
  borderRadius: 14,
  border: `1px solid ${T.border.subtle}`,
  background: T.bg.surface,
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) auto",
  alignItems: "center",
  gap: 10,
} as const;
