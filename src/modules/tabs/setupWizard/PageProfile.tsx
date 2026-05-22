import type { HousingType } from "../../../types/index.js";
import { T } from "../../constants.js";
import { CURRENCIES } from "../../currency.js";
import { Shield } from "../../icons.js";
import type { SetupWizardCombinedData, SetupWizardUpdate } from "../SetupWizard.js";
import { NavRow, WizardCallout, WizardPageLead, WizardSection, WizField, WizInput, WizSelect } from "./primitives.js";
import { US_STATES } from "./shared.js";

interface PageProfileProps {
  data: SetupWizardCombinedData;
  onChange: SetupWizardUpdate<SetupWizardCombinedData>;
  onNext: () => void;
  onBack: () => void;
}

export function PageProfile({ data, onChange, onNext, onBack }: PageProfileProps) {
  return (
    <div>
      <WizardCallout tone="success">
        <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
          <div
            style={{
              width: 34,
              height: 34,
              borderRadius: 12,
              flexShrink: 0,
              background: T.status.greenDim,
              border: `1px solid ${T.status.green}30`,
              display: "grid",
              placeItems: "center",
            }}
          >
            <Shield size={16} color={T.status.green} />
          </div>
          <div>
            <h4 style={{ margin: "0 0 4px 0", fontSize: 13, fontWeight: 850, color: T.text.primary, letterSpacing: 0 }}>
              Private by Design
            </h4>
            <p style={{ margin: 0, fontSize: 12, color: T.text.secondary, lineHeight: 1.5 }}>
              Your core financial data stays stored{" "}
              <strong style={{ color: T.status.green, fontWeight: 600 }}>on-device</strong>. AI requests are routed
              through the Catalyst Cash backend proxy with PII scrubbing, and optional backups sync through your personal
              iCloud/Drive.
            </p>
          </div>
        </div>
      </WizardCallout>

      <WizardPageLead title="Demographics & Region">
        This crucial context helps Catalyst's AI understand your tax burden, retirement timeline, and housing strategy.
      </WizardPageLead>

      <WizardSection
        style={{
          marginBottom: 16,
        }}
      >
        <WizField label="Preferred Name" hint="Used for more natural AskAI and audit personalization">
          <WizInput
            value={data.preferredName || ""}
            onChange={v => onChange("preferredName", v.slice(0, 40))}
            placeholder="e.g. Michael"
            aria-label="Preferred name"
            autoComplete="given-name"
          />
        </WizField>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
          <WizField label="Currency" hint="Display currency">
            <WizSelect
              value={data.currencyCode || "USD"}
              onChange={v => onChange("currencyCode", v)}
              options={CURRENCIES.map(c => ({ value: c.code, label: c.label || `${c.code} (${c.symbol})` }))}
            />
          </WizField>
          <WizField label="State" hint="Marked states have no state income tax">
            <WizSelect
              value={data.stateCode || ""}
              onChange={v => onChange("stateCode", v)}
              options={US_STATES.map(s => ({ value: s.code, label: s.label }))}
            />
          </WizField>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10, marginTop: 16 }}>
          <WizField label="Birth Year" hint="For retirement timelines">
            <WizInput
              type="number"
              inputMode="numeric"
              pattern="[0-9]*"
              value={data.birthYear || ""}
              onChange={v => onChange("birthYear", v ? String(Number(v)) : "")}
              placeholder="e.g. 1995"
              aria-label="Birth year"
            />
          </WizField>
          <WizField label="Housing Status" hint="Rent, own, or neither?">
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

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10, marginTop: 16 }}>
          <WizField label="Filing Status" hint="Used for tax-aware modeling">
            <WizSelect
              value={data.filingStatus || "single"}
              onChange={v => onChange("filingStatus", v as typeof data.filingStatus)}
              options={[
                { value: "single", label: "Single" },
                { value: "married_filing_jointly", label: "Married Filing Jointly" },
              ]}
            />
          </WizField>
          <WizField label="Dependents" hint="Used for family protection and estate guidance">
            <WizInput
              type="number"
              inputMode="numeric"
              pattern="[0-9]*"
              value={data.dependents || "0"}
              onChange={v => onChange("dependents", v.replace(/\D/g, "").slice(0, 2))}
              placeholder="0"
              aria-label="Dependents"
            />
          </WizField>
        </div>
      </WizardSection>

      {(data.housingType === "rent" || data.housingType === "own") && (
        <WizardSection
          style={{
            marginBottom: 24,
          }}
        >
          {data.housingType === "rent" && (
            <WizField label="Monthly Rent ($)" hint="Including typical utilities">
              <WizInput
                type="number"
                inputMode="decimal"
                pattern="[0-9]*[.,]?[0-9]*"
                value={data.monthlyRent || ""}
                onChange={v => onChange("monthlyRent", v)}
                placeholder="e.g. 1500"
              />
            </WizField>
          )}
          {data.housingType === "own" && (
            <WizField label="Total Mortgage Payment ($)" hint="Principal, Interest, Taxes, Insurance (PITI)">
              <WizInput
                type="number"
                inputMode="decimal"
                pattern="[0-9]*[.,]?[0-9]*"
                value={data.mortgagePayment || ""}
                onChange={v => onChange("mortgagePayment", v)}
                placeholder="e.g. 2500"
              />
            </WizField>
          )}
        </WizardSection>
      )}

      <NavRow onNext={onNext} onBack={onBack} nextLabel="Continue →" />
    </div>
  );
}
