import { useEffect, useState, type ReactNode } from "react";
import type { HousingType, IncomeType, Payday, PayFrequency, PaycheckDepositAccount } from "../../../types/index.js";
import { T } from "../../constants.js";
import { CURRENCIES } from "../../currency.js";
import { Settings2, UserCircle } from "../../icons.js";
import {
  type SetupWizardCombinedData,
  type SetupWizardUpdate,
} from "./state.js";
import { createInitialValueOrigins, type SetupValueOrigin, type SetupValueOrigins } from "./setupDefaults.js";
import {
  currencySymbol,
  displayNumberValue,
  NavRow,
  WizardActionContent,
  WizardCallout,
  WizardChoiceTile,
  WizardSection,
  WizField,
  WizFieldRow,
  WizFieldStack,
  WizInput,
  WizSelect,
  WizToggle,
} from "./primitives.js";
import { US_STATES } from "./shared.js";

interface PagePassSharedProps {
  data: SetupWizardCombinedData;
  onChange: SetupWizardUpdate<SetupWizardCombinedData>;
  onNext: () => void;
  onBack: () => void;
  nextLabel?: string;
  quickStart?: boolean;
  valueOrigins?: SetupValueOrigins;
}

function SetupDisclosureAction({
  onClick,
  expanded,
  icon,
  title,
  description,
  endLabel,
}: {
  onClick: () => void;
  expanded: boolean;
  icon: ReactNode;
  title: string;
  description: string;
  endLabel: string;
}) {
  return (
    <button
      type="button"
      className="wiz-tap"
      aria-expanded={expanded}
      onClick={onClick}
      style={{
        width: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "flex-start",
        gap: 12,
        minHeight: 58,
        padding: "11px 14px",
        background: T.bg.card,
        border: `1px solid ${T.border.default}`,
        borderRadius: T.radius.md,
        boxShadow: T.shadow.sm,
        color: T.text.primary,
        cursor: "pointer",
        fontFamily: T.font.sans,
        textAlign: "left",
        boxSizing: "border-box",
      }}
    >
      <WizardActionContent icon={icon} title={title} description={description} endLabel={endLabel} />
    </button>
  );
}

function strongestOrigin(origins: Array<SetupValueOrigin | undefined>): SetupValueOrigin {
  if (origins.includes("user")) return "user";
  if (origins.includes("restored")) return "restored";
  if (origins.includes("contextual")) return "contextual";
  if (origins.includes("device")) return "device";
  return "recommended";
}

export function PagePass1({
  data,
  onChange,
  onNext,
  onBack,
  nextLabel,
  quickStart = false,
  valueOrigins = createInitialValueOrigins(),
}: PagePassSharedProps) {
  // Hydrated configs store an unset bonus as "0"; only a real amount should auto-expand the disclosure.
  const [showUnevenPaycheck, setShowUnevenPaycheck] = useState(Number(data.paycheckFirstOfMonth) > 0);
  const isAdvancedIncomeType = data.incomeType === "hourly" || data.incomeType === "variable" || data.incomeType === "commission";
  const hasHouseholdContext = Boolean(
    String(data.preferredName || "").trim() ||
    data.stateCode ||
    data.birthYear ||
    Number(data.dependents) > 0 ||
    Boolean(data.filingStatus) ||
    Number(data.taxBracketPercent) > 0 ||
    data.isContractor ||
    data.housingType ||
    Number(data.monthlyRent) > 0 ||
    Number(data.mortgagePayment) > 0
  );
  const [showHouseholdContext, setShowHouseholdContext] = useState(hasHouseholdContext);
  const hasAdvancedIncomeConfiguration = isAdvancedIncomeType ||
    data.paycheckDepositAccount === "savings" ||
    Number(data.paycheckFirstOfMonth) > 0;
  const [showAdvancedIncome, setShowAdvancedIncome] = useState(
    hasAdvancedIncomeConfiguration
  );
  const showSavedIncomeSummary = !showAdvancedIncome && hasAdvancedIncomeConfiguration;
  const incomeSummaryLabel = data.incomeType === "hourly"
    ? "Hourly Pay"
    : data.incomeType === "commission"
      ? "Commission Pay"
      : data.incomeType === "variable"
        ? "Variable Pay"
        : Number(data.paycheckFirstOfMonth) > 0
          ? "Salary With Bonus"
          : "Steady Paycheck";
  const incomeDepositLabel = data.paycheckDepositAccount === "savings" ? "Savings" : "Checking";
  const savedIncomeSummary = `${incomeSummaryLabel} → ${incomeDepositLabel}`;
  const incomeSetupOrigin = strongestOrigin([valueOrigins.incomeType, valueOrigins.paycheckDepositAccount]);
  const planningDefaultLabel = incomeSetupOrigin === "user"
    ? "Your Income Setup"
    : incomeSetupOrigin === "restored"
      ? "Restored From This Device"
      : "Recommended Starting Point";
  const incomeActionDescription = hasAdvancedIncomeConfiguration
    ? `${savedIncomeSummary}. Saved and editable.`
    : `${planningDefaultLabel}: steady paycheck to checking. No amount is guessed.`;
  const householdSummary = [
    data.preferredName ? "Name" : "",
    data.stateCode || "",
    data.filingStatus === "married_filing_jointly"
      ? "Married Filing Jointly"
      : data.filingStatus === "single"
        ? "Single"
        : "",
    Number(data.taxBracketPercent) > 0 ? `${data.taxBracketPercent}% Tax Bracket` : "",
    data.isContractor ? "1099 Income" : "",
    data.housingType === "rent" ? "Renter" : data.housingType === "own" ? "Homeowner" : "",
  ].filter(Boolean).join(" · ");
  const currencyHint = valueOrigins.currencyCode === "user"
    ? "Selected by you"
    : valueOrigins.currencyCode === "restored"
      ? "Restored from this device"
      : "Suggested from your device locale. USD is the fallback.";
  const payFrequencyHint = valueOrigins.payFrequency === "user"
    ? "Your selected pay cadence"
    : valueOrigins.payFrequency === "restored"
      ? "Restored from this device"
      : "Recommended starting cadence";
  const currency = currencySymbol(data.currencyCode);
  const paycheckOrdinalOptions = Array.from(
    { length: data.payFrequency === "weekly" ? 4 : data.payFrequency === "monthly" ? 1 : 2 },
    (_, index) => {
      const n = index + 1;
      const suffix = n === 1 ? "st" : n === 2 ? "nd" : n === 3 ? "rd" : "th";
      return { value: String(n), label: `${n}${suffix} paycheck` };
    }
  );

  useEffect(() => {
    if (Number(data.paycheckFirstOfMonth) > 0) setShowUnevenPaycheck(true);
  }, [data.paycheckFirstOfMonth]);

  return (
    <div>
      <WizardSection
        nested
        title="Income and Spending"
        description="Add the few numbers Catalyst needs for a reliable first audit."
      >
        <WizFieldStack style={{ gap: 12 }}>
          <WizFieldRow>
            <WizField label="Currency" hint={currencyHint}>
              <WizSelect
                value={data.currencyCode || "USD"}
                onChange={v => onChange("currencyCode", v)}
                options={CURRENCIES.map(c => ({ value: c.code, label: c.label || `${c.code} (${c.symbol})` }))}
              />
            </WizField>
            <WizField label="Pay Frequency" hint={payFrequencyHint}>
              <WizSelect
                value={data.payFrequency}
                onChange={v => onChange("payFrequency", v as PayFrequency)}
                options={[
                  { value: "weekly", label: "Weekly" },
                  { value: "bi-weekly", label: "Bi-Weekly (every 2 weeks)" },
                  { value: "semi-monthly", label: "Semi-Monthly (1st & 15th)" },
                  { value: "monthly", label: "Monthly" },
                ]}
              />
            </WizField>
          </WizFieldRow>

          <WizFieldRow>
            <WizField label="Payday" hint="Typical day of arrival">
              <WizSelect
                value={data.payday}
                onChange={v => onChange("payday", v as Payday)}
                options={["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]}
              />
            </WizField>
            {showAdvancedIncome || showSavedIncomeSummary ? (
              <WizField label="Deposit Into" hint="Where the funds land">
                <WizSelect
                  value={data.paycheckDepositAccount}
                  onChange={v => onChange("paycheckDepositAccount", v as PaycheckDepositAccount)}
                  options={[
                    { value: "checking", label: "Checking" },
                    { value: "savings", label: "Vault/Savings" },
                  ]}
                />
              </WizField>
            ) : (
              <WizField label="Typical Paycheck" hint="Net take-home for a normal paycheck">
                <WizInput
                  type="number"
                  inputMode="decimal"
                  pattern="[0-9]*[.,]?[0-9]*"
                  value={displayNumberValue(data.paycheckStandard)}
                  onChange={v => onChange("paycheckStandard", v)}
                  placeholder="2400"
                  prefix={currency}
                />
              </WizField>
            )}
          </WizFieldRow>
        </WizFieldStack>
      </WizardSection>

      <WizardSection
        nested
        title="Weekly Spending"
        description="Set a realistic weekly limit for groceries, dining, gas, and everyday needs."
      >
        <WizField label="Weekly Spend Allowance" hint="Exclude rent, debt minimums, and subscriptions.">
          <WizInput
            type="number"
            inputMode="decimal"
            pattern="[0-9]*[.,]?[0-9]*"
            value={displayNumberValue(data.weeklySpendAllowance)}
            onChange={v => onChange("weeklySpendAllowance", v)}
            placeholder="300"
            prefix={currency}
            suffix="/wk"
          />
        </WizField>
      </WizardSection>

      <WizardSection
        nested
        title="Optional Details"
        description="Add only the context that improves your first audit."
      >
        <WizFieldStack style={{ gap: 12 }}>
          <SetupDisclosureAction
            expanded={showAdvancedIncome}
            onClick={() => setShowAdvancedIncome((current) => !current)}
            icon={<Settings2 size={18} strokeWidth={2.2} />}
            title="Customize Income Details"
            description={incomeActionDescription}
            endLabel={hasAdvancedIncomeConfiguration ? "Saved" : "Optional"}
          />

          {showAdvancedIncome ? (
            <div style={{ padding: "4px 0 8px" }}>
              <WizFieldStack style={{ gap: 12 }}>
                <WizField label="Income Type" hint="Determines how Catalyst reads your pay pattern">
                  <WizSelect
                    value={data.incomeType || "salary"}
                    onChange={v => onChange("incomeType", v as IncomeType)}
                    options={[
                      { value: "salary", label: "Salary (Consistent Paychecks)" },
                      { value: "hourly", label: "Hourly Wage" },
                      { value: "commission", label: "Commission Sales" },
                      { value: "variable", label: "Variable (Gig, Tips, Irregular)" },
                    ]}
                  />
                </WizField>

                {(!data.incomeType || data.incomeType === "salary") ? (
                  <>
                    <WizField label="Standard Paycheck" hint="Exact net take-home pay per check">
                      <WizInput
                        type="number"
                        inputMode="decimal"
                        pattern="[0-9]*[.,]?[0-9]*"
                        value={displayNumberValue(data.paycheckStandard)}
                        onChange={v => onChange("paycheckStandard", v)}
                        placeholder="2400"
                        prefix={currency}
                      />
                    </WizField>
                    <WizardChoiceTile
                      variant="action"
                      onClick={() => setShowUnevenPaycheck((current) => !current)}
                      style={{ justifyContent: "space-between" }}
                    >
                      <span>Bonus Paycheck?</span>
                      <span style={{ color: T.text.dim, fontSize: 11 }}>
                        {showUnevenPaycheck ? "Hide" : "Add Optional Total"}
                      </span>
                    </WizardChoiceTile>
                    {showUnevenPaycheck ? (
                      <WizFieldRow>
                        <WizField label="Bonus Paycheck Total" hint="Full amount for a predictable bonus check">
                          <WizInput
                            type="number"
                            inputMode="decimal"
                            pattern="[0-9]*[.,]?[0-9]*"
                            value={displayNumberValue(data.paycheckFirstOfMonth)}
                            onChange={v => onChange("paycheckFirstOfMonth", v)}
                            placeholder="Leave blank if same as above"
                            prefix={currency}
                          />
                        </WizField>
                        <WizField label="Which Paycheck">
                          <WizSelect
                            value={data.differentPaycheckOrdinal || "1"}
                            onChange={v => onChange("differentPaycheckOrdinal", v)}
                            options={paycheckOrdinalOptions}
                          />
                        </WizField>
                      </WizFieldRow>
                    ) : null}
                  </>
                ) : null}

                {data.incomeType === "hourly" ? (
                  <>
                    <WizField label="Net Hourly Rate" hint="Approximate hourly take-home pay after taxes">
                      <WizInput
                        type="number"
                        inputMode="decimal"
                        pattern="[0-9]*[.,]?[0-9]*"
                        value={displayNumberValue(data.hourlyRateNet)}
                        onChange={v => onChange("hourlyRateNet", v)}
                        placeholder="24.50"
                        prefix={currency}
                      />
                    </WizField>
                    <WizField label="Typical Hours per Paycheck" hint={`Hours usually worked per ${data.payFrequency || "pay period"}`}>
                      <WizInput
                        type="number"
                        inputMode="decimal"
                        pattern="[0-9]*[.,]?[0-9]*"
                        value={displayNumberValue(data.typicalHours)}
                        onChange={v => onChange("typicalHours", v)}
                        placeholder="80"
                        suffix="hrs"
                      />
                    </WizField>
                    <WizardChoiceTile
                      variant="action"
                      onClick={() => setShowUnevenPaycheck((current) => !current)}
                      style={{ justifyContent: "space-between" }}
                    >
                      <span>Monthly Bonus Check?</span>
                      <span style={{ color: T.text.dim, fontSize: 11 }}>{showUnevenPaycheck ? "Hide" : "Add Optional Total"}</span>
                    </WizardChoiceTile>
                    {showUnevenPaycheck ? (
                      <WizFieldRow>
                        <WizField label="Bonus Check Total" hint="Use only predictable monthly bonus checks">
                          <WizInput
                            type="number"
                            inputMode="decimal"
                            pattern="[0-9]*[.,]?[0-9]*"
                            value={displayNumberValue(data.paycheckFirstOfMonth)}
                            onChange={v => onChange("paycheckFirstOfMonth", v)}
                            placeholder="500"
                            prefix={currency}
                          />
                        </WizField>
                        <WizField label="Typical Timing">
                          <WizSelect
                            value={data.differentPaycheckOrdinal || "1"}
                            onChange={v => onChange("differentPaycheckOrdinal", v)}
                            options={paycheckOrdinalOptions}
                          />
                        </WizField>
                      </WizFieldRow>
                    ) : null}
                  </>
                ) : null}

                {data.incomeType === "variable" || data.incomeType === "commission" ? (
                  <>
                    <WizFieldRow>
                      {data.incomeType === "commission" ? (
                        <WizField label="Base Paycheck" hint="Guaranteed net draw, base, or salary per check">
                          <WizInput
                            type="number"
                            inputMode="decimal"
                            pattern="[0-9]*[.,]?[0-9]*"
                            value={displayNumberValue(data.commissionBasePaycheck)}
                            onChange={v => onChange("commissionBasePaycheck", v)}
                            placeholder="800"
                            prefix={currency}
                          />
                        </WizField>
                      ) : null}
                      <WizField
                        label={data.incomeType === "commission" ? "Commission Floor" : "Average Paycheck"}
                        hint={data.incomeType === "commission" ? "Reliable net commission you can plan around" : "Conservative net pay per check"}
                      >
                        <WizInput
                          type="number"
                          inputMode="decimal"
                          pattern="[0-9]*[.,]?[0-9]*"
                          value={displayNumberValue(data.averagePaycheck)}
                          onChange={v => onChange("averagePaycheck", v)}
                          placeholder="1500"
                          prefix={currency}
                        />
                      </WizField>
                    </WizFieldRow>
                    {data.incomeType === "commission" ? (
                      <WizardCallout>
                        Catalyst plans from base plus floor. Strong months become acceleration money after the buffer clears.
                      </WizardCallout>
                    ) : null}
                    <WizardChoiceTile
                      variant="action"
                      onClick={() => setShowUnevenPaycheck((current) => !current)}
                      style={{ justifyContent: "space-between" }}
                    >
                      <span>Monthly Bonus Check?</span>
                      <span style={{ color: T.text.dim, fontSize: 11 }}>{showUnevenPaycheck ? "Hide" : "Add Optional Total"}</span>
                    </WizardChoiceTile>
                    {showUnevenPaycheck ? (
                      <WizFieldRow>
                        <WizField label="Bonus Paycheck Total" hint="Use only predictable monthly bonus checks">
                          <WizInput
                            type="number"
                            inputMode="decimal"
                            pattern="[0-9]*[.,]?[0-9]*"
                            value={displayNumberValue(data.paycheckFirstOfMonth)}
                            onChange={v => onChange("paycheckFirstOfMonth", v)}
                            placeholder="1000"
                            prefix={currency}
                          />
                        </WizField>
                        <WizField label="Which Paycheck">
                          <WizSelect
                            value={data.differentPaycheckOrdinal || "1"}
                            onChange={v => onChange("differentPaycheckOrdinal", v)}
                            options={paycheckOrdinalOptions}
                          />
                        </WizField>
                      </WizFieldRow>
                    ) : null}
                  </>
                ) : null}
              </WizFieldStack>
            </div>
          ) : null}

          {!quickStart ? (
            <>
              <SetupDisclosureAction
                expanded={showHouseholdContext}
                onClick={() => setShowHouseholdContext((current) => !current)}
                icon={<UserCircle size={18} strokeWidth={2.2} />}
                title="Household and Tax Details"
                description={hasHouseholdContext
                  ? `${householdSummary || "Details added"}. Saved and editable.`
                  : "Optional context for household and tax-aware guidance."}
                endLabel={hasHouseholdContext ? "Saved" : "Optional"}
              />

              {showHouseholdContext ? (
                <div style={{ padding: "4px 0 8px" }}>
                  <WizFieldStack style={{ gap: 12 }}>
                    <WizFieldRow>
                      <WizField label="Preferred Name">
                        <WizInput
                          value={data.preferredName || ""}
                          onChange={v => onChange("preferredName", v.slice(0, 40))}
                          placeholder="Alex"
                          autoComplete="given-name"
                        />
                      </WizField>
                      <WizField label="State">
                        <WizSelect
                          value={data.stateCode || ""}
                          onChange={v => onChange("stateCode", v)}
                          options={US_STATES.map(s => ({ value: s.code, label: s.label }))}
                        />
                      </WizField>
                    </WizFieldRow>
                    <WizFieldRow>
                      <WizField label="Birth Year">
                        <WizInput
                          type="number"
                          inputMode="numeric"
                          pattern="[0-9]*"
                          value={data.birthYear || ""}
                          onChange={v => onChange("birthYear", v ? String(Number(v)) : "")}
                          placeholder="1995"
                        />
                      </WizField>
                      <WizField label="Filing Status">
                        <WizSelect
                          value={data.filingStatus || ""}
                          onChange={v => onChange("filingStatus", v as typeof data.filingStatus)}
                          options={[
                            { value: "", label: "Choose Filing Status" },
                            { value: "single", label: "Single" },
                            { value: "married_filing_jointly", label: "Married Filing Jointly" },
                          ]}
                        />
                      </WizField>
                    </WizFieldRow>
                    <WizFieldRow>
                      <WizField label="Dependents">
                        <WizInput
                          type="number"
                          inputMode="numeric"
                          pattern="[0-9]*"
                          value={String(data.dependents || "") === "0" ? "" : data.dependents || ""}
                          onChange={v => onChange("dependents", v.replace(/\D/g, "").slice(0, 2))}
                          placeholder="0"
                        />
                      </WizField>
                      <WizField label="Housing">
                        <WizSelect
                          value={data.housingType || ""}
                          onChange={v => onChange("housingType", v as HousingType)}
                          options={[
                            { value: "", label: "Skip / Neither" },
                            { value: "rent", label: "Renter" },
                            { value: "own", label: "Homeowner" },
                          ]}
                        />
                      </WizField>
                    </WizFieldRow>
                    <WizFieldRow>
                      <WizField label="Marginal Tax Bracket" hint="Optional. Used for tax-aware guidance.">
                        <WizInput
                          type="number"
                          inputMode="decimal"
                          pattern="[0-9]*[.,]?[0-9]*"
                          value={displayNumberValue(data.taxBracketPercent)}
                          onChange={v => onChange("taxBracketPercent", v)}
                          placeholder="24"
                          suffix="%"
                        />
                      </WizField>
                      <WizToggle
                        label="1099 or Self-Employed"
                        sub="Include quarterly estimated tax planning."
                        checked={data.isContractor}
                        onChange={value => onChange("isContractor", value)}
                      />
                    </WizFieldRow>
                    {data.housingType === "rent" ? (
                      <WizField label="Monthly Rent">
                        <WizInput type="number" inputMode="decimal" value={data.monthlyRent || ""} onChange={v => onChange("monthlyRent", v)} placeholder="1500" prefix={currency} />
                      </WizField>
                    ) : data.housingType === "own" ? (
                      <WizField label="Mortgage Payment">
                        <WizInput type="number" inputMode="decimal" value={data.mortgagePayment || ""} onChange={v => onChange("mortgagePayment", v)} placeholder="2500" prefix={currency} />
                      </WizField>
                    ) : null}
                  </WizFieldStack>
                </div>
              ) : null}
            </>
          ) : null}
        </WizFieldStack>
      </WizardSection>

      <NavRow
        onBack={onBack}
        onNext={onNext}
        {...(nextLabel ? { nextLabel } : {})}
      />
    </div>
  );
}
