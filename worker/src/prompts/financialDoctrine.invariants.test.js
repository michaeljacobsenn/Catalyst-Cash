import { describe, expect, it } from "vitest";
import {
  COACHING_VOICE,
  COACHING_VOICE_COMPACT,
  GATE_ENFORCEMENT,
  GATE_ENFORCEMENT_COMPACT,
  PUNCTUATION_DISCIPLINE,
  renderAuditDoctrineSection,
  renderChatDoctrineSection,
} from "./financialDoctrine.js";

// Doctrine-drift guard: the full and _COMPACT variants are hand-maintained pairs.
// Every invariant below must hold in BOTH variants so the pair cannot silently
// diverge on load-bearing content. These are keyword tripwires, not semantic
// checks — an approved doctrine edit that rewords past a keyword must update
// this table in the same PR.

const GATE_INVARIANTS = [
  ["supremacy clause", /GATE PROHIBITION SUPERSEDES USER QUESTION/],
  ["forbidden topic: investing", /investing/i],
  ["forbidden topic: index funds", /index funds/i],
  ["forbidden topic: 401k", /401k/i],
  ["forbidden topic: Roth", /\bRoth\b/],
  ["forbidden topic: brokerage", /brokerage/i],
  ["forbidden topic: IRA", /\bIRA\b/],
  ["forbidden topic: employer match", /\bmatch\b/i],
  ["forbidden topic: retirement", /retirement/i],
  ["forbidden topic: market", /\bmarket\b/i],
  ["gate state: blocked", /\bblocked\b/],
  ["gate state: match_only", /match_only/],
  ["gate state: open", /\bopen\b/i],
  ["invisibility rule", /invisible/i],
  ["no sequencing", /sequenc/i],
  ["no deferral", /defer/i],
  ["no allusion", /allud/i],
  ["blockReason constrained to the cash/floor problem", /blockReason/],
  ["surplusTarget constrained to the cash destination", /surplusTarget/],
  ["nextAction constrained to the floor/reserve action", /nextAction/],
  ["match_only limited to employer match", /employer match/i],
];

const VOICE_INVARIANTS = [
  ["voice identity", /sharp friend who knows every charge on the statement/],
  ["specificity: real dollars", /dollar/i],
  ["brevity: 3-4 short sentences", /3-4 short sentences/],
  ["plain spoken register", /spoken English/i],
  ["contractions", /contraction/i],
  ["single action stated plainly", /action plainly/],
  ["at most one closing beat", /at most one/i],
  ["closing beat/line", /closing/i],
  ["kill list: em-dashes", /em-dash/i],
  ["kill list: enumerated scaffolding", /enumerated scaffolding/i],
  ["kill list: disclaimer preambles", /disclaimer preambles/i],
  ["kill list: sign-offs", /sign-offs/i],
  ["kill list: run-ons", /run-on/i],
  ["kill list: marketing language", /marketing/i],
  ["kill list: relationship language", /relationship language/i],
  ["kill list: hedging filler", /hedging filler/i],
];

describe("GATE_ENFORCEMENT pair invariants", () => {
  for (const [name, pattern] of GATE_INVARIANTS) {
    it(`keeps "${name}" in both variants`, () => {
      expect(GATE_ENFORCEMENT).toMatch(pattern);
      expect(GATE_ENFORCEMENT_COMPACT).toMatch(pattern);
    });
  }
});

describe("COACHING_VOICE pair invariants", () => {
  for (const [name, pattern] of VOICE_INVARIANTS) {
    it(`keeps "${name}" in both variants`, () => {
      expect(COACHING_VOICE).toMatch(pattern);
      expect(COACHING_VOICE_COMPACT).toMatch(pattern);
    });
  }
});

describe("doctrine selection wiring", () => {
  it("compact rendering selects the _COMPACT variants", () => {
    const sections = renderAuditDoctrineSection({ compact: true });
    expect(sections.gateEnforcement).toContain(GATE_ENFORCEMENT_COMPACT);
    expect(sections.gateEnforcement).not.toContain(GATE_ENFORCEMENT);
    expect(sections.coachingVoice).toContain(COACHING_VOICE_COMPACT);
    expect(sections.coachingVoice).toContain(PUNCTUATION_DISCIPLINE);
  });

  it("full rendering selects the full variants", () => {
    const sections = renderAuditDoctrineSection({ compact: false });
    expect(sections.gateEnforcement).toContain(GATE_ENFORCEMENT);
    expect(sections.coachingVoice).toContain(COACHING_VOICE);
    expect(sections.coachingVoice).toContain(PUNCTUATION_DISCIPLINE);
  });

  it("chat rendering follows the same selection", () => {
    expect(renderChatDoctrineSection({ compact: true }).gateEnforcement).toContain(GATE_ENFORCEMENT_COMPACT);
    expect(renderChatDoctrineSection({}).gateEnforcement).toContain(GATE_ENFORCEMENT);
  });

  it("compact variants stay materially shorter than their full siblings", () => {
    expect(GATE_ENFORCEMENT_COMPACT.length).toBeLessThan(GATE_ENFORCEMENT.length * 0.5);
    expect(COACHING_VOICE_COMPACT.length).toBeLessThan(COACHING_VOICE.length * 0.5);
  });
});
