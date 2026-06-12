import { getEducationConfig } from "./appConfig.js";
import { DEFAULT_EDUCATION_CONFIG, sanitizeEducationConfig } from "./educationDefaults.js";

export interface CatalystMethodStep {
  id: "brief" | "act" | "repeat";
  title: string;
  body: string;
  glyph: string;
}

export interface EducationCopy {
  methodTitle: string;
  guideIntro: string;
  methodSteps: CatalystMethodStep[];
  tips: Record<string, string>;
}

interface EducationMethodStepCopy {
  title: string;
  body: string;
}

const BRIEF_METHOD_META = { id: "brief", glyph: "📋" } as const;
const ACT_METHOD_META = { id: "act", glyph: "🎯" } as const;
const REPEAT_METHOD_META = { id: "repeat", glyph: "🔁" } as const;
const CATALYST_METHOD_STEP_META = [BRIEF_METHOD_META, ACT_METHOD_META, REPEAT_METHOD_META] as const;
const BAKED_METHOD_STEPS: readonly EducationMethodStepCopy[] = DEFAULT_EDUCATION_CONFIG.methodSteps;
const FIRST_BAKED_METHOD_STEP: EducationMethodStepCopy = BAKED_METHOD_STEPS[0] || {
  title: "Brief",
  body: "Start from the profile, accounts, cards, and subscriptions you choose to keep in Catalyst.",
};

function getStepMeta(index: number) {
  return CATALYST_METHOD_STEP_META[index] || BRIEF_METHOD_META;
}

function getBakedStep(index: number): EducationMethodStepCopy {
  return BAKED_METHOD_STEPS[index] || FIRST_BAKED_METHOD_STEP;
}

export const CATALYST_METHOD_EYEBROW = "How Catalyst works";
export const CATALYST_METHOD_TITLE = DEFAULT_EDUCATION_CONFIG.methodTitle;
export const CATALYST_METHOD_DESCRIPTION = DEFAULT_EDUCATION_CONFIG.guideIntro;
export const CATALYST_METHOD_LOOP_GLYPH = REPEAT_METHOD_META.glyph;

export const CATALYST_METHOD_STEPS: CatalystMethodStep[] = BAKED_METHOD_STEPS.map((step, index) => ({
  ...getStepMeta(index),
  title: step.title,
  body: step.body,
}));

export function getEducationCopy(): EducationCopy {
  const education = sanitizeEducationConfig(getEducationConfig());
  return {
    methodTitle: education.methodTitle || DEFAULT_EDUCATION_CONFIG.methodTitle,
    guideIntro: education.guideIntro || DEFAULT_EDUCATION_CONFIG.guideIntro,
    methodSteps: CATALYST_METHOD_STEP_META.map((meta, index) => {
      const fallback = getBakedStep(index);
      const step = education.methodSteps?.[index] || fallback;
      return {
        ...meta,
        title: step.title || fallback.title,
        body: step.body || fallback.body,
      };
    }),
    tips: (education.tips || {}) as Record<string, string>,
  };
}
