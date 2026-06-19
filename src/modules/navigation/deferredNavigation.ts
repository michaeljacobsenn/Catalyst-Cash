import type { AppTab, NavViewState } from "../contexts/NavigationContext.js";

export const preloadInputForm = () => import("../tabs/InputForm.js");

export function deferInputNavigation(
  navTo: (newTab: AppTab, viewState?: NavViewState | null) => void,
) {
  const navigate = () => navTo("input");
  void preloadInputForm();
  if (typeof window === "undefined") {
    navigate();
    return;
  }
  if (typeof window.requestAnimationFrame === "function") {
    window.requestAnimationFrame(() => window.setTimeout(navigate, 0));
    return;
  }
  window.setTimeout(navigate, 0);
}
