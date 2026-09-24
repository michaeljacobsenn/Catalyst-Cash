// Rewards an issuer lets you spend with one merchant only (see src/modules/restrictedRewardCurrencies.js).
// Shared so the app and the Worker describe them from the same reviewed text, never from client input.
// Each program cites the issuer wording that restricts it (retained issuer pages).
export const RESTRICTED_REWARD_CURRENCIES = Object.freeze({
  LLBEAN_BEAN_BUCKS: Object.freeze({
    label: "Bean Bucks",
    redeemableAt: "L.L.Bean",
    restriction: "Redeemable only toward future L.L.Bean purchases (1 Bean Buck = $1 off at L.L.Bean).",
    sourceUrl: "https://www.citi.com/credit-cards/citi-llbean-credit-card",
  }),
  TMOBILE_REWARDS: Object.freeze({
    label: "T-Mobile Rewards",
    redeemableAt: "T-Mobile",
    restriction: "Redeemable only toward a T-Mobile wireless bill or T-Mobile phones, devices and accessories.",
    sourceUrl: "https://www.capitalone.com/credit-cards/t-mobile/",
  }),
});
