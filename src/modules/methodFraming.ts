export interface CatalystMethodStep {
  id: "brief" | "act" | "repeat";
  title: string;
  body: string;
  glyph: string;
}

export const CATALYST_METHOD_EYEBROW = "How Catalyst works";
export const CATALYST_METHOD_TITLE = "A weekly loop, not a one-time checklist.";
export const CATALYST_METHOD_DESCRIPTION =
  "Catalyst turns your setup into a short briefing, gives you a few concrete moves, then carries what changed into the next week.";
export const CATALYST_METHOD_LOOP_GLYPH = "🔁";

export const CATALYST_METHOD_STEPS: CatalystMethodStep[] = [
  {
    id: "brief",
    title: "Brief",
    body: "Start from the profile, accounts, cards, and subscriptions you choose to keep in Catalyst.",
    glyph: "📋",
  },
  {
    id: "act",
    title: "Act",
    body: "Review the prioritized moves Catalyst surfaces, then keep or skip what fits your real life.",
    glyph: "🎯",
  },
  {
    id: "repeat",
    title: "Repeat",
    body: "Mark progress, refresh when things change, and let the next briefing pick up from there.",
    glyph: CATALYST_METHOD_LOOP_GLYPH,
  },
];
