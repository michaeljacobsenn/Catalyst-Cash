import { describe, expect, it, vi } from "vitest";

import {
  getUnlimitedActorIds,
  isUnlimitedActor,
  logUnlimitedActorBypass,
  parseUnlimitedActorIds,
} from "./unlimitedActor.js";

describe("unlimited actor helpers", () => {
  it("parses comma separated actor ids and filters blanks", () => {
    expect(parseUnlimitedActorIds(" actor_one, ,actor_two ,, actor_three ")).toEqual([
      "actor_one",
      "actor_two",
      "actor_three",
    ]);
    expect(parseUnlimitedActorIds("")).toEqual([]);
    expect(parseUnlimitedActorIds(null)).toEqual([]);
  });

  it("matches exact verified actor ids only", () => {
    const env = { UNLIMITED_ACTOR_IDS: "actor_founder,actor_other" };

    expect(isUnlimitedActor(env, "actor_founder")).toBe(true);
    expect(isUnlimitedActor(env, "actor")).toBe(false);
    expect(isUnlimitedActor(env, "actor_founder_extra")).toBe(false);
    expect(isUnlimitedActor(env, "")).toBe(false);
    expect(isUnlimitedActor({ UNLIMITED_ACTOR_IDS: ",,," }, "")).toBe(false);
    expect(isUnlimitedActor({}, "actor_founder")).toBe(false);
  });

  it("keeps the legacy Plaid env as opt-in transition input", () => {
    const env = { PLAID_UNLIMITED_EXCHANGE_ACTOR_IDS: "actor_legacy" };

    expect(isUnlimitedActor(env, "actor_legacy")).toBe(false);
    expect(isUnlimitedActor(env, "actor_legacy", { includeLegacyPlaid: true })).toBe(true);
    expect(getUnlimitedActorIds(env, { includeLegacyPlaid: true })).toEqual(["actor_legacy"]);
  });

  it("emits auditable bypass logs without logging blanks", () => {
    const workerLog = vi.fn();

    logUnlimitedActorBypass(workerLog, {}, {
      actorId: "actor_founder",
      subsystem: "ai",
      limit: "chat-cap",
      detail: "ok",
    });
    logUnlimitedActorBypass(workerLog, {}, { actorId: "", subsystem: "ai", limit: "chat-cap" });

    expect(workerLog).toHaveBeenCalledTimes(1);
    expect(workerLog.mock.calls[0][2]).toBe("unlimited-actor-bypass");
    expect(workerLog.mock.calls[0][4]).toMatchObject({
      actorId: "actor_founder",
      subsystem: "ai",
      limit: "chat-cap",
    });
  });
});
