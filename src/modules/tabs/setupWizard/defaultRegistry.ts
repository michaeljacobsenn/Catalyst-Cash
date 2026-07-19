import { SETUP_DEFAULT_VALUES, type SetupDefaultKey, type SetupValueOrigin } from "./setupDefaults.js";

export type SetupDefaultSafetyClass =
  | "safe-device-context"
  | "workflow-assumption"
  | "financial-assumption"
  | "sensitive-choice"
  | "consent-required";
export type SetupDefaultPersistence = "draft-and-profile" | "device-setting";

interface SetupDefaultDefinition {
  value: string | number | boolean;
  provenance: Extract<SetupValueOrigin, "device" | "contextual" | "recommended">;
  safetyClass: SetupDefaultSafetyClass;
  explanation: string;
  persistence: SetupDefaultPersistence;
}

export const SETUP_DEFAULT_REGISTRY = {
  payFrequency: {
    value: SETUP_DEFAULT_VALUES.payFrequency,
    provenance: "recommended",
    safetyClass: "workflow-assumption",
    explanation: "A common starting cadence that stays editable before any plan is calculated.",
    persistence: "draft-and-profile",
  },
  payday: {
    value: SETUP_DEFAULT_VALUES.payday,
    provenance: "recommended",
    safetyClass: "workflow-assumption",
    explanation: "A visible planning placeholder, not a claim about the user's actual payday.",
    persistence: "draft-and-profile",
  },
  incomeType: {
    value: SETUP_DEFAULT_VALUES.incomeType,
    provenance: "recommended",
    safetyClass: "workflow-assumption",
    explanation: "Starts with a steady-pay structure while leaving every income amount blank.",
    persistence: "draft-and-profile",
  },
  paycheckDepositAccount: {
    value: SETUP_DEFAULT_VALUES.paycheckDepositAccount,
    provenance: "recommended",
    safetyClass: "workflow-assumption",
    explanation: "A visible destination assumption that can be changed to savings in one tap.",
    persistence: "draft-and-profile",
  },
  currencyCode: {
    value: SETUP_DEFAULT_VALUES.currencyCode,
    provenance: "device",
    safetyClass: "safe-device-context",
    explanation: "Suggested from your device locale, with USD used only as the supported fallback.",
    persistence: "draft-and-profile",
  },
  differentPaycheckOrdinal: {
    value: SETUP_DEFAULT_VALUES.differentPaycheckOrdinal,
    provenance: "recommended",
    safetyClass: "workflow-assumption",
    explanation: "Used only after the user adds a predictable uneven paycheck.",
    persistence: "draft-and-profile",
  },
  isContractor: {
    value: SETUP_DEFAULT_VALUES.isContractor,
    provenance: "recommended",
    safetyClass: "sensitive-choice",
    explanation: "Keeps contractor-only tax tools off until the user enables them.",
    persistence: "draft-and-profile",
  },
  defaultAPR: {
    value: SETUP_DEFAULT_VALUES.defaultAPR,
    provenance: "recommended",
    safetyClass: "financial-assumption",
    explanation: "A disclosed fallback used only when a debt has no known APR, never as a claimed account fact.",
    persistence: "draft-and-profile",
  },
  trackRothContributions: {
    value: SETUP_DEFAULT_VALUES.trackRothContributions,
    provenance: "recommended",
    safetyClass: "sensitive-choice",
    explanation: "Retirement contribution tracking stays off until the user opts in.",
    persistence: "draft-and-profile",
  },
  track401k: {
    value: SETUP_DEFAULT_VALUES.track401k,
    provenance: "recommended",
    safetyClass: "sensitive-choice",
    explanation: "Workplace retirement tracking stays off until the user opts in.",
    persistence: "draft-and-profile",
  },
  trackHSA: {
    value: SETUP_DEFAULT_VALUES.trackHSA,
    provenance: "recommended",
    safetyClass: "sensitive-choice",
    explanation: "HSA tracking stays off until the user opts in.",
    persistence: "draft-and-profile",
  },
  trackCrypto: {
    value: SETUP_DEFAULT_VALUES.trackCrypto,
    provenance: "recommended",
    safetyClass: "sensitive-choice",
    explanation: "Crypto tracking stays off until the user opts in.",
    persistence: "draft-and-profile",
  },
  aiProvider: {
    value: SETUP_DEFAULT_VALUES.aiProvider,
    provenance: "recommended",
    safetyClass: "safe-device-context",
    explanation: "Uses the Catalyst backend proxy unless the user explicitly selects another provider.",
    persistence: "device-setting",
  },
  pinEnabled: {
    value: SETUP_DEFAULT_VALUES.pinEnabled,
    provenance: "recommended",
    safetyClass: "consent-required",
    explanation: "App Lock remains off unless the user explicitly creates a PIN.",
    persistence: "device-setting",
  },
  lockTimeout: {
    value: SETUP_DEFAULT_VALUES.lockTimeout,
    provenance: "recommended",
    safetyClass: "consent-required",
    explanation: "No lock policy is activated before the user enables App Lock.",
    persistence: "device-setting",
  },
  useFaceId: {
    value: SETUP_DEFAULT_VALUES.useFaceId,
    provenance: "recommended",
    safetyClass: "consent-required",
    explanation: "Biometric unlock remains off until the user opts in.",
    persistence: "device-setting",
  },
  autoBackupInterval: {
    value: SETUP_DEFAULT_VALUES.autoBackupInterval,
    provenance: "recommended",
    safetyClass: "consent-required",
    explanation: "Cloud backup remains off until the user chooses a schedule.",
    persistence: "device-setting",
  },
} as const satisfies Record<SetupDefaultKey, SetupDefaultDefinition>;
