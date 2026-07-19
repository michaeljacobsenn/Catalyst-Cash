export type SetupValueOrigin = "restored" | "device" | "contextual" | "recommended" | "user";

export type SetupDefaultKey =
  | "payFrequency"
  | "payday"
  | "incomeType"
  | "paycheckDepositAccount"
  | "currencyCode"
  | "differentPaycheckOrdinal"
  | "isContractor"
  | "defaultAPR"
  | "trackRothContributions"
  | "track401k"
  | "trackHSA"
  | "trackCrypto"
  | "aiProvider"
  | "pinEnabled"
  | "lockTimeout"
  | "useFaceId"
  | "autoBackupInterval";

export const SETUP_DEFAULT_VALUES = {
  payFrequency: "bi-weekly",
  payday: "Friday",
  incomeType: "salary",
  paycheckDepositAccount: "checking",
  currencyCode: "USD",
  differentPaycheckOrdinal: "1",
  isContractor: false,
  defaultAPR: "24.99",
  trackRothContributions: false,
  track401k: false,
  trackHSA: false,
  trackCrypto: false,
  aiProvider: "backend",
  pinEnabled: false,
  lockTimeout: 0,
  useFaceId: false,
  autoBackupInterval: "off",
} as const;

const INITIAL_VALUE_ORIGINS = {
  payFrequency: "recommended",
  payday: "recommended",
  incomeType: "recommended",
  paycheckDepositAccount: "recommended",
  currencyCode: "device",
  differentPaycheckOrdinal: "recommended",
  isContractor: "recommended",
  defaultAPR: "recommended",
  trackRothContributions: "recommended",
  track401k: "recommended",
  trackHSA: "recommended",
  trackCrypto: "recommended",
  aiProvider: "recommended",
  pinEnabled: "recommended",
  lockTimeout: "recommended",
  useFaceId: "recommended",
  autoBackupInterval: "recommended",
} as const satisfies Record<SetupDefaultKey, SetupValueOrigin>;

export type SetupValueOrigins = Partial<Record<SetupDefaultKey, SetupValueOrigin>>;

export function createInitialValueOrigins(): SetupValueOrigins {
  return { ...INITIAL_VALUE_ORIGINS };
}

export function createRestoredValueOrigins(value: Record<string, unknown>): SetupValueOrigins {
  const restored: SetupValueOrigins = {};
  for (const key of Object.keys(SETUP_DEFAULT_VALUES) as SetupDefaultKey[]) {
    if (value[key] !== undefined && value[key] !== null && value[key] !== "") restored[key] = "restored";
  }
  return restored;
}

export function sanitizeSetupValueOrigins(value: unknown): SetupValueOrigins {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const validOrigins = new Set<SetupValueOrigin>(["restored", "device", "contextual", "recommended", "user"]);
  const sanitized: SetupValueOrigins = {};
  for (const key of Object.keys(SETUP_DEFAULT_VALUES) as SetupDefaultKey[]) {
    const origin = (value as Record<string, unknown>)[key];
    if (typeof origin === "string" && validOrigins.has(origin as SetupValueOrigin)) {
      sanitized[key] = origin as SetupValueOrigin;
    }
  }
  return sanitized;
}

export function markSetupDefaultUserChosen(origins: SetupValueOrigins, key: PropertyKey): SetupValueOrigins {
  if (typeof key !== "string" || !(key in SETUP_DEFAULT_VALUES)) return origins;
  return { ...origins, [key]: "user" };
}
