// Context rehydrates load fresh objects/arrays from storage on every
// foreground resume. When the content is unchanged, keep the previous
// identity so downstream effects and memos keyed on these values don't
// re-fire app-wide.
export function keepIdentityIfEqual<T>(previous: T, next: T): T {
  if (previous === next) return previous;
  try {
    return JSON.stringify(previous) === JSON.stringify(next) ? previous : next;
  } catch {
    return next;
  }
}
