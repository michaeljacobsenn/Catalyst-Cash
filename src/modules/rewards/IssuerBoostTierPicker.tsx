import { T } from "../constants.js";
import { useOptionalSettings, type SetFinancialConfig } from "../contexts/SettingsContext.js";
import { haptic } from "../haptics.js";
import { getIssuerBoostKeyForCard, sanitizeIssuerBoosts, type IssuerBoostKey, type IssuerBoostSelection } from "../issuerBoosts.js";
import type { CatalystCashConfig } from "../../types/index.js";

interface IssuerBoostTierPickerProps {
  issuer?: IssuerBoostKey | null;
  cardName?: string;
  institution?: string;
  compact?: boolean;
  financialConfig?: CatalystCashConfig;
  setFinancialConfig?: SetFinancialConfig;
}

const PROGRAMS: Record<IssuerBoostKey, {
  title: string;
  description: string;
  program: IssuerBoostSelection["program"];
  options: Array<{ tier: IssuerBoostSelection["tier"]; label: string; detail: string }>;
}> = {
  bank_of_america: {
    title: "Bank of America Preferred Rewards",
    description: "Legacy tiers for members whose credit-card benefit continues after the May 2026 program transition.",
    program: "bofa_preferred_rewards",
    options: [
      { tier: "gold", label: "Gold", detail: "+25%" },
      { tier: "platinum", label: "Platinum", detail: "+50%" },
      { tier: "platinum_honors", label: "Platinum Honors", detail: "+75%" },
    ],
  },
  us_bank: {
    title: "U.S. Bank Smartly",
    description: "Applies to the Smartly Visa on eligible purchases, up to $10,000 each billing cycle.",
    program: "us_bank_smartly",
    options: [
      { tier: "balance_10k", label: "$10k–$49,999", detail: "2.5% total" },
      { tier: "balance_50k", label: "$50k–$99,999", detail: "3% total" },
      { tier: "balance_100k", label: "$100k+", detail: "4% total" },
    ],
  },
};

export default function IssuerBoostTierPicker({ issuer = null, cardName = "", institution = "", compact = false, financialConfig: controlledConfig, setFinancialConfig: controlledSetter }: IssuerBoostTierPickerProps) {
  const settings = useOptionalSettings();
  const financialConfig = controlledConfig || settings?.financialConfig;
  const setFinancialConfig = controlledSetter || settings?.setFinancialConfig;
  const issuerBoosts = sanitizeIssuerBoosts(financialConfig?.issuerBoosts);
  const resolvedIssuer = issuer || getIssuerBoostKeyForCard(cardName, institution);
  const keys = resolvedIssuer ? [resolvedIssuer] : cardName || institution ? [] : (["bank_of_america", "us_bank"] as IssuerBoostKey[]);

  if (!financialConfig || !setFinancialConfig) return null;

  const selectTier = (issuerKey: IssuerBoostKey, selection: IssuerBoostSelection | null) => {
    haptic.selection();
    setFinancialConfig((previous) => {
      const nextBoosts = sanitizeIssuerBoosts(previous.issuerBoosts);
      if (selection) nextBoosts[issuerKey] = selection;
      else delete nextBoosts[issuerKey];
      return { ...previous, issuerBoosts: nextBoosts };
    });
  };

  return (
    <div data-issuer-boost-picker="true" style={{ display: "grid", gap: compact ? 10 : 14 }}>
      {keys.map((issuerKey) => {
        const program = PROGRAMS[issuerKey];
        const selected = issuerBoosts[issuerKey];
        return (
          <section
            key={issuerKey}
            style={{
              padding: compact ? "11px 0 0" : "14px 0 0",
              borderRadius: 0,
              border: "none",
              borderTop: `1px solid ${selected ? `${T.accent.primary}48` : T.border.subtle}`,
              borderBottom: `1px solid ${T.border.subtle}`,
              background: "transparent",
              overflow: "hidden",
            }}
          >
            <div style={{ padding: compact ? "0 10px" : "0 12px" }}>
              <div style={{ fontSize: compact ? 11.5 : 13, fontWeight: 850, color: T.text.primary }}>{program.title}</div>
              <div style={{ marginTop: 4, fontSize: compact ? 9.5 : 10.5, lineHeight: 1.45, color: T.text.secondary }}>{program.description}</div>
            </div>
            <div
              role="radiogroup"
              aria-label={`${program.title} relationship tier`}
              style={{
                display: "grid",
                gridTemplateColumns: compact ? "minmax(0, 1fr)" : "repeat(2, minmax(0, 1fr))",
                gap: 1,
                marginTop: 11,
                background: T.border.subtle,
                borderTop: `1px solid ${T.border.subtle}`,
              }}
            >
              <TierButton active={!selected} label="Off" detail="Default rate" onClick={() => selectTier(issuerKey, null)} />
              {program.options.map((option) => (
                <TierButton
                  key={option.tier}
                  active={selected?.program === program.program && selected.tier === option.tier}
                  label={option.label}
                  detail={option.detail}
                  onClick={() => selectTier(issuerKey, { program: program.program, tier: option.tier } as IssuerBoostSelection)}
                />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function TierButton({ active, label, detail, onClick }: { active: boolean; label: string; detail: string; onClick: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      aria-pressed={active}
      aria-label={`${label}, ${detail}`}
      onClick={onClick}
      style={{
        width: "100%",
        minWidth: 0,
        minHeight: 52,
        padding: "9px 12px",
        borderRadius: 0,
        border: "none",
        boxShadow: active ? `inset 3px 0 0 ${T.accent.primary}` : "none",
        background: active ? T.accent.primaryDim : T.bg.elevated,
        color: active ? T.accent.primary : T.text.secondary,
        cursor: "pointer",
        textAlign: "left",
      }}
    >
      <span style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", alignItems: "baseline", gap: 8, width: "100%", minWidth: 0 }}>
        <span style={{ minWidth: 0, fontSize: 10.5, fontWeight: 850, lineHeight: 1.25 }}>{label}</span>
        <span style={{ fontSize: 8.5, fontFamily: T.font.mono, lineHeight: 1.25, opacity: 0.86, whiteSpace: "nowrap" }}>{detail}</span>
      </span>
    </button>
  );
}
