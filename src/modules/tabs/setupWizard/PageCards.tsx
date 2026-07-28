import { Capacitor } from "@capacitor/core";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Card } from "../../../types/index.js";
import { getCardArt } from "../../cardArt/index.js";
import {
  bindCurrentCatalogAnnualFee,
  normalizeCardAnnualFeeProvenance,
} from "../../cardAnnualFeeProvenance.js";
import { getCardProductDisplayName } from "../../cards.js";
import CardArtImage from "../../components/CardArtImage.js";
import { T } from "../../constants.js";
import { CreditCard, Landmark } from "../../icons.js";
import { DEFAULT_CATALOG, getIssuerCards } from "../../issuerCards.js";
import ManualEntryDialog from "../../portfolio/ManualEntryDialog.js";
import { withManualCardBalanceEvidence } from "../../manualCardBalanceEvidence.js";
import {
  ManagedValueNotice,
  ManualAffixField,
  ManualField,
  ManualFieldGrid,
  manualEntryMonoInputStyle,
  manualEntryPrimaryActionStyle,
  manualEntrySecondaryActionStyle,
} from "../../portfolio/manualEntry.js";
import RewardCardVisual from "../../RewardCardVisual.js";
import {
  currencySymbol,
  NavRow,
  WizardActionContent,
  WizardChoiceTile,
  WizardSection,
  WizSelect,
} from "./primitives.js";

interface PageCardsProps {
  cards: Card[];
  onCardsChange: (cards: Card[]) => void;
  onNext: () => void;
  onBack: () => void;
  onSkip: () => void;
  currencyCode: string;
  /** Runs the shared Plaid link flow and merges linked accounts into wizard state. */
  onPlaidLink?: () => Promise<void>;
  /** Lets the wizard owner detach linked cards and persist removal before closing. */
  onRemoveCard?: (card: Card) => Promise<void> | void;
}

interface CardDetailsDraft {
  balance: string;
  limit: string;
}

interface ParsedOptionalAmount {
  valid: boolean;
  value: number | null;
}

function newCard(issuer: string, name: string, currencyCode: string): Card {
  const id = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `setup-card-${Date.now()}`;
  const baseCard: Card = {
    id,
    institution: issuer || "Other",
    issuer: issuer || "Other",
    name: name || "Credit card",
    balance: null,
    limit: null,
    apr: null,
    minPayment: null,
    annualFee: null,
  };
  const canBindUsdCatalog = String(currencyCode || "").trim().toUpperCase() === "USD";
  return (
    canBindUsdCatalog
      ? bindCurrentCatalogAnnualFee(baseCard)
      : null
  ) || normalizeCardAnnualFeeProvenance(baseCard);
}

function finiteNonnegative(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function parseOptionalAmount(value: string): ParsedOptionalAmount {
  const compact = String(value || "").trim().replace(/\s/g, "");
  if (!compact) return { valid: true, value: null };
  if (!/^[0-9]*[.,]?[0-9]*$/.test(compact) || !/[0-9]/.test(compact)) {
    return { valid: false, value: null };
  }

  const normalized = /^\d{1,3}(,\d{3})+$/.test(compact)
    ? compact.replace(/,/g, "")
    : compact.replace(",", ".");
  const parsed = Number(normalized);
  return Number.isFinite(parsed) && parsed >= 0
    ? { valid: true, value: parsed }
    : { valid: false, value: null };
}

function hasManagedBalance(card: Card): boolean {
  return !card._plaidManualFallback && finiteNonnegative(card._plaidBalance) !== null;
}

function hasManagedLimit(card: Card): boolean {
  return !card._plaidManualFallback && finiteNonnegative(card._plaidLimit) !== null;
}

function visibleBalance(card: Card): number | null {
  return hasManagedBalance(card) ? finiteNonnegative(card._plaidBalance) : finiteNonnegative(card.balance);
}

function visibleLimit(card: Card): number | null {
  return hasManagedLimit(card)
    ? finiteNonnegative(card._plaidLimit)
    : finiteNonnegative(card.limit ?? card.creditLimit);
}

function cardInstitution(card: Card): string {
  return String(card.institution || card.issuer || "Other").trim() || "Other";
}

function SetupCardArt({ card }: { card: Card }) {
  const art = getCardArt(card);
  const [failedArtPath, setFailedArtPath] = useState<string | null>(null);
  const handleArtError = useCallback(() => setFailedArtPath(art?.path || null), [art?.path]);

  useEffect(() => setFailedArtPath(null), [art?.path]);

  return (
    <span
      data-onboarding-card-art={art && failedArtPath !== art.path ? "physical" : "fallback"}
      style={{
        width: "clamp(88px, 28vw, 112px)",
        minWidth: 0,
        alignSelf: "center",
        display: "block",
      }}
    >
      {art && failedArtPath !== art.path ? (
        <CardArtImage
          art={art}
          imageLoading="eager"
          onError={handleArtError}
          style={{
            width: "100%",
            aspectRatio: `${art.aspect}`,
            borderRadius: 8,
            border: "none",
            background: "transparent",
            boxShadow: "0 8px 18px rgba(0,0,0,0.18)",
          }}
        />
      ) : (
        <RewardCardVisual
          card={card}
          size="mini"
          style={{
            width: "100%",
            height: "auto",
            aspectRatio: "3.375 / 2.125",
            borderRadius: 8,
            overflow: "hidden",
            boxShadow: "0 8px 18px rgba(0,0,0,0.18)",
          }}
        />
      )}
    </span>
  );
}

export function PageCards({ cards, onCardsChange, onNext, onBack, onSkip, currencyCode, onPlaidLink, onRemoveCard }: PageCardsProps) {
  const plaidAvailable = Capacitor.getPlatform() !== "web";
  const currency = currencySymbol(currencyCode);
  const issuers = useMemo(() => Object.keys(DEFAULT_CATALOG.issuers).sort((left, right) => left.localeCompare(right)), []);
  const [issuer, setIssuer] = useState("");
  const cardOptions = useMemo(
    () => (issuer ? getIssuerCards(issuer, DEFAULT_CATALOG).filter((card) => card.status !== "discontinued").slice(0, 60) : []),
    [issuer]
  );
  const [cardName, setCardName] = useState("");
  const [manualDialogOpen, setManualDialogOpen] = useState(false);
  const [plaidLinking, setPlaidLinking] = useState(false);
  const [editingCardId, setEditingCardId] = useState<string | null>(null);
  const [detailsDraft, setDetailsDraft] = useState<CardDetailsDraft>({ balance: "", limit: "" });
  const [detailsError, setDetailsError] = useState("");
  const [detailsInvalid, setDetailsInvalid] = useState(false);
  const [removingCardId, setRemovingCardId] = useState<string | null>(null);
  const editingCard = cards.find((card) => card.id === editingCardId) || null;
  const balanceManaged = editingCard ? hasManagedBalance(editingCard) : false;
  const limitManaged = editingCard ? hasManagedLimit(editingCard) : false;
  const removingCard = Boolean(editingCard && removingCardId === editingCard.id);

  const moneyFormatter = useMemo(() => {
    try {
      return new Intl.NumberFormat(undefined, {
        style: "currency",
        currency: currencyCode || "USD",
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
      });
    } catch {
      return null;
    }
  }, [currencyCode]);

  const formatAmount = (value: number | null) => {
    if (value === null) return "Not Added";
    return moneyFormatter?.format(value) || `${currency}${value.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
  };

  const addCard = () => {
    if (!issuer || !cardName) return;
    onCardsChange([...cards, newCard(issuer, cardName, currencyCode)]);
    setCardName("");
    setManualDialogOpen(false);
  };

  const openCardDetails = (card: Card) => {
    const balance = visibleBalance(card);
    const limit = visibleLimit(card);
    setEditingCardId(card.id);
    setDetailsDraft({
      balance: balance === null ? "" : String(balance),
      limit: limit === null ? "" : String(limit),
    });
    setDetailsError("");
    setDetailsInvalid(false);
  };

  const closeCardDetails = () => {
    setEditingCardId(null);
    setDetailsError("");
    setDetailsInvalid(false);
  };

  const saveCardDetails = () => {
    if (!editingCard) return;
    const parsedBalance = parseOptionalAmount(detailsDraft.balance);
    const parsedLimit = parseOptionalAmount(detailsDraft.limit);
    if ((!balanceManaged && !parsedBalance.valid) || (!limitManaged && !parsedLimit.valid)) {
      setDetailsError("Enter an amount of zero or more, or leave the field blank.");
      setDetailsInvalid(true);
      return;
    }

    const patch: Partial<Card> = {};
    if (!balanceManaged) {
      Object.assign(patch, withManualCardBalanceEvidence({}, parsedBalance.value, new Date()));
    }
    if (!limitManaged) {
      patch.limit = parsedLimit.value;
      patch.creditLimit = parsedLimit.value;
    }
    if (Object.keys(patch).length > 0) {
      onCardsChange(cards.map((card) => (card.id === editingCard.id ? { ...card, ...patch } : card)));
    }
    closeCardDetails();
  };

  const removeCard = async () => {
    const card = editingCard;
    if (!card || removingCardId) return;
    setRemovingCardId(card.id);
    setDetailsError("");
    setDetailsInvalid(false);
    try {
      if (onRemoveCard) {
        await onRemoveCard(card);
      } else {
        onCardsChange(cards.filter((item) => item.id !== card.id));
      }
      closeCardDetails();
    } catch {
      setDetailsError("This card could not be removed. Try again.");
    } finally {
      setRemovingCardId((current) => (current === card.id ? null : current));
    }
  };

  const handlePlaidLink = async () => {
    if (!onPlaidLink || !plaidAvailable || plaidLinking) return;
    setPlaidLinking(true);
    try {
      await onPlaidLink();
    } finally {
      setPlaidLinking(false);
    }
  };

  const dialogInputStyle = {
    ...manualEntryMonoInputStyle,
    paddingLeft: 34,
  };

  return (
    <div>
      <WizardSection nested>
        <div style={{ display: "grid", gap: 10 }}>
          {onPlaidLink ? (
            <WizardChoiceTile variant="action" onClick={() => void handlePlaidLink()} disabled={plaidLinking || !plaidAvailable}>
              <WizardActionContent
                icon={<Landmark size={18} strokeWidth={2.2} />}
                title="Link With Plaid"
                description={plaidAvailable
                  ? "Import cards and keep available balances current."
                  : "Available in the native iPhone app. Add this card manually in the browser."}
                endLabel={plaidLinking ? "Connecting" : plaidAvailable ? "Automatic" : "iPhone App"}
              />
            </WizardChoiceTile>
          ) : null}
          <WizardChoiceTile variant="action" onClick={() => setManualDialogOpen(true)}>
            <WizardActionContent
              icon={<CreditCard size={18} strokeWidth={2.2} />}
              title={cards.length > 0 ? "Add Another Card" : "Add Manually"}
              description="Choose an institution and card product."
              endLabel="Optional"
            />
          </WizardChoiceTile>
        </div>
      </WizardSection>

      {cards.length > 0 ? (
        <WizardSection nested title="Tracked Cards" description="Select a card to add or update its balance and limit.">
          <div style={{ display: "grid", gap: 8 }}>
            {cards.map((card) => {
              const institution = cardInstitution(card);
              const productName = getCardProductDisplayName(card.name || "Credit Card", institution);
              const balance = visibleBalance(card);
              const limit = visibleLimit(card);
              const accessibleLabel = `Edit ${institution} ${productName} balance and limit`;
              return (
                <button
                  type="button"
                  key={card.id}
                  className="wiz-tap"
                  aria-haspopup="dialog"
                  aria-label={accessibleLabel}
                  onClick={() => openCardDetails(card)}
                  style={{
                    width: "100%",
                    display: "grid",
                    gridTemplateColumns: "clamp(88px, 28vw, 112px) minmax(0, 1fr) auto",
                    alignItems: "center",
                    gap: 12,
                    padding: "11px 4px 11px 0",
                    border: "none",
                    borderBottom: `1px solid ${T.border.subtle}`,
                    background: "transparent",
                    cursor: "pointer",
                    textAlign: "left",
                    fontFamily: T.font.sans,
                    minWidth: 0,
                  }}
                >
                  <SetupCardArt card={card} />
                  <span style={{ display: "grid", gap: 3, minWidth: 0, alignContent: "center" }}>
                    <span
                      data-card-institution="true"
                      style={{ color: T.text.dim, fontFamily: T.font.mono, fontSize: 9.5, fontWeight: 850, lineHeight: 1.25, textTransform: "uppercase", overflowWrap: "anywhere" }}
                    >
                      {institution}
                    </span>
                    <span
                      data-card-name="true"
                      style={{ color: T.text.primary, fontSize: 13.5, fontWeight: 850, lineHeight: 1.25, overflowWrap: "anywhere" }}
                    >
                      {productName}
                    </span>
                    <span
                      data-card-balance-limit="true"
                      style={{ color: T.text.secondary, fontFamily: T.font.mono, fontSize: 10.5, fontWeight: 700, lineHeight: 1.4, overflowWrap: "anywhere" }}
                    >
                      Balance: {formatAmount(balance)} | Limit: {formatAmount(limit)}
                    </span>
                  </span>
                  <span aria-hidden="true" style={{ color: T.text.dim, fontSize: 18, lineHeight: 1 }}>›</span>
                </button>
              );
            })}
          </div>
        </WizardSection>
      ) : null}

      <ManualEntryDialog
        open={manualDialogOpen}
        onClose={() => setManualDialogOpen(false)}
        eyebrow="Manual Card"
        title={cards.length > 0 ? "Add Another Card" : "Add a Card"}
        description="Choose the institution and card product. You can add balance and limit after saving it."
        ariaLabel="Add a card manually"
        closeLabel="Close manual card setup"
      >
        <ManualFieldGrid minWidth={220}>
          <ManualField label="Institution">
            <WizSelect
              aria-label="Select Issuer"
              value={issuer}
              onChange={(value) => {
                setIssuer(value);
                setCardName("");
              }}
              options={issuers.map((item) => ({ value: item, label: item }))}
            />
          </ManualField>
          <ManualField label="Card Name">
            <WizSelect
              aria-label="Select Card"
              disabled={!issuer}
              value={cardName}
              onChange={setCardName}
              options={[
                { value: "", label: "Select Card" },
                ...cardOptions.map((card) => ({ value: card.name, label: getCardProductDisplayName(card.name, issuer) })),
              ]}
            />
          </ManualField>
        </ManualFieldGrid>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, flexWrap: "wrap" }}>
          <button type="button" onClick={() => setManualDialogOpen(false)} style={manualEntrySecondaryActionStyle}>
            Cancel
          </button>
          <button
            type="button"
            disabled={!issuer || !cardName}
            onClick={addCard}
            style={{ ...manualEntryPrimaryActionStyle(), opacity: !issuer || !cardName ? 0.48 : 1, cursor: !issuer || !cardName ? "not-allowed" : "pointer" }}
          >
            Add Card
          </button>
        </div>
      </ManualEntryDialog>

      <ManualEntryDialog
        open={Boolean(editingCard)}
        onClose={closeCardDetails}
        eyebrow={editingCard ? cardInstitution(editingCard) : "Card Details"}
        title={editingCard ? getCardProductDisplayName(editingCard.name || "Credit Card", cardInstitution(editingCard)) : "Card Details"}
        description="Balance and limit are optional. Add what you know now and update it anytime."
        ariaLabel={editingCard ? `Edit ${cardInstitution(editingCard)} ${getCardProductDisplayName(editingCard.name || "Credit Card", cardInstitution(editingCard))} balance and limit` : "Edit card balance and limit"}
        closeLabel="Close card details"
      >
        {balanceManaged || limitManaged ? (
          <ManagedValueNotice>
            Values supplied by Plaid stay read-only here and refresh with your linked account.
          </ManagedValueNotice>
        ) : null}
        <ManualFieldGrid minWidth={180}>
          <ManualField label="Current Balance" hint={balanceManaged ? "Managed by Plaid" : "Optional"}>
            <ManualAffixField prefix={currency}>
              <input
                type="text"
                inputMode="decimal"
                pattern="[0-9]*[.,]?[0-9]*"
                value={detailsDraft.balance}
                readOnly={balanceManaged}
                aria-label="Current balance"
                aria-invalid={Boolean(detailsInvalid && !balanceManaged)}
                onChange={(event) => {
                  setDetailsDraft((current) => ({ ...current, balance: event.target.value }));
                  setDetailsError("");
                  setDetailsInvalid(false);
                }}
                placeholder="Not added"
                style={{ ...dialogInputStyle, opacity: balanceManaged ? 0.68 : 1 }}
              />
            </ManualAffixField>
          </ManualField>
          <ManualField label="Credit Limit" hint={limitManaged ? "Managed by Plaid" : "Optional"}>
            <ManualAffixField prefix={currency}>
              <input
                type="text"
                inputMode="decimal"
                pattern="[0-9]*[.,]?[0-9]*"
                value={detailsDraft.limit}
                readOnly={limitManaged}
                aria-label="Credit limit"
                aria-invalid={Boolean(detailsInvalid && !limitManaged)}
                onChange={(event) => {
                  setDetailsDraft((current) => ({ ...current, limit: event.target.value }));
                  setDetailsError("");
                  setDetailsInvalid(false);
                }}
                placeholder="Not added"
                style={{ ...dialogInputStyle, opacity: limitManaged ? 0.68 : 1 }}
              />
            </ManualAffixField>
          </ManualField>
        </ManualFieldGrid>
        {detailsError ? <div role="alert" style={{ color: T.status.red, fontSize: 11.5, fontWeight: 750 }}>{detailsError}</div> : null}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 10 }}>
          <button
            type="button"
            disabled={removingCard}
            onClick={() => void removeCard()}
            style={{
              ...manualEntrySecondaryActionStyle,
              gridColumn: "1 / -1",
              width: "100%",
              color: T.status.red,
              borderColor: `${T.status.red}55`,
              opacity: removingCard ? 0.58 : 1,
              cursor: removingCard ? "wait" : "pointer",
            }}
          >
            {removingCard ? "Removing Card" : "Remove Card"}
          </button>
          <button type="button" disabled={removingCard} onClick={closeCardDetails} style={{ ...manualEntrySecondaryActionStyle, width: "100%" }}>
            Cancel
          </button>
          <button type="button" disabled={removingCard} onClick={saveCardDetails} style={{ ...manualEntryPrimaryActionStyle(), width: "100%" }}>
            Save Details
          </button>
        </div>
      </ManualEntryDialog>

      <NavRow onBack={onBack} onNext={onNext} onSkip={onSkip} />
    </div>
  );
}
