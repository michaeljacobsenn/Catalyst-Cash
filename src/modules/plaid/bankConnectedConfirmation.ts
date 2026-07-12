// Shared trigger for the post-connect "Bank connected" confirmation.
//
// Every Plaid link-success path (setup wizard, dashboard, settings, portfolio)
// fires showBankConnectedConfirmation(...); a single <BankConnectedPopup/>
// mounted at the app root renders it. One beautiful confirmation surface instead
// of the divergent per-tab success toasts that existed before.

export interface BankConnectedConfirmationPayload {
  /** Institution display name from the Plaid connection (e.g. "Chase"). */
  institution?: string | null | undefined;
  /** New accounts imported from this link (cards + bank accounts + investments + debts). */
  importedCount: number;
  /** Possible duplicates held separate for the user to reconcile. */
  ambiguousDuplicateCount?: number;
  /** Invoked when the user taps "Review details"; routes to the import-review surface. */
  onReview?: (() => void) | null;
}

type Listener = (payload: BankConnectedConfirmationPayload) => void;

let activeListener: Listener | null = null;
let pendingPayload: BankConnectedConfirmationPayload | null = null;

/** Fire the confirmation. The latest payload waits for a lazy popup host when needed. */
export function showBankConnectedConfirmation(payload: BankConnectedConfirmationPayload): void {
  if (activeListener) {
    activeListener(payload);
    return;
  }
  pendingPayload = payload;
}

/** Mount hook: the popup host subscribes and returns an unsubscribe. Last mount wins. */
export function subscribeBankConnectedConfirmation(listener: Listener): () => void {
  activeListener = listener;
  if (pendingPayload) {
    const payload = pendingPayload;
    pendingPayload = null;
    listener(payload);
  }
  return () => {
    if (activeListener === listener) activeListener = null;
  };
}
