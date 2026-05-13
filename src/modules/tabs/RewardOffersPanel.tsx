import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

import type { Card as PortfolioCard } from "../../types/index.js";
import { buildCardSelectionGroups, getShortCardLabel } from "../cards.js";
import { T } from "../constants.js";
import { formatIsoDateMmDdYyyy } from "../dateDisplay.js";
import DatePickerField from "../DatePickerField.js";
import { haptic } from "../haptics.js";
import { Calendar, CreditCard, DollarSign, Edit3, Store, Target, Trash2 } from "../icons";
import { normalizeRewardOffers } from "../rewardOffers.js";
import type { RewardOffer } from "../rewardOffers.js";
import SearchableSelect from "../SearchableSelect.js";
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

const EMPTY_OFFER_FORM = {
  cardId: "",
  merchantName: "",
  category: "",
  percentBack: "",
  fixedValue: "",
  minSpend: "",
  maxReward: "",
  expiresAt: "",
  notes: "",
};

function formatMoney(value: unknown) {
  const number = Number(value) || 0;
  return `$${Math.round(number).toLocaleString("en-US")}`;
}

function formatDate(value?: string | null) {
  if (!value) return "No expiry";
  const date = new Date(`${value}T00:00:00`);
  if (!Number.isFinite(date.getTime())) return value;
  return formatIsoDateMmDdYyyy(value, value);
}

function formatCategoryLabel(value?: string | null) {
  const category = OFFER_CATEGORIES.find((item) => item.id === value);
  return category?.label || value || "Any category";
}

function formatOfferBenefit(offer: RewardOffer) {
  const percentBack = Number(offer.percentBack) || 0;
  const fixedValue = Number(offer.fixedValue) || 0;
  if (percentBack > 0 && fixedValue > 0) return `${percentBack}% back + ${formatMoney(fixedValue)}`;
  if (percentBack > 0) return `${percentBack}% back`;
  if (fixedValue > 0) return `${formatMoney(fixedValue)} back`;
  return "Offer value";
}

export default function RewardOffersPanel({ activeCreditCards, activeOffers, isNarrowPhone, onChange }: RewardOffersPanelProps) {
  const [showOfferForm, setShowOfferForm] = useState(false);
  const [showAllOffers, setShowAllOffers] = useState(false);
  const [editingOfferId, setEditingOfferId] = useState<string | null>(null);
  const [offerStep, setOfferStep] = useState<0 | 1>(0);
  const [offerForm, setOfferForm] = useState(EMPTY_OFFER_FORM);
  const formRef = useRef<HTMLDivElement | null>(null);
  const activeOfferCount = activeOffers.length;
  const offerValueTotal = activeOffers.reduce((sum, offer) => sum + (Number(offer.fixedValue) || Number(offer.maxReward) || 0), 0);
  const merchantOfferCount = activeOffers.filter((offer) => String(offer.merchantName || "").trim()).length;
  const nextExpiringOffer = [...activeOffers]
    .filter((offer) => offer.expiresAt)
    .sort((left, right) => String(left.expiresAt).localeCompare(String(right.expiresAt)))[0] || null;
  const visibleOffers = showAllOffers ? activeOffers : activeOffers.slice(0, 3);
  const cardGroups = useMemo(
    () => buildCardSelectionGroups(activeCreditCards, getShortCardLabel) as Array<{ label: string; cards: PortfolioCard[] }>,
    [activeCreditCards]
  );
  const cardOptions = useMemo(
    () => [
      { value: "", label: "Any card" },
      ...cardGroups.flatMap((group) =>
        group.cards.map((card) => ({
          value: String(card.id),
          label: getShortCardLabel(activeCreditCards, card) || card.name || "Card",
          group: group.label,
        }))
      ),
    ],
    [activeCreditCards, cardGroups]
  );
  const categoryOptions = useMemo(
    () => [
      { value: "", label: "Any category" },
      ...OFFER_CATEGORIES
        .map((category) => ({ value: category.id, label: category.label }))
        .sort((left, right) => left.label.localeCompare(right.label)),
    ],
    []
  );

  useEffect(() => {
    if (!showOfferForm) return undefined;
    const handle = window.setTimeout(() => {
      formRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
    }, 60);
    return () => window.clearTimeout(handle);
  }, [showOfferForm]);

  const resetForm = () => {
    setOfferForm(EMPTY_OFFER_FORM);
    setEditingOfferId(null);
    setOfferStep(0);
  };

  const startEditOffer = (offer: RewardOffer) => {
    setOfferForm({
      cardId: String(offer.cardId || ""),
      merchantName: String(offer.merchantName || ""),
      category: String(offer.category || ""),
      percentBack: offer.percentBack == null ? "" : String(offer.percentBack),
      fixedValue: offer.fixedValue == null ? "" : String(offer.fixedValue),
      minSpend: offer.minSpend == null ? "" : String(offer.minSpend),
      maxReward: offer.maxReward == null ? "" : String(offer.maxReward),
      expiresAt: String(offer.expiresAt || ""),
      notes: String(offer.notes || ""),
    });
    setEditingOfferId(offer.id);
    setOfferStep(0);
    setShowOfferForm(true);
    haptic.selection();
  };

  const saveOffer = () => {
    const card = activeCreditCards.find((candidate) => String(candidate.id) === offerForm.cardId);
    const normalized = normalizeRewardOffers([{
      id: editingOfferId || `offer-${Date.now()}`,
      cardId: offerForm.cardId || null,
      cardName: card?.name || null,
      merchantName: offerForm.merchantName.trim() || null,
      category: offerForm.category || null,
      percentBack: offerForm.percentBack ? parseFloat(offerForm.percentBack) : null,
      fixedValue: offerForm.fixedValue ? parseFloat(offerForm.fixedValue) : null,
      minSpend: offerForm.minSpend ? parseFloat(offerForm.minSpend) : null,
      maxReward: offerForm.maxReward ? parseFloat(offerForm.maxReward) : null,
      expiresAt: offerForm.expiresAt || null,
      notes: offerForm.notes.trim() || null,
    }])[0];
    if (!normalized) return;
    const nextOffers = editingOfferId
      ? activeOffers.map((offer) => (offer.id === editingOfferId ? normalized : offer))
      : [normalized, ...activeOffers].slice(0, 20);
    onChange(nextOffers);
    resetForm();
    setShowOfferForm(false);
    haptic.success();
  };

  return (
    <Card
      variant="glass"
      className="fade-in"
      style={{
        padding: isNarrowPhone ? "14px 12px" : "16px",
        borderRadius: 22,
        display: "grid",
        gap: 12,
        border: `1px solid ${activeOfferCount > 0 ? `${T.status.green}24` : T.border.subtle}`,
        background: `radial-gradient(circle at 92% 12%, ${T.status.green}10, transparent 30%), linear-gradient(160deg, ${T.bg.card}, ${T.bg.elevated} 58%, ${T.bg.surface})`,
        boxShadow: `${T.shadow.elevated}, inset 0 1px 0 rgba(255,255,255,0.035)`,
      }}
    >
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", alignItems: "start", gap: 10 }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 5 }}>
            <div style={{ fontSize: 10, fontWeight: 850, color: T.text.dim, textTransform: "uppercase", letterSpacing: 0, fontFamily: T.font.mono }}>
              Activated offers
            </div>
            <span style={{ padding: "3px 8px", borderRadius: 999, border: `1px solid ${T.status.green}24`, background: `${T.status.green}10`, color: T.status.green, fontSize: 9.5, fontWeight: 900 }}>
              Included
            </span>
          </div>
          <div style={{ fontSize: 18, fontWeight: 950, color: T.text.primary, lineHeight: 1.08, letterSpacing: 0 }}>
            {activeOfferCount > 0 ? `${activeOfferCount} active ${activeOfferCount === 1 ? "offer" : "offers"}` : "Track activated offers"}
          </div>
          <div style={{ fontSize: 12.5, color: T.text.secondary, lineHeight: 1.45, marginTop: 5, maxWidth: 520 }}>
            Manual offer tracking is free. Add only activated offers you plan to use; Catalyst applies them when merchant, category, spend, and cap rules fit.
          </div>
          {activeOfferCount === 0 && (
            <div style={{ fontSize: 10.5, color: T.text.dim, lineHeight: 1.35, marginTop: 4, fontStyle: "italic" }}>
              Activate in your card app first, then add the terms here.
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={() => {
            if (showOfferForm) resetForm();
            else setOfferStep(0);
            setShowOfferForm(!showOfferForm);
            haptic.selection();
          }}
          style={{
            minHeight: 34,
            padding: "0 12px",
            borderRadius: 999,
            border: `1px solid ${T.accent.primary}30`,
            background: `${T.accent.primary}12`,
            color: T.accent.primary,
            fontSize: 12,
            fontWeight: 900,
            cursor: "pointer",
          }}
        >
          {showOfferForm ? "Close" : "Add"}
        </button>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: isNarrowPhone ? "repeat(2, minmax(0, 1fr))" : "repeat(3, minmax(0, 1fr))", gap: 8 }}>
        {[
          { label: "Tracked value", value: offerValueTotal > 0 ? formatMoney(offerValueTotal) : activeOfferCount ? "Variable" : "$0", detail: offerValueTotal > 0 ? "fixed or capped" : "percent offers", tone: T.status.green },
          { label: "Direct matches", value: `${merchantOfferCount}`, detail: activeOfferCount ? "merchant-specific" : "none yet", tone: merchantOfferCount > 0 ? T.accent.primary : T.text.dim },
          { label: "Next expiry", value: nextExpiringOffer ? formatDate(nextExpiringOffer.expiresAt) : "None", detail: nextExpiringOffer ? nextExpiringOffer.merchantName || formatCategoryLabel(nextExpiringOffer.category) : "no active expiry", tone: nextExpiringOffer ? T.status.amber : T.text.dim },
        ].map((metric) => (
          <div key={metric.label} style={{ minWidth: 0, padding: "11px 10px", borderRadius: 16, border: `1px solid ${metric.tone}20`, background: `linear-gradient(180deg, ${metric.tone}0F, rgba(255,255,255,0.012))`, display: "grid", gap: 5 }}>
            <div style={{ fontSize: 9.5, fontWeight: 850, color: T.text.dim, textTransform: "uppercase", letterSpacing: 0, fontFamily: T.font.mono }}>{metric.label}</div>
            <div style={{ fontSize: 16, fontWeight: 950, color: metric.tone, lineHeight: 1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{metric.value}</div>
            <div style={{ fontSize: 10.5, fontWeight: 750, color: T.text.secondary, lineHeight: 1.25, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{metric.detail}</div>
          </div>
        ))}
      </div>

      {showOfferForm && (
        <div ref={formRef} style={formShellStyle}>
          <div style={formHeaderStyle}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 900, color: T.text.primary }}>
                {editingOfferId ? "Edit activated offer" : "Add activated offer"}
              </div>
              <div style={{ fontSize: 10.5, color: T.text.secondary, lineHeight: 1.35, marginTop: 2 }}>
                Add the merchant first, then the value terms. Expiry and caps keep rankings honest.
              </div>
            </div>
            <StepTabs step={offerStep} labels={["Where", "Value"]} onChange={setOfferStep} />
          </div>
          {offerStep === 0 ? (
            <>
              <div style={{ display: "grid", gridTemplateColumns: isNarrowPhone ? "1fr" : "minmax(0, 1.2fr) minmax(0, 1fr)", gap: 10 }}>
                <Field label="Card" hint="Choose the card where you activated the offer, or leave as any card.">
                  <SearchableSelect
                    options={cardOptions}
                    value={offerForm.cardId}
                    onChange={(cardId) => setOfferForm((prev) => ({ ...prev, cardId }))}
                    placeholder="Any card"
                    searchPlaceholder="Search cards"
                  />
                </Field>
                <Field label="Merchant" hint="Use the store name when the offer is merchant-specific.">
                  <input value={offerForm.merchantName} onChange={(event) => setOfferForm((prev) => ({ ...prev, merchantName: event.target.value }))} placeholder="Target, Uber, Starbucks" aria-label="Offer merchant" style={inputStyle} />
                </Field>
              </div>
              <Field label="Category">
                <SearchableSelect
                  options={categoryOptions}
                  value={offerForm.category}
                  onChange={(category) => setOfferForm((prev) => ({ ...prev, category }))}
                  placeholder="Any category"
                  searchPlaceholder="Search categories"
                />
              </Field>
              <button type="button" onClick={() => { setOfferStep(1); haptic.selection(); }} style={primaryActionStyle}>
                Continue
              </button>
            </>
          ) : (
            <>
              <div style={{ display: "grid", gridTemplateColumns: isNarrowPhone ? "repeat(2, minmax(0, 1fr))" : "repeat(4, minmax(0, 1fr))", gap: 10 }}>
                <Field label="Percent back">
                  <input type="text" inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" enterKeyHint="done" value={offerForm.percentBack} onChange={(event) => setOfferForm((prev) => ({ ...prev, percentBack: event.target.value }))} placeholder="10" aria-label="Offer percent back" style={compactInputStyle} />
                </Field>
                <Field label="Dollar back">
                  <input type="text" inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" enterKeyHint="done" value={offerForm.fixedValue} onChange={(event) => setOfferForm((prev) => ({ ...prev, fixedValue: event.target.value }))} placeholder="15" aria-label="Offer fixed reward" style={compactInputStyle} />
                </Field>
                <Field label="Minimum spend">
                  <input type="text" inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" enterKeyHint="done" value={offerForm.minSpend} onChange={(event) => setOfferForm((prev) => ({ ...prev, minSpend: event.target.value }))} placeholder="75" aria-label="Offer minimum spend" style={compactInputStyle} />
                </Field>
                <Field label="Max reward">
                  <input type="text" inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" enterKeyHint="done" value={offerForm.maxReward} onChange={(event) => setOfferForm((prev) => ({ ...prev, maxReward: event.target.value }))} placeholder="20" aria-label="Offer maximum reward" style={compactInputStyle} />
                </Field>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: isNarrowPhone ? "1fr" : "minmax(0, 0.7fr) minmax(0, 1fr)", gap: 10 }}>
                <Field label="Expiration date">
                  <DatePickerField value={offerForm.expiresAt} onChange={(expiresAt) => setOfferForm((prev) => ({ ...prev, expiresAt }))} placeholder="Select expiry" ariaLabel="Offer expiry" title="Select offer expiration date" style={inputStyle} />
                </Field>
                <Field label="Note">
                  <input value={offerForm.notes} onChange={(event) => setOfferForm((prev) => ({ ...prev, notes: event.target.value }))} placeholder="Online only, in-app offer, one-time use" aria-label="Offer note" style={inputStyle} />
                </Field>
              </div>
              <div style={formActionRowStyle}>
                <button type="button" onClick={() => { setOfferStep(0); haptic.selection(); }} style={secondaryActionStyle}>
                  Back
                </button>
                <button type="button" onClick={saveOffer} style={primaryActionStyle}>
                  {editingOfferId ? "Save changes" : "Save offer"}
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {activeOfferCount > 0 && (
        <div style={{ display: "grid", gap: 10 }}>
          {visibleOffers.map((offer) => (
            <SavedOfferCard
              key={offer.id}
              offer={offer}
              activeCreditCards={activeCreditCards}
              onEdit={() => startEditOffer(offer)}
              onRemove={() => {
                onChange(activeOffers.filter((item) => item.id !== offer.id));
                haptic.warning();
              }}
            />
          ))}
          {activeOfferCount > visibleOffers.length && (
            <button type="button" onClick={() => setShowAllOffers(true)} style={smallSecondaryButtonStyle}>
              Show {activeOfferCount - visibleOffers.length} more offers
            </button>
          )}
          {showAllOffers && activeOfferCount > 3 && (
            <button type="button" onClick={() => setShowAllOffers(false)} style={smallSecondaryButtonStyle}>
              Show fewer offers
            </button>
          )}
        </div>
      )}
    </Card>
  );
}

function StepTabs({ step, labels, onChange }: { step: 0 | 1; labels: string[]; onChange: (step: 0 | 1) => void }) {
  return (
    <div style={stepTabsStyle} role="tablist" aria-label="Offer form steps">
      {labels.map((label, index) => {
        const tabStep = index as 0 | 1;
        const active = step === tabStep;
        return (
          <button
            key={label}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => {
              onChange(tabStep);
              haptic.selection();
            }}
            style={{
              ...stepTabStyle,
              background: active ? `${T.status.green}18` : "transparent",
              color: active ? T.status.green : T.text.dim,
              borderColor: active ? `${T.status.green}34` : "transparent",
            }}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label style={{ display: "grid", gap: 5, minWidth: 0 }}>
      <span style={{ fontSize: 10, fontWeight: 850, color: T.text.dim, textTransform: "uppercase", letterSpacing: "0.06em" }}>
        {label}
      </span>
      {children}
      {hint ? <span style={{ fontSize: 10, color: T.text.dim, lineHeight: 1.35 }}>{hint}</span> : null}
    </label>
  );
}

function SavedOfferCard({
  offer,
  activeCreditCards,
  onEdit,
  onRemove,
}: {
  offer: RewardOffer;
  activeCreditCards: PortfolioCard[];
  onEdit: () => void;
  onRemove: () => void;
}) {
  const card = activeCreditCards.find((candidate) => String(candidate.id) === String(offer.cardId || ""));
  const cardName = card ? getShortCardLabel(activeCreditCards, card) || card.name : offer.cardName || "Any card";
  const target = offer.merchantName || formatCategoryLabel(offer.category);
  const minSpend = Number(offer.minSpend) > 0 ? `Min ${formatMoney(offer.minSpend)}` : "No minimum";
  const maxReward = Number(offer.maxReward) > 0 ? `Cap ${formatMoney(offer.maxReward)}` : "No cap";

  return (
    <div style={savedCardStyle}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
        <div style={{ minWidth: 0, display: "grid", gap: 8 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
            <span style={iconBubbleStyle}><Store size={14} color={T.status.green} /></span>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 14, fontWeight: 950, color: T.text.primary, lineHeight: 1.15, overflowWrap: "anywhere" }}>{target}</div>
              <div style={{ fontSize: 11, fontWeight: 800, color: T.status.green, marginTop: 2 }}>{formatOfferBenefit(offer)}</div>
            </div>
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
          <IconButton label="Edit offer" onClick={onEdit}><Edit3 size={14} /></IconButton>
          <IconButton label="Remove offer" onClick={onRemove}><Trash2 size={14} /></IconButton>
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8 }}>
        <OfferMeta icon={<CreditCard size={12} />} label={cardName} />
        <OfferMeta icon={<Target size={12} />} label={formatCategoryLabel(offer.category)} />
        <OfferMeta icon={<DollarSign size={12} />} label={`${minSpend} · ${maxReward}`} />
        <OfferMeta icon={<Calendar size={12} />} label={formatDate(offer.expiresAt)} />
      </div>
      {offer.notes ? <div style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.45 }}>{offer.notes}</div> : null}
    </div>
  );
}

function OfferMeta({ icon, label }: { icon: ReactNode; label: string }) {
  return (
    <div style={{ minHeight: 30, display: "flex", alignItems: "center", gap: 6, padding: "0 8px", borderRadius: 10, border: `1px solid ${T.border.subtle}`, background: `${T.bg.surface}99`, color: T.text.secondary, fontSize: 10, fontWeight: 800, minWidth: 0 }}>
      <span style={{ display: "flex", color: T.text.dim, flexShrink: 0 }}>{icon}</span>
      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{label}</span>
    </div>
  );
}

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} style={{ width: 34, height: 34, borderRadius: 12, border: `1px solid ${T.border.subtle}`, background: T.bg.surface, color: T.text.secondary, display: "grid", placeItems: "center", cursor: "pointer" }}>
      {children}
    </button>
  );
}

const formShellStyle = {
  display: "grid",
  gap: 10,
  padding: 10,
  borderRadius: 18,
  border: `1px solid ${T.border.subtle}`,
  background: `${T.bg.surface}55`,
} as const;

const formHeaderStyle = {
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) auto",
  alignItems: "start",
  gap: 10,
} as const;

const stepTabsStyle = {
  minHeight: 30,
  padding: 3,
  borderRadius: 999,
  border: `1px solid ${T.border.subtle}`,
  background: `${T.bg.card}80`,
  display: "flex",
  alignItems: "center",
  gap: 3,
} as const;

const stepTabStyle = {
  minHeight: 24,
  padding: "0 9px",
  borderRadius: 999,
  border: "1px solid transparent",
  fontSize: 10,
  fontWeight: 900,
  cursor: "pointer",
  whiteSpace: "nowrap",
} as const;

const smallSecondaryButtonStyle = {
  minHeight: 40,
  padding: "0 12px",
  borderRadius: 12,
  border: `1px solid ${T.border.default}`,
  background: T.bg.surface,
  color: T.text.primary,
  fontSize: 12,
  fontWeight: 900,
  cursor: "pointer",
} as const;

const savedCardStyle = {
  padding: 12,
  borderRadius: 18,
  border: `1px solid ${T.status.green}24`,
  background: `linear-gradient(135deg, ${T.status.green}12, ${T.bg.card} 58%)`,
  display: "grid",
  gap: 10,
  boxShadow: "0 10px 30px rgba(0,0,0,0.12)",
} as const;

const iconBubbleStyle = {
  width: 32,
  height: 32,
  borderRadius: 12,
  display: "grid",
  placeItems: "center",
  background: `${T.status.green}14`,
  border: `1px solid ${T.status.green}24`,
  flexShrink: 0,
} as const;

const inputStyle = {
  minHeight: 42,
  borderRadius: 13,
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

const formActionRowStyle = {
  display: "grid",
  gridTemplateColumns: "86px minmax(0, 1fr)",
  gap: 8,
  alignItems: "center",
} as const;

const primaryActionStyle = {
  minHeight: 42,
  padding: "0 14px",
  borderRadius: 13,
  border: "none",
  background: T.accent.primary,
  color: "#fff",
  fontSize: 13,
  fontWeight: 900,
  cursor: "pointer",
} as const;

const secondaryActionStyle = {
  minHeight: 42,
  padding: "0 12px",
  borderRadius: 13,
  border: `1px solid ${T.border.default}`,
  background: `${T.bg.surface}99`,
  color: T.text.secondary,
  fontSize: 12,
  fontWeight: 900,
  cursor: "pointer",
} as const;
