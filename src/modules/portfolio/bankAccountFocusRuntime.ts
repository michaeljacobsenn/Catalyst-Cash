import { prefersReducedMotion } from "../components/motion.js";

const RETRY_DELAY_MS = 80;
const MAX_ATTEMPTS = 5;

function focusTarget(target: HTMLElement | null | undefined, onFocused?: () => void) {
  if (!target) return false;
  target.scrollIntoView?.({
    behavior: prefersReducedMotion() ? "auto" : "smooth",
    block: "center",
  });
  target.focus({ preventScroll: true });
  onFocused?.();
  return true;
}

function findSavingsHeader() {
  return Array.from(document.querySelectorAll<HTMLElement>("[data-portfolio-category-row='true']"))
    .find((candidate) => candidate.textContent?.includes("Savings"));
}

export function scheduleBankAccountOpportunityFocus({
  targetAccountId,
  getAccountTarget,
  onFocused,
}: {
  targetAccountId?: string;
  getAccountTarget: (accountId: string) => HTMLElement | null | undefined;
  onFocused?: () => void;
}) {
  let cancelled = false;
  let timer = 0;
  let targetAttempts = 0;
  let fallbackAttempts = 0;

  const focusFallback = () => {
    if (cancelled || focusTarget(findSavingsHeader(), onFocused)) return;
    fallbackAttempts += 1;
    if (fallbackAttempts < MAX_ATTEMPTS) {
      timer = window.setTimeout(focusFallback, RETRY_DELAY_MS);
    }
  };
  const focusAccount = () => {
    if (cancelled) return;
    if (targetAccountId && focusTarget(getAccountTarget(targetAccountId), onFocused)) return;
    targetAttempts += 1;
    if (targetAccountId && targetAttempts < MAX_ATTEMPTS) {
      timer = window.setTimeout(focusAccount, RETRY_DELAY_MS);
      return;
    }
    if (targetAccountId) {
      window.toast?.info?.("That savings account view changed. Showing current savings instead.");
    }
    focusFallback();
  };

  timer = window.setTimeout(focusAccount, RETRY_DELAY_MS);
  return () => {
    cancelled = true;
    window.clearTimeout(timer);
  };
}
