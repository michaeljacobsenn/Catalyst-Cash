import type { BigTicketItem, IncomeSource } from "../../../types/index.js";
import { T } from "../../constants.js";
import type { SetupWizardSpendingState, SetupWizardUpdate } from "../SetupWizard.js";
import { currencySymbol, displayNumberValue, NavRow, WizardCallout, WizardChoiceTile, WizardPageLead, WizardSection, WizField, WizFieldRow, WizFieldStack, WizInput, WizRemovableRow, WizToggle } from "./primitives.js";

interface PageWealthProps {
  spending: SetupWizardSpendingState;
  updateSpending: SetupWizardUpdate<SetupWizardSpendingState>;
  incomeSources: IncomeSource[];
  onIncomeSourcesChange: (sources: IncomeSource[]) => void;
  bigTicketItems: BigTicketItem[];
  currencyCode: string;
  onBigTicketItemsChange: (items: BigTicketItem[]) => void;
  onNext: () => void;
  onBack: () => void;
  onSkip: () => void;
}

function numericInput(value: string) {
  const parsed = Number(String(value || "").replace(/,/g, "."));
  return Number.isFinite(parsed) ? parsed : 0;
}

function newIncomeSource(): IncomeSource {
  return { id: `setup-income-${Date.now()}`, name: "Side income", amount: 0, frequency: "monthly", type: "side", nextDate: "" };
}

function newBigTicketItem(): BigTicketItem {
  return { name: "Big purchase", cost: 0, targetDate: "" };
}

export function PageWealth({
  spending,
  updateSpending,
  incomeSources,
  onIncomeSourcesChange,
  bigTicketItems,
  currencyCode,
  onBigTicketItemsChange,
  onNext,
  onBack,
  onSkip,
}: PageWealthProps) {
  const currency = currencySymbol(currencyCode);
  const updateSource = (index: number, patch: Partial<IncomeSource>) => {
    const next = [...incomeSources];
    next[index] = { ...next[index], ...patch } as IncomeSource;
    onIncomeSourcesChange(next);
  };
  const updatePurchase = (index: number, patch: Partial<BigTicketItem>) => {
    const next = [...bigTicketItems];
    next[index] = { ...next[index], ...patch } as BigTicketItem;
    onBigTicketItemsChange(next);
  };

  return (
    <div>
      <WizardCallout>
        <div style={{ fontSize: 12, fontWeight: 850, color: T.text.primary, marginBottom: 4 }}>Growth With Guardrails</div>
        <div style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.5 }}>
          Retirement targets, side income, and upcoming purchases help Catalyst balance compounding against cash safety.
        </div>
      </WizardCallout>

      <WizardPageLead title="What Long-Term Pieces Should Catalyst Track?">
        Add only the targets that matter now. Plaid can still fill investment balances later.
      </WizardPageLead>

      <WizardSection nested title="Retirement Tracking" description="Use manual targets for accounts you want Catalyst to remember outside Plaid.">
        <WizFieldStack>
        <WizToggle label="Manually Track Roth IRA" sub="Leave off if you will track this through Plaid" checked={spending.trackRothContributions} onChange={(value) => updateSpending("trackRothContributions", value)} />
        {spending.trackRothContributions ? (
          <WizField label="Roth annual limit">
            <WizInput type="number" inputMode="decimal" value={displayNumberValue(spending.rothAnnualLimit)} onChange={(value) => updateSpending("rothAnnualLimit", value)} placeholder="7000" prefix={currency} />
          </WizField>
        ) : null}

        <WizToggle label="Manually Track 401k" sub="Use for employer-match planning when it is not linked" checked={spending.track401k} onChange={(value) => updateSpending("track401k", value)} />
        {spending.track401k ? (
          <>
            <WizField label="401k annual limit">
              <WizInput type="number" inputMode="decimal" value={displayNumberValue(spending.k401AnnualLimit)} onChange={(value) => updateSpending("k401AnnualLimit", value)} placeholder="23000" prefix={currency} />
            </WizField>
            <WizFieldRow>
              <WizField label="Employer match">
                <WizInput type="number" inputMode="decimal" value={displayNumberValue(spending.k401EmployerMatchPct)} onChange={(value) => updateSpending("k401EmployerMatchPct", value)} placeholder="100" suffix="%" />
              </WizField>
              <WizField label="Match ceiling">
                <WizInput type="number" inputMode="decimal" value={displayNumberValue(spending.k401EmployerMatchLimit)} onChange={(value) => updateSpending("k401EmployerMatchLimit", value)} placeholder="5" suffix="%" />
              </WizField>
            </WizFieldRow>
          </>
        ) : null}

        <WizToggle label="Manually Track HSA" sub="Triple tax-advantaged health savings" checked={spending.trackHSA} onChange={(value) => updateSpending("trackHSA", value)} />
        <WizToggle label="Manually Track Crypto" sub="Monitor digital assets" checked={spending.trackCrypto} onChange={(value) => updateSpending("trackCrypto", value)} />
        </WizFieldStack>
      </WizardSection>

      <WizardSection nested title="Side Income" description="Optional. Add income that should appear in AskAI context.">
        <WizFieldStack style={{ gap: 20 }}>
          {incomeSources.map((source, index) => (
            <WizRemovableRow
              key={source.id || index}
              removeLabel={`Remove ${source.name || "side income"}`}
              onRemove={() => onIncomeSourcesChange(incomeSources.filter((_, rowIndex) => rowIndex !== index))}
            >
              <div className="wiz-duo-fields">
                <WizField label="Name">
                  <WizInput value={source.name || ""} onChange={(value) => updateSource(index, { name: value.slice(0, 44) })} placeholder="Freelance" />
                </WizField>
                <WizField label="Monthly">
                  <WizInput type="number" inputMode="decimal" value={source.amount || ""} onChange={(value) => updateSource(index, { amount: numericInput(value), frequency: "monthly" })} placeholder="400" prefix={currency} />
                </WizField>
              </div>
            </WizRemovableRow>
          ))}
        <WizardChoiceTile variant="action" onClick={() => onIncomeSourcesChange([...incomeSources, newIncomeSource()])} style={{ justifyContent: "space-between" }}>
          <span>Add Side Income</span>
          <span style={{ color: T.text.dim, fontSize: 11 }}>Optional</span>
        </WizardChoiceTile>
        </WizFieldStack>
      </WizardSection>

      <WizardSection nested title="Big Upcoming Purchases" description="Optional. Helps Catalyst avoid overcommitting surplus.">
        <WizFieldStack style={{ gap: 20 }}>
          {bigTicketItems.map((item, index) => (
            // Index keys: BigTicketItem has no id, and keying on the name would
            // remount the row (dropping focus) on every keystroke in Purchase.
            <WizRemovableRow
              key={index}
              removeLabel={`Remove ${item.name || "big purchase"}`}
              onRemove={() => onBigTicketItemsChange(bigTicketItems.filter((_, rowIndex) => rowIndex !== index))}
            >
              <div className="wiz-trio-fields" style={{ "--wiz-trio-last": "148px" } as React.CSSProperties}>
                <div className="wiz-field-span" style={{ minWidth: 0 }}>
                  <WizField label="Purchase">
                    <WizInput value={item.name || ""} onChange={(value) => updatePurchase(index, { name: value.slice(0, 44) })} placeholder="Car repair" />
                  </WizField>
                </div>
                <WizField label="Cost">
                  <WizInput type="number" inputMode="decimal" value={item.cost || ""} onChange={(value) => updatePurchase(index, { cost: numericInput(value) })} placeholder="1200" prefix={currency} />
                </WizField>
                <WizField label="Target date">
                  <WizInput type="date" value={item.targetDate || ""} onChange={(value) => updatePurchase(index, { targetDate: value })} />
                </WizField>
              </div>
            </WizRemovableRow>
          ))}
        <WizardChoiceTile variant="action" onClick={() => onBigTicketItemsChange([...bigTicketItems, newBigTicketItem()])} style={{ justifyContent: "space-between" }}>
          <span>Add Big Purchase</span>
          <span style={{ color: T.text.dim, fontSize: 11 }}>Optional</span>
        </WizardChoiceTile>
        </WizFieldStack>
      </WizardSection>

      <NavRow onBack={onBack} onNext={onNext} onSkip={onSkip} />
    </div>
  );
}
