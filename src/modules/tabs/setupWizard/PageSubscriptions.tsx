import type { Renewal } from "../../../types/index.js";
import { T } from "../../constants.js";
import { Plus } from "../../icons.js";
import { currencySymbol, NavRow, WIZ_SPACE, WizardActionContent, WizardChoiceTile, WizardSection, WizField, WizInput, WizRemovableRow } from "./primitives.js";

interface PageSubscriptionsProps {
  renewals: Renewal[];
  onRenewalsChange: (renewals: Renewal[]) => void;
  onNext: () => void;
  onBack: () => void;
  onSkip: () => void;
  currencyCode: string;
}

const quickPicks = [
  ["Netflix", 16],
  ["Spotify", 12],
  ["Apple iCloud", 3],
  ["Amazon Prime", 15],
  ["Disney+", 14],
  ["Hulu", 10],
  ["Max", 17],
  ["YouTube Premium", 14],
  ["Gym", 35],
  ["Cell Phone", 75],
  ["Insurance", 110],
  ["Internet", 70],
] as const;

function slug(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function monthlyRenewal(name: string, amount: number): Renewal {
  return {
    id: `setup-renewal-${slug(name)}`,
    name,
    amount,
    interval: 1,
    intervalUnit: "months",
    cadence: "monthly",
    category: "subscription",
    source: "onboarding",
    status: "active",
  };
}

function numericInput(value: string) {
  const parsed = Number(String(value || "").replace(/,/g, "."));
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
}

export function PageSubscriptions({ renewals, onRenewalsChange, onNext, onBack, onSkip, currencyCode }: PageSubscriptionsProps) {
  const currency = currencySymbol(currencyCode);
  const selectedIds = new Set(renewals.map((renewal) => renewal.id));

  const togglePick = (name: string, amount: number) => {
    const id = `setup-renewal-${slug(name)}`;
    if (selectedIds.has(id)) {
      onRenewalsChange(renewals.filter((renewal) => renewal.id !== id));
      return;
    }
    onRenewalsChange([...renewals, monthlyRenewal(name, amount)]);
  };

  const updateRenewal = (id: string | undefined, patch: Partial<Renewal>) => {
    onRenewalsChange(renewals.map((renewal) => (renewal.id === id ? { ...renewal, ...patch } : renewal)));
  };

  const addCustom = () => {
    const id = `setup-renewal-custom-${Date.now()}`;
    onRenewalsChange([...renewals, { ...monthlyRenewal("Custom subscription", 0), id }]);
  };

  return (
    <div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(132px, 1fr))", gap: 8, marginBottom: WIZ_SPACE.sectionGap }}>
        {quickPicks.map(([name, amount]) => {
          const id = `setup-renewal-${slug(name)}`;
          const active = selectedIds.has(id);
          return (
            <button
              type="button"
              key={name}
              className="wiz-tap"
              aria-pressed={active}
              onClick={() => togglePick(name, amount)}
              style={{
                minHeight: 0,
                minWidth: 0,
                padding: "10px 12px",
                borderRadius: 10,
                border: `1px solid ${active ? T.accent.primary : T.border.subtle}`,
                background: active ? T.accent.primaryDim : "transparent",
                color: T.text.primary,
                textAlign: "left",
                cursor: "pointer",
                fontFamily: T.font.sans,
                // The global button rule would center both lines into one row;
                // stack name over price, left-aligned and content-sized.
                display: "grid",
                alignContent: "center",
                justifyItems: "start",
                justifyContent: "start",
                gap: 3,
              }}
            >
              <div style={{ fontSize: 13, fontWeight: 850 }}>{name}</div>
              <div style={{ fontSize: 11, color: active ? T.accent.primary : T.text.dim }}>{currency}{amount}/mo</div>
            </button>
          );
        })}
      </div>

      {renewals.length > 0 ? (
        <WizardSection nested title="Selected Costs" style={{ marginBottom: 0 }}>
          <div
            role="list"
            aria-label="Selected Costs"
            style={{
              borderTop: `1px solid ${T.border.subtle}`,
              borderBottom: `1px solid ${T.border.subtle}`,
            }}
          >
            {renewals.map((renewal, index) => (
              <div
                key={renewal.id || renewal.name}
                role="listitem"
                style={{
                  padding: "14px 0",
                  ...(index < renewals.length - 1 ? { borderBottom: `1px solid ${T.border.subtle}` } : {}),
                }}
              >
                <WizRemovableRow
                  removeLabel={`Remove ${renewal.name || "recurring cost"}`}
                  onRemove={() => onRenewalsChange(renewals.filter((item) => item.id !== renewal.id))}
                  style={{ alignItems: "end" }}
                >
                  <div className="wiz-duo-fields">
                    <WizField label="Name">
                      <WizInput value={renewal.name || ""} onChange={(value) => updateRenewal(renewal.id, { name: value.slice(0, 56) })} placeholder="Subscription" />
                    </WizField>
                    <WizField label="Monthly">
                      <WizInput type="number" inputMode="decimal" value={renewal.amount || ""} onChange={(value) => updateRenewal(renewal.id, { amount: numericInput(value) })} placeholder="15" prefix={currency} />
                    </WizField>
                  </div>
                </WizRemovableRow>
              </div>
            ))}
          </div>
        </WizardSection>
      ) : null}

      <div style={{ marginTop: renewals.length > 0 ? 18 : 0, marginBottom: WIZ_SPACE.sectionGap }}>
        <WizardChoiceTile variant="action" onClick={addCustom}>
          <WizardActionContent
            icon={<Plus size={18} strokeWidth={2.3} />}
            title="Add Custom Recurring Cost"
            description="Enter any monthly bill or subscription."
            endLabel="Optional"
          />
        </WizardChoiceTile>
      </div>

      <NavRow onBack={onBack} onNext={onNext} onSkip={onSkip} />
    </div>
  );
}
