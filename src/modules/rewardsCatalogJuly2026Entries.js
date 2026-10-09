export const REWARDS_CATALOG_JULY_2026_ENTRIES = {
  "Prime Business Card": {
    currency: "CASH", "catch-all": 1,
    aliases: ["Prime Business World Elite Mastercard"],
    caps: { amazon_business: { amount: 150000, period: "year" } },
    bonusRules: [
      { merchantBrands: ["amazon", "aws", "wholefoods"], multiplier: 5, capKey: "amazon_business" },
    ],
    source: "https://www.usbank.com/business-banking/business-credit-cards/amazon-business-credit-cards.html",
    lastReviewed: "2026-07-18",
    notes: "Current U.S. Bank Prime Business Card terms: 5% at Amazon.com, Amazon Business, AWS, and Whole Foods Market on the first $150,000 each calendar year, then 1%; 1% otherwise. The separate 2% top-three-spend and 5% U.S. Bank Travel Center features are not automatically modeled because current transaction data cannot identify those conditions safely."
  },
  "U.S. Bank Amazon Business Card": {
    currency: "CASH", "catch-all": 1,
    aliases: ["Amazon Business World Elite Mastercard", "U.S. Bank Amazon Business World Elite Mastercard"],
    caps: { amazon_business: { amount: 150000, period: "year" } },
    bonusRules: [
      { merchantBrands: ["amazon", "aws", "wholefoods"], multiplier: 3, capKey: "amazon_business" },
    ],
    source: "https://www.usbank.com/business-banking/business-credit-cards/amazon-business-credit-cards.html",
    lastReviewed: "2026-07-18",
    notes: "Current U.S. Bank Amazon Business Card terms: 3% at Amazon.com, Amazon Business, AWS, and Whole Foods Market on the first $150,000 each calendar year, then 1%; 1% otherwise. The separate 2% top-three-spend and 3% U.S. Bank Travel Center features are not automatically modeled because current transaction data cannot identify those conditions safely."
  },
  "Amazon Business Prime Card": {
    currency: "CASH", dining: 2, gas: 2, "catch-all": 1,
    aliases: ["Amazon Business Prime American Express Card", "Amazon Business Prime Amex"],
    caps: { amazon_business: { amount: 120000, period: "year" } },
    bonusRules: [
      { merchantBrands: ["amazon", "aws", "wholefoods"], multiplier: 5, capKey: "amazon_business" },
    ],
    source: "https://www.americanexpress.com/us/customer-service/faq.amazon-program-update.html",
    lastReviewed: "2026-07-18",
    notes: "Legacy American Express product through August 13, 2026: 5% at Amazon.com, Amazon Business, AWS, and Whole Foods Market with eligible Prime up to the issuer cap; 2% at U.S. restaurants and gas stations; and 1% otherwise. The separate 2% direct-wireless feature is not automatically modeled."
  },
  "Amazon Business Card": {
    currency: "CASH", dining: 2, gas: 2, "catch-all": 1,
    aliases: ["Amazon Business American Express Card", "Amazon Business Amex"],
    caps: { amazon_business: { amount: 120000, period: "year" } },
    bonusRules: [
      { merchantBrands: ["amazon", "aws", "wholefoods"], multiplier: 3, capKey: "amazon_business" },
    ],
    source: "https://www.americanexpress.com/us/customer-service/faq.amazon-program-update.html",
    lastReviewed: "2026-07-18",
    notes: "Legacy American Express product through August 13, 2026: 3% at Amazon.com, Amazon Business, AWS, and Whole Foods Market up to the issuer cap; 2% at U.S. restaurants and gas stations; and 1% otherwise. The separate 2% direct-wireless feature is not automatically modeled."
  },
  "T-Mobile Visa": {
    currency: "TMOBILE_REWARDS", "catch-all": 2,
    aliases: ["T-Mobile Visa Signature", "T Mobile Visa", "T Mobile Visa Signature"],
    source: "https://www.capitalone.com/credit-cards/t-mobile/",
    lastReviewed: "2026-07-18",
    notes: "2% in T-Mobile Rewards on eligible purchases. Qualifying phones, devices, and accessories at T-Mobile earn 5%, but Catalyst does not apply that rate automatically because merchant and MCC data cannot distinguish them safely from excluded wireless service, fees, prepaid service, or equipment-installment payments."
  },
};
