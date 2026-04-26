import { useState } from "react";

import type { Card as PortfolioCard } from "../../types/index.js";
import { getShortCardLabel } from "../cards.js";
import { T } from "../constants.js";
import { haptic } from "../haptics.js";
import { normalizeRewardOffers } from "../rewardOffers.js";
import type { RewardOffer } from "../rewardOffers.js";
import { Card } from "../ui.js";

const OFFER_CATEGORIES = [
  { id: "dining", label: "Dining" },
  { id: "groceries", label: "Groceries" },
  { id: "gas", label: "Gas" },
  { id: "travel", label: "Travel" },
  { id: "online_shopping", label: "Online" },
  { id: "streaming", label: "Streaming" },
  { id: "drugstores", label: "Pharmacy" },
  { id: "catch-all", label: "Everywhere" },
];

interface RewardOffersPanelProps {
  activeCreditCards: PortfolioCard[];
  activeOffers: RewardOffer[];
  isNarrowPhone: boolean;
  onChange: (offers: RewardOffer[]) => void;
}

export default function RewardOffersPanel({ activeCreditCards, activeOffers, isNarrowPhone, onChange }: RewardOffersPanelProps) {
  const [showOfferForm, setShowOfferForm] = useState(false);
  const [offerForm, setOfferForm] = useState({
    cardId: "",
    merchantName: "",
    category: "",
    percentBack: "",
    fixedValue: "",
    minSpend: "",
    expiresAt: "",
    notes: "",
  });
  const activeOfferCount = activeOffers.length;

  const saveOffer = () => {
    const card = activeCreditCards.find((candidate) => String(candidate.id) === offerForm.cardId);
    const normalized = normalizeRewardOffers([{
      id: `offer-${Date.now()}`,
      cardId: offerForm.cardId || null,
      cardName: card?.name || null,
      merchantName: offerForm.merchantName.trim() || null,
      category: offerForm.category || null,
      percentBack: offerForm.percentBack ? parseFloat(offerForm.percentBack) : null,
      fixedValue: offerForm.fixedValue ? parseFloat(offerForm.fixedValue) : null,
      minSpend: offerForm.minSpend ? parseFloat(offerForm.minSpend) : null,
      expiresAt: offerForm.expiresAt || null,
      notes: offerForm.notes.trim() || null,
    }])[0];
    if (!normalized) return;
    onChange([normalized, ...activeOffers].slice(0, 20));
    setOfferForm({ cardId: "", merchantName: "", category: "", percentBack: "", fixedValue: "", minSpend: "", expiresAt: "", notes: "" });
    setShowOfferForm(false);
    haptic.success();
  };

  return (
    <Card
      variant="glass"
      className="fade-in"
      style={{
        padding: isNarrowPhone ? "16px 14px" : "18px",
        borderRadius: 24,
        display: "grid",
        gap: 12,
        border: `1px solid ${activeOfferCount > 0 ? `${T.status.green}24` : T.border.subtle}`,
      }}
    >
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 11, fontWeight: 800, color: T.text.dim, textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 6 }}>
            Activated offers
          </div>
          <div style={{ fontSize: 14, fontWeight: 900, color: T.text.primary, lineHeight: 1.2 }}>
            {activeOfferCount > 0 ? `${activeOfferCount} manual ${activeOfferCount === 1 ? "offer" : "offers"} active` : "Add issuer offers after you activate them"}
          </div>
          <div style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.5, marginTop: 5, maxWidth: 520 }}>
            Add issuer-app offers manually, then Catalyst ranks them alongside base rewards without a browser extension.
          </div>
          {activeOfferCount === 0 && (
            <div style={{ fontSize: 11, color: T.text.dim, lineHeight: 1.45, marginTop: 6, fontStyle: "italic" }}>
              How it works: Activate an offer in your card's app (Chase, Amex, etc.), then tap "Add offer" here so Catalyst factors it into reward rankings.
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={() => {
            setShowOfferForm(!showOfferForm);
            haptic.selection();
          }}
          style={{
            minHeight: 38,
            padding: "0 14px",
            borderRadius: 999,
            border: `1px solid ${T.accent.primary}30`,
            background: `${T.accent.primary}12`,
            color: T.accent.primary,
            fontSize: 12,
            fontWeight: 900,
            cursor: "pointer",
          }}
        >
          {showOfferForm ? "Close" : "Add offer"}
        </button>
      </div>

      {showOfferForm && (
        <div style={{ display: "grid", gap: 10 }}>
          <div style={{ display: "grid", gridTemplateColumns: isNarrowPhone ? "1fr" : "minmax(0, 1.2fr) minmax(0, 1fr)", gap: 10 }}>
            <select data-unstyled="true" value={offerForm.cardId} onChange={(event) => setOfferForm((prev) => ({ ...prev, cardId: event.target.value }))} aria-label="Offer card" style={inputStyle}>
              <option value="">Any card</option>
              {activeCreditCards.map((card) => <option key={card.id} value={card.id}>{getShortCardLabel(activeCreditCards, card) || card.name}</option>)}
            </select>
            <input value={offerForm.merchantName} onChange={(event) => setOfferForm((prev) => ({ ...prev, merchantName: event.target.value }))} placeholder="Merchant, e.g. Target" aria-label="Offer merchant" style={inputStyle} />
          </div>
          <div style={{ display: "grid", gridTemplateColumns: isNarrowPhone ? "repeat(2, minmax(0, 1fr))" : "repeat(5, minmax(0, 1fr))", gap: 10 }}>
            <select data-unstyled="true" value={offerForm.category} onChange={(event) => setOfferForm((prev) => ({ ...prev, category: event.target.value }))} aria-label="Offer category" style={compactInputStyle}>
              <option value="">Any category</option>
              {OFFER_CATEGORIES.map((category) => <option key={category.id} value={category.id}>{category.label}</option>)}
            </select>
            <input type="number" inputMode="decimal" value={offerForm.percentBack} onChange={(event) => setOfferForm((prev) => ({ ...prev, percentBack: event.target.value }))} placeholder="% back" aria-label="Offer percent back" style={compactInputStyle} />
            <input type="number" inputMode="decimal" value={offerForm.fixedValue} onChange={(event) => setOfferForm((prev) => ({ ...prev, fixedValue: event.target.value }))} placeholder="$ back" aria-label="Offer fixed reward" style={compactInputStyle} />
            <input type="number" inputMode="decimal" value={offerForm.minSpend} onChange={(event) => setOfferForm((prev) => ({ ...prev, minSpend: event.target.value }))} placeholder="Min $" aria-label="Offer minimum spend" style={compactInputStyle} />
            <input type="date" value={offerForm.expiresAt} onChange={(event) => setOfferForm((prev) => ({ ...prev, expiresAt: event.target.value }))} aria-label="Offer expiry" style={compactInputStyle} />
          </div>
          <div style={{ display: "grid", gridTemplateColumns: isNarrowPhone ? "1fr" : "minmax(0, 1fr) auto", gap: 10 }}>
            <input value={offerForm.notes} onChange={(event) => setOfferForm((prev) => ({ ...prev, notes: event.target.value }))} placeholder="Optional note" aria-label="Offer note" style={inputStyle} />
            <button type="button" onClick={saveOffer} style={{ minHeight: 44, padding: "0 16px", borderRadius: 14, border: "none", background: T.accent.primary, color: "#fff", fontSize: 13, fontWeight: 900, cursor: "pointer" }}>
              Save offer
            </button>
          </div>
        </div>
      )}

      {activeOfferCount > 0 && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {activeOffers.slice(0, 4).map((offer) => (
            <button key={offer.id} type="button" onClick={() => onChange(activeOffers.filter((item) => item.id !== offer.id))} style={{ minHeight: 32, padding: "0 10px", borderRadius: 999, border: `1px solid ${T.border.subtle}`, background: T.bg.surface, color: T.text.secondary, fontSize: 11, fontWeight: 800, cursor: "pointer" }} title="Tap to remove offer">
              {(offer.merchantName || offer.category || "Offer")} · {offer.percentBack ? `${offer.percentBack}%` : `$${offer.fixedValue}`} back
            </button>
          ))}
        </div>
      )}
    </Card>
  );
}

const inputStyle = {
  minHeight: 44,
  borderRadius: 14,
  border: `1px solid ${T.border.default}`,
  background: T.bg.surface,
  color: T.text.primary,
  padding: "0 12px",
  fontSize: 13,
  fontWeight: 800,
} as const;

const compactInputStyle = {
  ...inputStyle,
  padding: "0 10px",
  fontSize: 12,
} as const;
