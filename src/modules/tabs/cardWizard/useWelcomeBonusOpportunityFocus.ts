import { useNavigation } from "../../contexts/NavigationContext.js";

export interface WelcomeBonusOpportunityFocus {
  bonusId: string;
  nonce: string | number;
  intent?: "confirm_payout";
}

export function useWelcomeBonusOpportunityFocus(enabled: boolean) {
  const { navState, clearNavState } = useNavigation();
  const focusRequest = enabled
    ? (navState as {
        welcomeBonusFocus?: WelcomeBonusOpportunityFocus | null;
      } | null)?.welcomeBonusFocus || null
    : null;
  return [focusRequest, clearNavState] as const;
}
