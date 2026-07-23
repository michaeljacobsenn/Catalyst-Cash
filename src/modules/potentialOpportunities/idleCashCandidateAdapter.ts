import { buildIdleCashYieldOpportunity } from "../idleCashOpportunity.js";

export const buildIdleCashYieldOpportunityForModel = buildIdleCashYieldOpportunity as (input?: {
  accounts?: unknown[];
  referenceDate?: string;
}) => {
  id: string;
  annualDeltaCents: number;
  balanceCents: number;
  sourceEligibleBalanceCents: number;
  capacityLimited: boolean;
  insuranceLimited: boolean;
  currentWeightedApy: number | null;
  benchmarkApy: number;
  benchmarkName: string;
  benchmarkBank: string;
  benchmarkMaxEligibleBalanceCents: number;
  standardCoverageLimitCents: number;
  insuredCapacityCents: number;
  existingBenchmarkDepositCents: number;
  insuredBank: string;
  insuranceCoverageBasis: string;
  insuranceSourceUrl: string;
  asOf: string;
  sourceUrl: string;
  termsUrl: string;
  expiresAt: string;
  eligibleAccountIds: string[];
} | null;
