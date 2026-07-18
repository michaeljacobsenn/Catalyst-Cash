import { useState, type CSSProperties } from "react";
import { T } from "../../constants.js";
import {
  Check,
  ChevronDown,
  CreditCard,
  PiggyBank,
  ShieldCheck,
  TrendingDown,
  Wallet,
  type LucideIcon,
} from "../../icons.js";
import { WizBtn, WizardActions, WizardPageLead } from "./basicPrimitives.js";
import "./PageWelcome.css";

interface PageWelcomeProps {
  onNext: () => void;
  onStartFast: () => void;
  onRestore: () => void;
  onPreviewSample: () => void;
  previewingSample?: boolean;
}

type FocusLensId = "cash" | "debt" | "savings" | "cards";

interface FocusLens {
  id: FocusLensId;
  label: string;
  Icon: LucideIcon;
  title: string;
  description: string;
  checks: string[];
}

const FOCUS_LENSES = [
  {
    id: "cash",
    label: "Cash Flow",
    Icon: Wallet,
    title: "See What Changes Before Payday",
    description: "Weigh pay timing, recurring costs, and weekly room before choosing a move.",
    checks: ["Cash Timing", "Essential Costs", "Weekly Room"],
  },
  {
    id: "debt",
    label: "Pay Off Debt",
    Icon: TrendingDown,
    title: "Protect Cash Before Paying Extra",
    description: "Protect your cash floor while weighing minimums and APRs.",
    checks: ["Cash Floor", "Minimums", "APR"],
  },
  {
    id: "savings",
    label: "Build Savings",
    Icon: PiggyBank,
    title: "Make the Target Fit Real Cash Flow",
    description: "Fit a savings target around bills and your next pay.",
    checks: ["Target", "Bills", "Pay Timing"],
  },
  {
    id: "cards",
    label: "Card Rewards",
    Icon: CreditCard,
    title: "Judge Rewards After Fees and Fit",
    description: "Compare card fit, fees, and reward gaps before making a change.",
    checks: ["Card Fit", "Annual Fees", "Reward Gaps"],
  },
] satisfies [FocusLens, ...FocusLens[]];

const NEUTRAL_LENS = {
  label: "Preview Ready",
  Icon: null,
  title: "Choose a Lens to Preview",
  description: "Tap a lens to see Catalyst's checks. Goals come next.",
  checks: [],
} as const;

export function PageWelcome({ onNext, onStartFast, onRestore, onPreviewSample, previewingSample = false }: PageWelcomeProps) {
  const [accepted, setAccepted] = useState(false);
  const [activeLensId, setActiveLensId] = useState<FocusLensId | null>(null);
  const [privacyExpanded, setPrivacyExpanded] = useState(false);
  const checkboxId = "welcome-terms-consent";
  const privacyDetailsId = "welcome-privacy-details";
  const activeLens = FOCUS_LENSES.find((lens) => lens.id === activeLensId) || NEUTRAL_LENS;
  const ActiveLensIcon = activeLens.Icon;
  const pageVariables = {
    "--welcome-bg-elevated": T.bg.elevated,
    "--welcome-border-default": T.border.default,
    "--welcome-border-subtle": T.border.subtle,
    "--welcome-primary": T.accent.primary,
    "--welcome-primary-deep": T.accent.primaryDeep,
    "--welcome-primary-dim": T.accent.primaryDim,
    "--welcome-text-primary": T.text.primary,
    "--welcome-text-secondary": T.text.secondary,
    "--welcome-text-dim": T.text.dim,
    "--welcome-green": T.status.green,
    "--welcome-on-primary": T.accent.onPrimary,
  } as CSSProperties;

  return (
    <div className="welcome-page" style={pageVariables}>
      <WizardPageLead eyebrow="Your First Useful Answer" title="Find Your Next Money Move">
        Try a sample lens. Choose your real goals next.
      </WizardPageLead>

      <section className="welcome-lens-section" aria-labelledby="welcome-lens-title">
        <div className="welcome-eyebrow">Preview a Decision</div>
        <h3 id="welcome-lens-title" className="welcome-lens-title">See How Catalyst Thinks</h3>

        <div className="welcome-focus-grid" role="group" aria-label="Choose a sample audit lens">
          {FOCUS_LENSES.map(({ id, label, Icon }) => {
            const selected = id === activeLensId;
            return (
              <button
                key={id}
                type="button"
                className={`wiz-tap welcome-focus-button${selected ? " is-selected" : ""}`}
                aria-pressed={selected}
                aria-controls="welcome-lens-preview"
                onClick={() => setActiveLensId(selected ? null : id)}
              >
                <span className="welcome-focus-icon" aria-hidden="true">
                  <Icon size={15} strokeWidth={2.2} />
                </span>
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        <div id="welcome-lens-preview" className={`welcome-lens-preview${activeLensId ? "" : " is-neutral"}`} aria-live="polite">
          <div className="welcome-preview-heading">
            {ActiveLensIcon ? (
              <ActiveLensIcon className="welcome-preview-icon" aria-hidden="true" size={19} strokeWidth={2.2} />
            ) : null}
            <div className="welcome-preview-copy">
              <div className="welcome-preview-eyebrow">{activeLens.label}</div>
              <div className="welcome-preview-title">{activeLens.title}</div>
            </div>
          </div>
          <p className="welcome-preview-description">{activeLens.description}</p>
          <div className="welcome-check-list" aria-label="What this preview considers">
            {activeLens.checks.map((check, index) => (
              <span key={check} className="welcome-check">
                <span className="welcome-check-number" aria-hidden="true">0{index + 1}</span>
                {check}
              </span>
            ))}
          </div>
          <div className="welcome-illustrative-note">Preview only. No result.</div>
        </div>
      </section>

      <section className="welcome-privacy-section">
        <button
          type="button"
          className="wiz-tap welcome-privacy-button"
          aria-expanded={privacyExpanded}
          aria-controls={privacyDetailsId}
          onClick={() => setPrivacyExpanded((value) => !value)}
        >
          <ShieldCheck className="welcome-privacy-icon" aria-hidden="true" size={18} strokeWidth={2.2} />
          <span className="welcome-privacy-copy">
            <span className="welcome-privacy-title">Private by Default</span>
            <span className="welcome-privacy-summary">Setup stays on this device. Backup and sync are optional.</span>
          </span>
          <span className="welcome-privacy-action">
            {privacyExpanded ? "Less" : "How It Works"}
            <ChevronDown aria-hidden="true" size={14} className={`welcome-privacy-chevron${privacyExpanded ? " is-expanded" : ""}`} />
          </span>
        </button>
        {privacyExpanded ? (
          <div id={privacyDetailsId} className="welcome-privacy-details">
            <div className="welcome-privacy-fact">
              <span className="welcome-privacy-fact-label">Storage</span>
              <span>Stored on this device.</span>
            </div>
            <div className="welcome-privacy-fact">
              <span className="welcome-privacy-fact-label">Audits</span>
              <span>Only needed context is processed on request. Direct identifiers are scrubbed.</span>
            </div>
            <div className="welcome-privacy-fact">
              <span className="welcome-privacy-fact-label">AI Permission</span>
              <span>Catalyst asks before third-party AI processing.</span>
            </div>
          </div>
        ) : null}
      </section>

      <p className="welcome-advice-note">
        Educational AI content, not financial, tax, legal, or investment advice.
      </p>

      <div className="welcome-legal-row">
        <label htmlFor={checkboxId} className="welcome-checkbox-hit">
          <input
            id={checkboxId}
            type="checkbox"
            className="wiz-checkbox-input welcome-checkbox"
            data-unstyled="true"
            checked={accepted}
            onChange={(event) => setAccepted(event.target.checked)}
            aria-label="Accept Terms of Service and Privacy Policy"
          />
          {accepted ? (
            <span className="welcome-checkbox-indicator" aria-hidden="true" data-legal-checkbox-indicator="true">
              <Check size={14} strokeWidth={3} />
            </span>
          ) : null}
        </label>
        <div className="welcome-legal-copy">
          <label htmlFor={checkboxId} className="welcome-legal-label">I agree to the</label>
          <a className="welcome-legal-link" href="https://catalystcash.app/terms" target="_blank" rel="noopener noreferrer">Terms of Service</a>
          <span>and</span>
          <a className="welcome-legal-link welcome-legal-link-terminal" href="https://catalystcash.app/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a>
        </div>
      </div>

      <div className="welcome-autosave-note">Autosaves as you go. No bank connection required.</div>

      <div className="welcome-support-actions">
        <WizBtn onClick={onRestore} disabled={!accepted} variant="secondary">Restore or Import</WizBtn>
        <WizBtn onClick={onPreviewSample} disabled={!accepted || previewingSample} variant="secondary">
          {previewingSample ? "Opening Sample" : "Preview Demo"}
        </WizBtn>
      </div>

      <WizardActions
        showBack={false}
        onSecondary={onStartFast}
        secondaryLabel="Quick · 1 Min"
        secondaryDisabled={!accepted}
        onNext={onNext}
        nextLabel="Full Setup · 2 Min"
        nextDisabled={!accepted}
      />
    </div>
  );
}
