// Source-backed U.S. retirement and public-benefit policy facts.
// These are informational planning guardrails, not individualized legal or tax advice.

export const RETIREMENT_AND_PUBLIC_BENEFIT_POLICY = Object.freeze({
  US: Object.freeze({
    socialSecurityRetirement: Object.freeze({
      earliestApplicationAge: 62,
      latestIncreaseAge: 70,
      summary: "Monthly retirement benefits can generally start from age 62 through 70 and increase the longer an eligible worker waits, up to age 70.",
      sourceUrl: "https://www.ssa.gov/retirement/plan-for-retirement",
      verifiedAt: "2026-07-26",
      status: "current",
    }),
    medicareInitialEnrollment: Object.freeze({
      typicalEligibilityAge: 65,
      windowMonths: 7,
      monthsBeforeEligibilityMonth: 3,
      monthsAfterEligibilityMonth: 3,
      summary: "The initial enrollment period generally spans the three months before, the month of, and the three months after turning 65; exceptions and special enrollment periods apply.",
      sourceUrl: "https://www.medicare.gov/basics/get-started-with-medicare/sign-up/when-does-medicare-coverage-start",
      verifiedAt: "2026-07-26",
      status: "current",
    }),
    requiredMinimumDistributions: Object.freeze({
      generalStartingAge: 73,
      summary: "Traditional IRAs and many retirement plans generally require distributions beginning at age 73, with account-type, employment, ownership, beneficiary, and other exceptions.",
      sourceUrl: "https://www.irs.gov/retirement-plans/retirement-plan-and-ira-required-minimum-distributions-faqs",
      verifiedAt: "2026-07-26",
      status: "current",
    }),
  }),
});
