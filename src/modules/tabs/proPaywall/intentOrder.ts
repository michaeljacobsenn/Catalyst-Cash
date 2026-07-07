import { useEffect, useMemo, useState } from "react";
import type { OnboardingProfile } from "../../../types/index.js";
import { getPrimaryIntent, INTENTS } from "../../onboarding/intents.js";
import { db } from "../../utils.js";

const FINANCIAL_CONFIG_KEY = "financial-config";

export interface ResolvePaywallPersonalizationInput {
  featureOrder: unknown;
  profile?: Pick<OnboardingProfile, "intents" | "allModules"> | null;
  flagEnabled?: boolean;
}

export interface PaywallPersonalizationResult {
  order: unknown;
  highlight: string;
  applied: boolean;
}

export interface PaywallPersonalizationHookResult extends PaywallPersonalizationResult {
  ready: boolean;
}

function readLocalProfile() {
  try {
    const raw = localStorage.getItem(FINANCIAL_CONFIG_KEY);
    if (!raw) return null;
    const config = JSON.parse(raw);
    return config?.onboardingProfile || null;
  } catch {
    return null;
  }
}

export function resolvePaywallPersonalization({
  featureOrder,
  profile = null,
  flagEnabled = false,
}: ResolvePaywallPersonalizationInput): PaywallPersonalizationResult {
  if (!flagEnabled) return { order: featureOrder, highlight: "", applied: false };

  const primaryIntent = getPrimaryIntent(profile);
  if (!primaryIntent || primaryIntent === "explore") return { order: featureOrder, highlight: "", applied: false };

  const definition = INTENTS[primaryIntent];
  if (!definition?.paywallGroupOrder?.length || !definition.paywallHighlight) {
    return { order: featureOrder, highlight: "", applied: false };
  }

  return {
    order: definition.paywallGroupOrder,
    highlight: definition.paywallHighlight,
    applied: true,
  };
}

export function usePaywallPersonalization(paywallConfig: {
  featureOrder: unknown;
  paywallIntentOrder?: boolean;
}): PaywallPersonalizationHookResult {
  const flagEnabled = paywallConfig.paywallIntentOrder === true;
  const [profile, setProfile] = useState<Pick<OnboardingProfile, "intents" | "allModules"> | null>(() => readLocalProfile());
  const [ready, setReady] = useState(!flagEnabled || Boolean(profile));

  useEffect(() => {
    if (!flagEnabled) {
      setReady(true);
      return;
    }

    let cancelled = false;
    setReady(Boolean(profile));
    db.get(FINANCIAL_CONFIG_KEY)
      .then((config) => {
        if (cancelled) return;
        setProfile(config?.onboardingProfile || null);
      })
      .catch(() => {
        if (!cancelled) setProfile(null);
      })
      .finally(() => {
        if (!cancelled) setReady(true);
      });

    return () => {
      cancelled = true;
    };
  }, [flagEnabled]);

  const personalization = useMemo(
    () => resolvePaywallPersonalization({
      featureOrder: paywallConfig.featureOrder,
      profile,
      flagEnabled,
    }),
    [flagEnabled, paywallConfig.featureOrder, profile]
  );

  return { ...personalization, ready };
}
