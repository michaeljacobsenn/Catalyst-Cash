import { useState, type CSSProperties } from "react";

import type { Card as PortfolioCard } from "../../types/index.js";
import { EmptyStateActionButton, EmptyStateActionRail } from "../components/EmptyState.js";
import { T } from "../constants.js";
import { haptic } from "../haptics.js";
import {
  BadgePercent,
  ChevronRight,
  CreditCard,
  Gift,
  Landmark,
  Plus,
  Wallet,
  type LucideIcon,
} from "../icons";
import RewardsEntrySheet from "./RewardsEntrySheet.js";

export type RewardsEntryTarget = "bonus" | "offer" | "points" | "incentive";

export interface RewardsEntrySelection {
  target: RewardsEntryTarget;
  onBack?: () => void;
}

export interface RewardsEntryRequest extends RewardsEntrySelection {
  id: number;
}

interface RewardsActionPanelProps {
  cards: PortfolioCard[];
  onSelect: (selection: RewardsEntrySelection) => void;
  onAddCard?: () => void;
  launcherVariant?: "compact" | "empty";
}

interface CategoryChoice {
  target: RewardsEntryTarget;
  label: string;
  description: string;
  icon: LucideIcon;
  color: string;
  requiresCard?: boolean;
}

const CATEGORY_CHOICES: CategoryChoice[] = [
  {
    target: "bonus",
    label: "Add Bonuses",
    description: "Browse issuer references or enter approved terms manually.",
    icon: Gift,
    color: T.status.green,
    requiresCard: true,
  },
  {
    target: "offer",
    label: "Add Offers",
    description: "Browse verified offers or track one you activated manually.",
    icon: BadgePercent,
    color: T.status.purple,
  },
  {
    target: "incentive",
    label: "Add Incentives",
    description: "Browse issuer references or add confirmed details manually.",
    icon: Landmark,
    color: T.status.green,
    requiresCard: true,
  },
  {
    target: "points",
    label: "Add Points",
    description: "Add a loyalty program and its current balance manually.",
    icon: Wallet,
    color: T.accent.primary,
  },
];

export default function RewardsActionPanel({
  cards,
  onSelect,
  onAddCard,
  launcherVariant = "compact",
}: RewardsActionPanelProps) {
  const [open, setOpen] = useState(false);
  const hasCards = cards.length > 0;

  const choose = (choice: CategoryChoice) => {
    if (choice.requiresCard && !hasCards) return;
    setOpen(false);
    onSelect({ target: choice.target, onBack: () => setOpen(true) });
    haptic.selection();
  };

  return (
    <>
      {launcherVariant === "empty" ? (
        <EmptyStateActionRail>
          <EmptyStateActionButton
            data-rewards-action-launcher="true"
            aria-haspopup="dialog"
            aria-expanded={open}
            icon={<Plus size={14} strokeWidth={2.4} />}
            onClick={() => {
              setOpen(true);
              haptic.selection();
            }}
          >
            Add or Browse
          </EmptyStateActionButton>
          {!hasCards && onAddCard ? (
            <EmptyStateActionButton
              variant="secondary"
              withDivider
              icon={<CreditCard size={14} strokeWidth={2.2} />}
              onClick={() => {
                onAddCard();
                haptic.selection();
              }}
            >
              Add a Card
            </EmptyStateActionButton>
          ) : null}
        </EmptyStateActionRail>
      ) : (
        <button
          type="button"
          data-rewards-action-launcher="true"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => {
            setOpen(true);
            haptic.selection();
          }}
          style={launcherStyle}
        >
          <span aria-hidden="true" style={launcherIconStyle}>
            <Plus size={16} strokeWidth={2.4} />
          </span>
          <span style={{ minWidth: 0, display: "grid", gap: 2, textAlign: "left" }}>
            <strong style={{ color: T.text.primary, fontSize: 12.5, fontWeight: 950, lineHeight: 1.15 }}>
              Add or Browse
            </strong>
            <span style={{ color: T.text.secondary, fontSize: 10.5, fontWeight: 650, lineHeight: 1.25 }}>
              Bonuses, offers, points, and incentives
            </span>
          </span>
          <ChevronRight size={15} color={T.text.dim} aria-hidden="true" />
        </button>
      )}

      <RewardsEntrySheet
        open={open}
        onClose={() => setOpen(false)}
        eyebrow="Rewards Wallet"
        title="What Do You Want to Track?"
        description="Choose a category. Browse catalog matches with Pro, or add exact details manually with Free."
        accent={T.accent.primary}
        ariaLabel="Add or browse rewards"
        contentStyle={{ gap: 14 }}
      >
        {!hasCards ? (
          <div data-rewards-action-card-required="true" style={cardRequiredStyle}>
            <span aria-hidden="true" style={cardRequiredIconStyle}>
              <CreditCard size={16} />
            </span>
            <div style={{ minWidth: 0, display: "grid", gap: 3 }}>
              <strong style={{ color: T.text.primary, fontSize: 12, fontWeight: 900 }}>
                Add a card for matched rewards
              </strong>
              <span style={{ color: T.text.secondary, fontSize: 10.5, lineHeight: 1.4 }}>
                Offers and points are available now. Bonuses and incentives need a credit card.
              </span>
            </div>
            {onAddCard ? (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onAddCard();
                }}
                style={addCardButtonStyle}
              >
                Add Card
              </button>
            ) : null}
          </div>
        ) : null}

        <section style={{ display: "grid", gap: 9 }}>
          <div style={{ display: "grid", gap: 3 }}>
            <div style={groupEyebrowStyle}>Choose a Category</div>
            <div style={{ color: T.text.secondary, fontSize: 11, fontWeight: 650, lineHeight: 1.4 }}>
              Each category keeps manual entry and catalog browsing together; evidence status is shown in context.
            </div>
          </div>
          <div
            data-rewards-action-group="categories"
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
              gap: 8,
            }}
          >
            {CATEGORY_CHOICES.map((choice) => {
              const disabled = Boolean(choice.requiresCard && !hasCards);
              const Icon = choice.icon;
              return (
                <button
                  key={choice.target}
                  type="button"
                  data-rewards-category-choice={choice.target}
                  data-rewards-action-choice={`category:${choice.target}`}
                  disabled={disabled}
                  onClick={() => choose(choice)}
                  style={choiceButtonStyle(choice.color, disabled)}
                >
                  <span aria-hidden="true" style={choiceIconStyle(choice.color, disabled)}>
                    <Icon size={16} />
                  </span>
                  <span style={{ minWidth: 0, display: "grid", gap: 3, textAlign: "left" }}>
                    <strong style={{ color: disabled ? T.text.dim : T.text.primary, fontSize: 12, fontWeight: 900, lineHeight: 1.2 }}>
                      {choice.label}
                    </strong>
                    <span style={{ color: T.text.secondary, fontSize: 10.25, fontWeight: 600, lineHeight: 1.35 }}>
                      {disabled ? "Add a card first." : choice.description}
                    </span>
                  </span>
                  <ChevronRight size={14} color={disabled ? T.text.muted : T.text.dim} aria-hidden="true" />
                </button>
              );
            })}
          </div>
        </section>
      </RewardsEntrySheet>
    </>
  );
}

const launcherStyle: CSSProperties = {
  width: "100%",
  minHeight: 46,
  padding: "8px 10px",
  borderRadius: 11,
  border: `1px solid ${T.accent.primary}32`,
  background: `linear-gradient(135deg, ${T.accent.primary}12, ${T.status.green}08)`,
  boxShadow: "inset 0 1px 0 rgba(255,255,255,0.035)",
  display: "grid",
  gridTemplateColumns: "32px minmax(0, 1fr) auto",
  alignItems: "center",
  gap: 9,
  cursor: "pointer",
};

const launcherIconStyle: CSSProperties = {
  width: 32,
  height: 32,
  borderRadius: 10,
  display: "grid",
  placeItems: "center",
  color: T.accent.primary,
  border: `1px solid ${T.accent.primary}30`,
  background: `${T.accent.primary}12`,
};

const groupEyebrowStyle: CSSProperties = {
  color: T.text.dim,
  fontFamily: T.font.mono,
  fontSize: 9,
  fontWeight: 900,
  letterSpacing: "0.09em",
  textTransform: "uppercase",
};

function choiceButtonStyle(color: string, disabled: boolean): CSSProperties {
  return {
    width: "100%",
    minHeight: 76,
    padding: "11px 10px",
    borderRadius: 12,
    border: `1px solid ${disabled ? T.border.subtle : `${color}26`}`,
    background: disabled ? T.bg.surface : `${color}08`,
    color: T.text.primary,
    display: "grid",
    gridTemplateColumns: "32px minmax(0, 1fr) auto",
    alignItems: "center",
    gap: 9,
    cursor: disabled ? "not-allowed" : "pointer",
    opacity: disabled ? 0.62 : 1,
    textAlign: "left",
  };
}

function choiceIconStyle(color: string, disabled: boolean): CSSProperties {
  return {
    width: 32,
    height: 32,
    borderRadius: 10,
    display: "grid",
    placeItems: "center",
    color: disabled ? T.text.dim : color,
    border: `1px solid ${disabled ? T.border.subtle : `${color}2C`}`,
    background: disabled ? T.bg.card : `${color}10`,
  };
}

const cardRequiredStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "32px minmax(0, 1fr) auto",
  alignItems: "center",
  gap: 9,
  padding: 10,
  borderRadius: 12,
  border: `1px solid ${T.status.amber}30`,
  background: `${T.status.amber}0B`,
};

const cardRequiredIconStyle: CSSProperties = {
  width: 32,
  height: 32,
  borderRadius: 10,
  display: "grid",
  placeItems: "center",
  color: T.status.amber,
  border: `1px solid ${T.status.amber}2C`,
  background: `${T.status.amber}10`,
};

const addCardButtonStyle: CSSProperties = {
  minHeight: 32,
  padding: "0 10px",
  borderRadius: 8,
  border: `1px solid ${T.status.amber}38`,
  background: "transparent",
  color: T.status.amber,
  fontSize: 10.5,
  fontWeight: 900,
  cursor: "pointer",
  whiteSpace: "nowrap",
};
