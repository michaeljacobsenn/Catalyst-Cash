import type { CSSProperties, Dispatch, ReactNode, SetStateAction } from "react";

import type { BankAccount, Card as PortfolioCard, Renewal } from "../../../types/index.js";

import { Mono } from "../../components.js";
import { Badge as UIBadge, Card as UICard } from "../../ui.js";
import { Plus, X, Zap } from "../../icons";
import { T } from "../../constants.js";
import { formatIsoDateMmDdYyyy } from "../../dateDisplay.js";
import { haptic } from "../../haptics.js";
import { resolveRenewalPaymentState } from "../../renewalPaymentSources.js";
import { fmt } from "../../utils.js";
import { clearDeletedRenewal } from "../../renewalTombstones.js";

import { buildNewRenewal } from "./helpers";

interface SubscriptionSuggestion {
  id: string;
  name: string;
  amount: number;
  interval: number;
  intervalUnit: string;
  cadence: string;
  category?: string;
  source?: string;
  chargedTo?: string;
  chargedToId?: string;
  chargedToType?: string;
  nextDue?: string;
  txDate: string;
  confidence: number;
  dismissalKey?: string;
}

interface DetectedSubscriptionsCardProps {
  detected: SubscriptionSuggestion[];
  cards: PortfolioCard[];
  bankAccounts: BankAccount[];
  setRenewals: Dispatch<SetStateAction<Renewal[]>>;
  dismissSuggestion: (id: string) => void;
}

interface CardProps {
  children?: ReactNode;
  animate?: boolean;
  variant?: string;
  style?: CSSProperties;
}

interface BadgeProps {
  children?: ReactNode;
  variant?: string;
  size?: string;
}

const Card = UICard as unknown as (props: CardProps) => ReactNode;
const Badge = UIBadge as unknown as (props: BadgeProps) => ReactNode;

export default function DetectedSubscriptionsCard({
  detected,
  cards,
  bankAccounts,
  setRenewals,
  dismissSuggestion,
}: DetectedSubscriptionsCardProps) {
  if (!detected.length) return null;

  return (
    <Card
      animate
      variant="glass"
      style={{
        marginBottom: 16,
        padding: 0,
        overflow: "hidden",
        border: `1px solid ${T.border.default}`,
        boxShadow: T.shadow.card
      }}
    >
      <div
        style={{
          padding: "12px 14px",
          background: T.bg.elevated,
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          borderBottom: `1px solid ${T.accent.primary}20`
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <Zap size={14} color={T.accent.primary} />
          <span style={{ fontSize: 13, fontWeight: 700, color: T.text.primary }}>
            Detected Subscriptions
          </span>
        </div>
        <Badge variant="accent" size="sm">{detected.length} found</Badge>
      </div>
      <div style={{ padding: "8px 14px" }}>
        {detected.map((sub, i) => (
          <div
            key={sub.id}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "12px 0",
              borderBottom: i === detected.length - 1 ? "none" : `1px solid ${T.border.subtle}`
            }}
          >
            <div>
              <div style={{ fontSize: 14, fontWeight: 600, color: T.text.primary }}>
                {sub.name}
              </div>
              <div style={{ fontSize: 12, color: T.text.dim, marginTop: 2 }}>
                Last seen {formatIsoDateMmDdYyyy(sub.txDate, sub.txDate)} · {sub.chargedTo}
              </div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <Mono size={14} weight={700} color={T.text.primary}>
                {fmt(sub.amount)}
              </Mono>
              <div style={{ display: "flex", gap: 4 }}>
                <button type="button"
                  aria-label={`Add detected subscription ${sub.name}`}
                  onClick={() => {
                    const paymentState = resolveRenewalPaymentState(sub, cards || [], bankAccounts || []);
                    const newItem = buildNewRenewal({
                      name: sub.name,
                      amount: String(sub.amount),
                      interval: sub.interval || 1,
                      intervalUnit: sub.intervalUnit || "months",
                      category: sub.category || "subs",
                      source: sub.source || "",
                      chargedTo: paymentState.chargedTo || sub.chargedTo || "",
                      chargedToId: paymentState.chargedToId || sub.chargedToId || "",
                      chargedToType: paymentState.chargedToType || sub.chargedToType || "",
                      nextDue: sub.nextDue || "",
                    }, paymentState.chargedTo || sub.chargedTo || "");
                    void clearDeletedRenewal(newItem);
                    setRenewals(prev => [...(prev || []), newItem]);
                    dismissSuggestion(sub.id);
                    haptic.success();
                  }}
                  style={{
                    background: T.accent.primary,
                    color: T.bg.base,
                    border: "none",
                    width: 28,
                    height: 28,
                    borderRadius: "50%",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "pointer"
                  }}
                >
                  <Plus size={16} />
                </button>
                <button type="button"
                  aria-label={`Dismiss detected subscription ${sub.name}`}
                  onClick={() => {
                    dismissSuggestion(sub.id);
                    haptic.light();
                  }}
                  style={{
                    background: T.bg.elevated,
                    color: T.text.dim,
                    border: `1px solid ${T.border.subtle}`,
                    width: 28,
                    height: 28,
                    borderRadius: "50%",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "pointer"
                  }}
                >
                  <X size={16} />
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}
