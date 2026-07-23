export interface PlaidLinkedBalanceEvidence {
  _plaidAccountId?: string;
  _plaidConnectionId?: string;
  _plaidBalance?: number | null;
  _plaidAvailable?: number | null;
  _plaidBalanceObservedAt?: string | null;
  _plaidLastSync?: string | null;
  _plaidManualFallback?: boolean;
}
