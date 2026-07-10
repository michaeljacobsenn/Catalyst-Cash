import { useMemo, useState } from "react";
import type { Card } from "../../../types/index.js";
import { T } from "../../constants.js";
import { DEFAULT_CATALOG, getIssuerCards } from "../../issuerCards.js";
import { getCardCatalogDefaults } from "../../rewardsCatalog.js";
import { currencySymbol, NavRow, WizardCallout, WizardChoiceTile, WizardPageLead, WizardSection, WizField, WizFieldRow, WizFieldStack, WizInput, WizSelect } from "./primitives.js";

interface PageCardsProps {
  cards: Card[];
  onCardsChange: (cards: Card[]) => void;
  onNext: () => void;
  onBack: () => void;
  onSkip: () => void;
  onLinkPlaid: () => void;
  currencyCode: string;
}

function newCard(issuer: string, name: string): Card {
  const id = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `setup-card-${Date.now()}`;
  return {
    id,
    institution: issuer || "Other",
    issuer: issuer || "Other",
    name: name || "Credit card",
    nickname: "",
    balance: 0,
    limit: null,
    apr: null,
    minPayment: null,
    annualFee: getCardCatalogDefaults(name).annualFee,
  };
}

function numericOrNull(value: string): number | null {
  if (!String(value || "").trim()) return null;
  const parsed = Number(String(value).replace(/,/g, "."));
  return Number.isFinite(parsed) ? parsed : null;
}

export function PageCards({ cards, onCardsChange, onNext, onBack, onSkip, onLinkPlaid, currencyCode }: PageCardsProps) {
  const currency = currencySymbol(currencyCode);
  const issuers = useMemo(() => Object.keys(DEFAULT_CATALOG.issuers).sort((left, right) => left.localeCompare(right)), []);
  const [issuer, setIssuer] = useState(issuers[0] || "Other");
  const cardOptions = useMemo(() => getIssuerCards(issuer, DEFAULT_CATALOG).filter((card) => card.status !== "discontinued").slice(0, 60), [issuer]);
  const [cardName, setCardName] = useState(cardOptions[0]?.name || "");

  const addCard = () => {
    const resolvedName = cardName || cardOptions[0]?.name || `${issuer} card`;
    onCardsChange([...cards, newCard(issuer, resolvedName)]);
  };

  const updateCard = (id: string, patch: Partial<Card>) => {
    onCardsChange(cards.map((card) => (card.id === id ? { ...card, ...patch } : card)));
  };

  return (
    <div>
      <WizardCallout>
        <div style={{ fontSize: 12, fontWeight: 850, color: T.text.primary, marginBottom: 4 }}>Lightweight card setup</div>
        <div style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.5 }}>
          Add your main cards here for rewards and fee checks. Plaid can still fill balances later.
        </div>
      </WizardCallout>

      <WizardPageLead title="Which cards should Catalyst know about?">
        Pick issuer and card name now. Exact rewards and statement details can wait.
      </WizardPageLead>

      <WizardSection nested>
        <WizFieldStack>
        <WizFieldRow>
          <WizField label="Issuer">
            <WizSelect
              value={issuer}
              onChange={(value) => {
                setIssuer(value);
                const first = getIssuerCards(value, DEFAULT_CATALOG).find((card) => card.status !== "discontinued");
                setCardName(first?.name || "");
              }}
              options={issuers.map((item) => ({ value: item, label: item }))}
            />
          </WizField>
          <WizField label="Card name">
            <WizSelect
              value={cardName}
              onChange={setCardName}
              options={cardOptions.map((card) => ({ value: card.name, label: card.name }))}
            />
          </WizField>
        </WizFieldRow>
        <WizardChoiceTile variant="action" onClick={addCard} style={{ justifyContent: "space-between" }}>
          <span>Add this card</span>
          <span style={{ color: T.text.dim, fontSize: 11 }}>Manual</span>
        </WizardChoiceTile>
        <WizardChoiceTile variant="action" onClick={onLinkPlaid} style={{ justifyContent: "space-between" }}>
          <span>Link cards through Plaid instead</span>
          <span style={{ color: T.text.dim, fontSize: 11 }}>Connections</span>
        </WizardChoiceTile>
        </WizFieldStack>
      </WizardSection>

      {cards.length > 0 ? (
        <WizardSection nested title="Tracked cards">
          <WizFieldStack>
            {cards.map((card) => (
              <WizFieldStack key={card.id}>
              <WizFieldRow columns={3}>
                <WizField label="Nickname">
                  <WizInput value={card.nickname || card.name || ""} onChange={(value) => updateCard(card.id, { nickname: value.slice(0, 44), _nameUserSet: true })} placeholder={card.name || "Card" } />
                </WizField>
                <WizField label="Limit">
                  <WizInput type="number" inputMode="decimal" value={card.limit || card.creditLimit || ""} onChange={(value) => updateCard(card.id, { limit: numericOrNull(value), creditLimit: numericOrNull(value) })} placeholder="5000" prefix={currency} />
                </WizField>
                <WizField label="Balance">
                  <WizInput type="number" inputMode="decimal" value={card.balance || ""} onChange={(value) => updateCard(card.id, { balance: numericOrNull(value) ?? 0 })} placeholder="250" prefix={currency} />
                </WizField>
              </WizFieldRow>
                <button type="button" onClick={() => onCardsChange(cards.filter((item) => item.id !== card.id))} style={{ height: 48, border: "none", background: "transparent", color: T.text.dim, fontSize: 12, fontWeight: 800, cursor: "pointer" }}>
                  Remove
                </button>
              </WizFieldStack>
            ))}
          </WizFieldStack>
        </WizardSection>
      ) : null}

      <NavRow onBack={onBack} onNext={onNext} onSkip={onSkip} />
    </div>
  );
}
