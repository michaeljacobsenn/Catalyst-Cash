import type { CustomValuations } from "../../../types/index.js";
import { Button } from "../../components/Button.js";
import BrandMark from "../../components/BrandMark.js";
import { T } from "../../constants.js";
import { CalendarClock, Edit3, Trash2 } from "../../icons";
import {
  getLoyaltyProgramDaysUntilRisk,
  getLoyaltyProgramDisplayBalance,
  getLoyaltyProgramEstimatedPoints,
  getLoyaltyProgramEstimatedValue,
  type LoyaltyProgram,
  type LoyaltyProgramType,
} from "../../loyaltyPrograms.js";
import { PRIVATE_CURRENCY_MASK, PRIVATE_NUMBER_MASK } from "../../privacyDisplay.js";
import { rewardsCompactListStyle, rewardsCompactRecordStyle } from "../rewardsCompactRecords.js";

interface LoyaltyProgramRowsProps {
  programs: LoyaltyProgram[];
  customValuations: CustomValuations;
  privacyMode: boolean;
  quickEditId: string | null;
  quickBalance: string;
  onQuickBalanceChange: (value: string) => void;
  onSaveQuickBalance: (program: LoyaltyProgram) => void;
  onCancelQuickBalance: () => void;
  onBeginQuickBalance: (program: LoyaltyProgram) => void;
  onRefreshEstimate: (program: LoyaltyProgram) => void;
  onEdit: (program: LoyaltyProgram) => void;
  onDelete: (program: LoyaltyProgram) => void;
}

const fieldStyle = { width: "100%", minHeight: 42, padding: "9px 10px", borderRadius: T.radius.sm, border: `1px solid ${T.border.subtle}`, background: T.bg.card, color: T.text.primary, fontSize: 13 } as const;
const quickSaveActionStyle = { minHeight: T.buttonHeight.sm, padding: "0 5px", borderRadius: 0, borderBottom: `1px solid ${T.status.green}66`, color: T.status.green } as const;
const quickCancelActionStyle = { minHeight: T.buttonHeight.sm, padding: "0 5px", borderRadius: 0, color: T.text.secondary } as const;
const rowActionStyle = { minHeight: 26, padding: "0 2px", borderRadius: 0, fontSize: 10.5, lineHeight: 1 } as const;
const rowStyle = { ...rewardsCompactRecordStyle, gridTemplateColumns: "minmax(0, 1fr) auto", alignItems: "center", columnGap: 8, rowGap: 6 } as const;
const identityStyle = { minWidth: 0, display: "flex", alignItems: "center", gap: 8 } as const;
const valueStyle = { minWidth: 0, textAlign: "right", alignSelf: "center" } as const;
const riskStyle = { minWidth: 0, display: "flex", alignItems: "center", gap: 5, fontSize: 10.5, lineHeight: 1.25 } as const;
const actionsStyle = { display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 6 } as const;

const PROGRAM_BRANDS: Record<string, { identifier: string; domain: string }> = {
  "marriott-bonvoy": { identifier: "marriott", domain: "marriott.com" },
  "hilton-honors": { identifier: "hilton", domain: "hilton.com" },
  "world-of-hyatt": { identifier: "hyatt", domain: "hyatt.com" },
  "ihg-one-rewards": { identifier: "ihg", domain: "ihg.com" },
  "american-aadvantage": { identifier: "american airlines", domain: "aa.com" },
  "delta-skymiles": { identifier: "delta", domain: "delta.com" },
  "united-mileageplus": { identifier: "united", domain: "united.com" },
  "southwest-rapid-rewards": { identifier: "southwest", domain: "southwest.com" },
  "jetblue-trueblue": { identifier: "jetblue", domain: "jetblue.com" },
  "alaska-mileage-plan": { identifier: "alaska airlines", domain: "alaskaair.com" },
  "national-emerald-club": { identifier: "national", domain: "nationalcar.com" },
  "hertz-gold-plus-rewards": { identifier: "hertz", domain: "hertz.com" },
  "chase-ultimate-rewards": { identifier: "chase", domain: "chase.com" },
  "amex-membership-rewards": { identifier: "american express", domain: "americanexpress.com" },
  "capital-one-miles": { identifier: "capital one", domain: "capitalone.com" },
  "citi-thankyou-points": { identifier: "citi", domain: "citi.com" },
  "bilt-points": { identifier: "bilt", domain: "biltrewards.com" },
  "wells-fargo-rewards": { identifier: "wells fargo", domain: "wellsfargo.com" },
};

const formatPoints = (value: number) => new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(value);
const formatEstimate = (value: number) => value.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const privatePoints = (value: number, privacyMode: boolean) => privacyMode ? PRIVATE_NUMBER_MASK : formatPoints(value);
const privateEstimate = (value: number, privacyMode: boolean) => privacyMode ? PRIVATE_CURRENCY_MASK : formatEstimate(value);
const programType = (type: LoyaltyProgramType) => type === "bank" ? "Card rewards" : `${type.charAt(0).toUpperCase()}${type.slice(1)}`;
const riskLabel = (program: LoyaltyProgram) => {
  const days = getLoyaltyProgramDaysUntilRisk(program);
  if (days == null) return "No expiration risk set";
  if (days < 0) return `${Math.abs(days)} days past risk date`;
  if (days === 0) return "Risk date is today";
  return `${days} days until ${program.expirationMode === "inactivity" ? "inactivity window" : "expiration"}`;
};

export default function LoyaltyProgramRows({ programs, customValuations, privacyMode, quickEditId, quickBalance, onQuickBalanceChange, onSaveQuickBalance, onCancelQuickBalance, onBeginQuickBalance, onRefreshEstimate, onEdit, onDelete }: LoyaltyProgramRowsProps) {
  return (
    <div data-rewards-list="loyalty-programs" style={rewardsCompactListStyle}>
      {programs.map((program) => {
        const estimate = getLoyaltyProgramEstimatedValue(program, customValuations);
        const estimatedPoints = getLoyaltyProgramEstimatedPoints(program);
        const displayBalance = getLoyaltyProgramDisplayBalance(program);
        const days = getLoyaltyProgramDaysUntilRisk(program);
        const brand = program.catalogId ? PROGRAM_BRANDS[program.catalogId] : null;
        return (
          <div key={program.id} data-loyalty-program-row={program.id} style={rowStyle}>
            <div style={identityStyle}>
              <BrandMark identifier={brand?.identifier || program.name} domain={brand?.domain} kind="merchant" size="sm" fallback={program.name} imageFit="contain" imagePadding={2} style={{ width: 32, height: 32, minWidth: 32, minHeight: 32, borderRadius: 9, border: `1px solid ${T.border.subtle}`, background: T.bg.surface, boxShadow: "none" }} />
              <div style={{ minWidth: 0 }}>
                <div style={{ color: T.text.primary, fontSize: 14, fontWeight: 900 }}>{program.name}</div>
                <div style={{ color: T.text.secondary, fontSize: 11, marginTop: 1 }}>{programType(program.type)}{program.eliteTier ? ` · ${program.eliteTier}` : ""}</div>
              </div>
            </div>
            <div style={valueStyle}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 5 }}>
                <span style={{ color: T.text.primary, fontSize: 15, fontWeight: 950 }}>{privatePoints(displayBalance, privacyMode)} pts</span>
                {program.cardEstimate && <span style={{ padding: "2px 5px", borderRadius: 999, border: `1px solid ${T.status.amber}55`, color: T.status.amber, fontSize: 8.5, fontWeight: 900 }}>Estimated</span>}
              </div>
              <div style={{ color: T.text.secondary, fontSize: 10.5, marginTop: 1 }}>
                {program.cardEstimate ? `${privatePoints(program.balance, privacyMode)} official + ${privatePoints(estimatedPoints, privacyMode)} est. · ${program.cardEstimate.countedTransactionCount} purchases${program.cardEstimate.excludedTransactionCount ? ` · ${program.cardEstimate.excludedTransactionCount} not counted` : ""}` : estimate.hasEstimate ? `Est. ${privateEstimate(estimate.value, privacyMode)} · ${privacyMode ? "••" : estimate.centsPerPoint}¢/pt` : "Estimate unavailable"}
              </div>
            </div>
            {quickEditId === program.id ? (
              <form data-loyalty-quick-balance="true" onSubmit={(event) => { event.preventDefault(); onSaveQuickBalance(program); }} style={{ gridColumn: "1 / -1", display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto auto", alignItems: "center", gap: 6 }}>
                <div style={{ gridColumn: "1 / -1", color: T.text.secondary, fontSize: 10.5 }}>This replaces the prior estimate and restarts tracking after today.</div>
                <input autoFocus aria-label={`New ${program.name} official balance`} inputMode="decimal" value={quickBalance} onChange={(event) => onQuickBalanceChange(event.target.value)} style={{ ...fieldStyle, fontFamily: T.font.mono, fontVariantNumeric: "tabular-nums" }} />
                <Button type="submit" size="small" variant="tertiary" style={quickSaveActionStyle} aria-label={`Save ${program.name} official balance`}>Save</Button>
                <Button type="button" size="small" variant="tertiary" style={quickCancelActionStyle} onClick={onCancelQuickBalance}>Cancel</Button>
              </form>
            ) : <>
              <div data-loyalty-row-risk="true" style={{ ...riskStyle, color: days != null && days <= 30 ? T.status.amber : T.text.secondary }}><CalendarClock size={12} /> <span>{riskLabel(program)}</span></div>
              <div data-loyalty-row-actions="true" style={actionsStyle}>
                {program.cardEstimate?.enabled && <Button size="small" variant="tertiary" style={{ ...rowActionStyle, color: T.status.amber }} onClick={() => onRefreshEstimate(program)} aria-label={`Update ${program.name} estimate`}>Estimate</Button>}
                <Button size="small" variant="tertiary" style={{ ...rowActionStyle, color: T.text.primary }} onClick={() => onBeginQuickBalance(program)} aria-label={`Set official ${program.name} balance`}>Official</Button>
                <Button size="small" variant="tertiary" style={rowActionStyle} icon={<Edit3 size={12} />} onClick={() => onEdit(program)}>Details</Button>
                <Button size="small" variant="tertiary" style={rowActionStyle} icon={<Trash2 size={12} />} onClick={() => onDelete(program)}>Delete</Button>
              </div>
            </>}
          </div>
        );
      })}
    </div>
  );
}
