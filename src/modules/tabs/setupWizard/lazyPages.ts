import { lazy } from "react";

export const LazyPageImport = lazy(() => import("./PageImport.js"));
export const LazyPageIntent = lazy(() =>
  import("./PageIntent.js").then((mod) => ({ default: mod.PageIntent }))
);
export const LazyPageDebts = lazy(() =>
  import("./PageDebts.js").then((mod) => ({ default: mod.PageDebts }))
);
export const LazyPageSubscriptions = lazy(() =>
  import("./PageSubscriptions.js").then((mod) => ({ default: mod.PageSubscriptions }))
);
export const LazyPageCards = lazy(() =>
  import("./PageCards.js").then((mod) => ({ default: mod.PageCards }))
);
export const LazyPageSafety = lazy(() =>
  import("./PageSafety.js").then((mod) => ({ default: mod.PageSafety }))
);
export const LazyPageWealth = lazy(() =>
  import("./PageWealth.js").then((mod) => ({ default: mod.PageWealth }))
);
export const LazyPagePlanPreview = lazy(() =>
  import("./PagePlanPreview.js").then((mod) => ({ default: mod.PagePlanPreview }))
);
export const LazyPageProfile = lazy(() =>
  import("./PageProfile.js").then((mod) => ({ default: mod.PageProfile }))
);
export const LazyPagePass1 = lazy(() =>
  import("./PagePass1.js").then((mod) => ({ default: mod.PagePass1 }))
);
export const LazyPagePass2 = lazy(() =>
  import("./PagePass2.js").then((mod) => ({ default: mod.PagePass2 }))
);
export const LazyPagePass3 = lazy(() =>
  import("./PagePass3.js").then((mod) => ({ default: mod.PagePass3 }))
);
export const LazyPageTrialOffer = lazy(() =>
  import("./PageTrialOffer.js").then((mod) => ({ default: mod.PageTrialOffer }))
);
export const LazyPageDone = lazy(() =>
  import("./PageDone.js").then((mod) => ({ default: mod.PageDone }))
);
