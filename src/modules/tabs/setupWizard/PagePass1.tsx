import { useEffect, useState } from "react";
import type { HousingType, IncomeType, Payday, PayFrequency, PaycheckDepositAccount } from "../../../types/index.js";
import { T } from "../../constants.js";
import { CURRENCIES } from "../../currency.js";
import type { SetupWizardCombinedData, SetupWizardUpdate } from "../SetupWizard.js";
import { NavRow, WizardCallout, WizardChoiceTile, WizardPageLead, WizardSection, WizField, WizInput, WizSelect } from "./primitives.js";
import { US_STATES } from "./shared.js";

interface PagePassSharedProps {
  data: SetupWizardCombinedData;
  onChange: SetupWizardUpdate<SetupWizardCombinedData>;
  onNext: () => void;
  onBack: () => void;
  onSkip: () => void;
  nextLabel?: string;
  quickStart?: boolean;
}

export function PagePass1({ data, onChange, onNext, onBack, onSkip, nextLabel, quickStart = false }: PagePassSharedProps) {
  const [showUnevenPaycheck, setShowUnevenPaycheck] = useState(Boolean(data.paycheckFirstOfMonth));
  const isAdvancedIncomeType = data.incomeType === "hourly" || data.incomeType === "variable" || data.incomeType === "commission";
  const [showAdvancedIncome, setShowAdvancedIncome] = useState(
    !quickStart || isAdvancedIncomeType || Boolean(data.typicalHours || data.averagePaycheck || data.commissionBasePaycheck)
  );
  const showQuickStartDepositNote = quickStart && !showAdvancedIncome;
  const paycheckOrdinalOptions = Array.from(
    { length: data.payFrequency === "weekly" ? 4 : data.payFrequency === "monthly" ? 1 : 2 },
    (_, index) => {
      const n = index + 1;
      const suffix = n === 1 ? "st" : n === 2 ? "nd" : n === 3 ? "rd" : "th";
      return { value: String(n), label: `${n}${suffix} paycheck` };
    }
  );

  useEffect(() => {
    if (data.paycheckFirstOfMonth) setShowUnevenPaycheck(true);
  }, [data.paycheckFirstOfMonth]);

  return (
    <div>
      <WizardCallout tone="success">
        <div style={{ fontSize: 12, fontWeight: 850, color: T.accent.emerald, marginBottom: 4 }}>Most important step</div>
        <div style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.5 }}>
          {quickStart
            ? "Quick Start only asks for the numbers needed to make the first audit credible. Deposit account, tax detail, and advanced setup can wait."
            : "These numbers drive paycheck timing, weekly runway, and whether the app says you are safe or stretched."}
        </div>
      </WizardCallout>

      <WizardPageLead title="Your Income Story">
        Start with the minimum needed for a reliable first audit: when money lands, how much usually arrives, and
        what you tend to spend each week.
      </WizardPageLead>

      <WizardSection
        nested
        style={{
          marginBottom: 18,
        }}
      >
      <WizField label="How often do you get paid?">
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

      <div style={{ display: "grid", gridTemplateColumns: showQuickStartDepositNote ? "1fr" : "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
        <WizField label="Payday" hint="Typical day of arrival">
          <WizSelect
            value={data.payday}
            onChange={v => onChange("payday", v as Payday)}
            options={["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]}
          />
        </WizField>
        {showQuickStartDepositNote ? (
          <WizardCallout>
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <div
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: 999,
                  display: "grid",
                  placeItems: "center",
                  background: T.accent.primaryDim,
                  color: T.accent.primary,
                  fontSize: 14,
                  fontWeight: 800,
                  flexShrink: 0,
                }}
              >
                $
              </div>
            <div>
              <div style={{ fontSize: 11, color: T.text.dim, marginBottom: 3, textTransform: "uppercase", letterSpacing: "0.06em" }}>
                Deposit Target
              </div>
              <div style={{ fontSize: 13, fontWeight: 700, color: T.text.primary }}>Checking</div>
              <div style={{ fontSize: 11, color: T.text.secondary, lineHeight: 1.45, marginTop: 3 }}>
                Quick Start assumes your paycheck lands in checking. You can change that later in advanced setup.
              </div>
            </div>
            </div>
          </WizardCallout>
        ) : (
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
        )}
      </div>

      {quickStart && !showAdvancedIncome ? (
        <>
          <WizField label="Typical Paycheck ($)" hint="Net take-home for a normal paycheck. Quick Start assumes salary-style paychecks.">
            <WizInput
              type="number"
              inputMode="decimal"
              pattern="[0-9]*[.,]?[0-9]*"
              value={data.paycheckStandard}
              onChange={v => onChange("paycheckStandard", v)}
              placeholder="e.g. 2400"
            />
          </WizField>
          <WizardChoiceTile
            onClick={() => {
              onChange("incomeType", isAdvancedIncomeType ? data.incomeType : "salary");
              setShowAdvancedIncome(true);
            }}
            style={{ margin: "-2px 0 14px", justifyContent: "space-between" }}
          >
            <span>Paid hourly, commission, variable, or to savings instead?</span>
            <span style={{ color: T.text.dim, fontSize: 11 }}>Use advanced income setup</span>
          </WizardChoiceTile>
        </>
      ) : (
        <WizField label="Income Type" hint="Determines how we calculate your runway">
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
      )}

      {(!data.incomeType || data.incomeType === "salary") && (!quickStart || showAdvancedIncome) && (
        <>
          <WizField label="Standard Paycheck ($)" hint="Your exact net take-home pay per check (after taxes & deductions)">
            <WizInput
              type="number"
              inputMode="decimal"
              pattern="[0-9]*[.,]?[0-9]*"
              value={data.paycheckStandard}
              onChange={v => onChange("paycheckStandard", v)}
              placeholder="e.g. 2400"
            />
          </WizField>
          <WizardChoiceTile
            onClick={() => setShowUnevenPaycheck((current) => !current)}
            style={{ margin: "-2px 0 14px", justifyContent: "space-between" }}
          >
            <span>Bonus paycheck?</span>
            <span style={{ color: T.text.dim, fontSize: 11 }}>
              {showUnevenPaycheck ? "Hide" : "Add optional total"}
            </span>
          </WizardChoiceTile>
          {showUnevenPaycheck && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
              <WizField label="Bonus Paycheck Total ($)" hint="Full amount for a predictable bonus check.">
                <WizInput
                  type="number"
                  inputMode="decimal"
                  pattern="[0-9]*[.,]?[0-9]*"
                  value={data.paycheckFirstOfMonth}
                  onChange={v => onChange("paycheckFirstOfMonth", v)}
                  placeholder="Leave blank if same as above"
                />
              </WizField>
              <WizField label="Which Paycheck">
                <WizSelect
                  value={data.differentPaycheckOrdinal || "1"}
                  onChange={v => onChange("differentPaycheckOrdinal", v)}
                  options={paycheckOrdinalOptions}
                />
              </WizField>
            </div>
          )}
        </>
      )}

      {data.incomeType === "hourly" && (!quickStart || showAdvancedIncome) && (
        <>
          <WizField label="Net Hourly Rate ($)" hint="Your approximate hourly take-home pay after taxes">
            <WizInput
              type="number"
              inputMode="decimal"
              pattern="[0-9]*[.,]?[0-9]*"
              value={data.hourlyRateNet}
              onChange={v => onChange("hourlyRateNet", v)}
              placeholder="e.g. 24.50"
            />
          </WizField>
          <WizField label="Typical Hours per Paycheck" hint={`How many hours do you usually work per ${data.payFrequency || "pay period"}?`}>
            <WizInput
              type="number"
              inputMode="decimal"
              pattern="[0-9]*[.,]?[0-9]*"
              value={data.typicalHours}
              onChange={v => onChange("typicalHours", v)}
              placeholder="e.g. 80"
            />
          </WizField>
          <WizardChoiceTile
            onClick={() => setShowUnevenPaycheck((current) => !current)}
            style={{ margin: "-2px 0 14px", justifyContent: "space-between" }}
          >
            <span>Monthly bonus check?</span>
            <span style={{ color: T.text.dim, fontSize: 11 }}>{showUnevenPaycheck ? "Hide" : "Add optional total"}</span>
          </WizardChoiceTile>
          {showUnevenPaycheck ? (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
              <WizField label="Bonus Check Total ($)" hint="Use only predictable monthly bonus checks.">
                <WizInput
                  type="number"
                  inputMode="decimal"
                  pattern="[0-9]*[.,]?[0-9]*"
                  value={data.paycheckFirstOfMonth}
                  onChange={v => onChange("paycheckFirstOfMonth", v)}
                  placeholder="e.g. 500"
                />
              </WizField>
              <WizField label="Typical Timing">
                <WizSelect
                  value={data.differentPaycheckOrdinal || "1"}
                  onChange={v => onChange("differentPaycheckOrdinal", v)}
                  options={paycheckOrdinalOptions}
                />
              </WizField>
            </div>
          ) : null}
        </>
      )}

      {(data.incomeType === "variable" || data.incomeType === "commission") && (!quickStart || showAdvancedIncome) && (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
            {data.incomeType === "commission" ? (
              <WizField label="Base Paycheck ($)" hint="Guaranteed net draw, base, or salary per check.">
                <WizInput
                  type="number"
                  inputMode="decimal"
                  pattern="[0-9]*[.,]?[0-9]*"
                  value={data.commissionBasePaycheck}
                  onChange={v => onChange("commissionBasePaycheck", v)}
                  placeholder="e.g. 800"
                />
              </WizField>
            ) : null}
            <WizField
              label={data.incomeType === "commission" ? "Commission Floor ($)" : "Average Paycheck ($)"}
              hint={data.incomeType === "commission" ? "Reliable net commission you can plan around." : "Conservative net pay per check."}
            >
              <WizInput
                type="number"
                inputMode="decimal"
                pattern="[0-9]*[.,]?[0-9]*"
                value={data.averagePaycheck}
                onChange={v => onChange("averagePaycheck", v)}
                placeholder="e.g. 1500"
              />
            </WizField>
          </div>
          {data.incomeType === "commission" ? (
            <WizardCallout>
              Catalyst plans from base plus floor. Strong months become acceleration money after the buffer clears.
            </WizardCallout>
          ) : null}
          <WizardChoiceTile
            onClick={() => setShowUnevenPaycheck((current) => !current)}
            style={{ margin: "10px 0 14px", justifyContent: "space-between" }}
          >
            <span>Monthly bonus check?</span>
            <span style={{ color: T.text.dim, fontSize: 11 }}>{showUnevenPaycheck ? "Hide" : "Add optional total"}</span>
          </WizardChoiceTile>
          {showUnevenPaycheck ? (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
              <WizField label="Bonus Paycheck Total ($)" hint="Use only predictable monthly bonus checks.">
                <WizInput
                  type="number"
                  inputMode="decimal"
                  pattern="[0-9]*[.,]?[0-9]*"
                  value={data.paycheckFirstOfMonth}
                  onChange={v => onChange("paycheckFirstOfMonth", v)}
                  placeholder="e.g. 1000"
                />
              </WizField>
              <WizField label="Which Paycheck">
                <WizSelect
                  value={data.differentPaycheckOrdinal || "1"}
                  onChange={v => onChange("differentPaycheckOrdinal", v)}
                  options={paycheckOrdinalOptions}
                />
              </WizField>
            </div>
          ) : null}
        </>
      )}

      </WizardSection>

      <WizardSection
        nested
        title="Fun Money & Spending"
        description={<>This is your weekly variable spending cap for groceries, dining, gas, and day-to-day life. It should <strong>not</strong> include rent, debt minimums, or subscriptions.</>}
      >
        <WizField label="Weekly Spend Allowance ($)" hint="The maximum you allow yourself to spend per week on everyday fun/needs.">
          <WizInput
            type="number"
            inputMode="decimal"
            pattern="[0-9]*[.,]?[0-9]*"
            value={data.weeklySpendAllowance}
            onChange={v => onChange("weeklySpendAllowance", v)}
            placeholder="e.g. 300"
          />
        </WizField>
        <WizardCallout>
          Use your real number, not your aspirational one. The app can only protect cash flow with honest inputs.
        </WizardCallout>
      </WizardSection>

      <WizardSection
        nested
        title="Context"
        description="A compact profile keeps tax-aware and household recommendations from guessing."
        style={{ marginTop: 16 }}
      >
        <WizField label="Preferred name">
          <WizInput
            value={data.preferredName || ""}
            onChange={v => onChange("preferredName", v.slice(0, 40))}
            placeholder="Michael"
            autoComplete="given-name"
          />
        </WizField>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 10 }}>
          <WizField label="Currency">
            <WizSelect
              value={data.currencyCode || "USD"}
              onChange={v => onChange("currencyCode", v)}
              options={CURRENCIES.map(c => ({ value: c.code, label: c.label || `${c.code} (${c.symbol})` }))}
            />
          </WizField>
          <WizField label="State">
            <WizSelect
              value={data.stateCode || ""}
              onChange={v => onChange("stateCode", v)}
              options={US_STATES.map(s => ({ value: s.code, label: s.label }))}
            />
          </WizField>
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
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 10, marginTop: 4 }}>
          <WizField label="Filing Status">
            <WizSelect
              value={data.filingStatus || "single"}
              onChange={v => onChange("filingStatus", v as typeof data.filingStatus)}
              options={[
                { value: "single", label: "Single" },
                { value: "married_filing_jointly", label: "Married Filing Jointly" },
              ]}
            />
          </WizField>
          <WizField label="Dependents">
            <WizInput
              type="number"
              inputMode="numeric"
              pattern="[0-9]*"
              value={data.dependents || "0"}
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
        </div>
        {(data.housingType === "rent" || data.housingType === "own") ? (
          <div style={{ marginTop: 4 }}>
            {data.housingType === "rent" ? (
              <WizField label="Monthly Rent ($)">
                <WizInput type="number" inputMode="decimal" value={data.monthlyRent || ""} onChange={v => onChange("monthlyRent", v)} placeholder="1500" />
              </WizField>
            ) : (
              <WizField label="Mortgage Payment ($)">
                <WizInput type="number" inputMode="decimal" value={data.mortgagePayment || ""} onChange={v => onChange("mortgagePayment", v)} placeholder="2500" />
              </WizField>
            )}
          </div>
        ) : null}
      </WizardSection>

      {quickStart && showAdvancedIncome ? (
        <WizardChoiceTile
          onClick={() => setShowAdvancedIncome(false)}
          style={{ margin: "14px 0", justifyContent: "space-between" }}
        >
          <span>Collapse advanced income setup</span>
          <span style={{ color: T.text.dim, fontSize: 11 }}>Back to Quick Start</span>
        </WizardChoiceTile>
      ) : null}

      <NavRow
        onBack={onBack}
        onNext={onNext}
        onSkip={onSkip}
        {...(nextLabel ? { nextLabel } : {})}
      />
    </div>
  );
}
