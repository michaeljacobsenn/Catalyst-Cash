import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { signCatalogEnvelope } from "../../../shared/catalogEnvelopeSignature.js";
import {
  ACCEPTED_RELEASE_FLOOR_KEY,
  FLOOR_DECISION,
  FLOOR_STATE,
  __resetSessionFloorForTests,
  compareToAcceptedFloor,
  evaluateCandidateAgainstFloor,
  readAcceptedReleaseFloor,
  recordAcceptedRelease,
  releaseOrderingIdentity,
} from "./acceptedReleaseFloor.js";

const subtle = webcrypto.subtle;

function memoryStorage(seed = {}) {
  const map = new Map(Object.entries(seed));
  return {
    map,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
  };
}

/** A storage that accepts writes and silently drops them. */
function amnesiacStorage() {
  return { getItem: () => null, setItem: () => {}, removeItem: () => {} };
}

// Ephemeral, test-only key material. It exercises the real verifier and
// confers no issuer evidence, production authority or delivery proof.
let privateKeyPkcs8;

async function signedEnvelope({ reviewedAt = "2026-09-06", version = "v3", releaseId = "rel-3", body = { CARD_ART: { a: 1 } } } = {}) {
  return signCatalogEnvelope(
    { reviewedAt, version, RECORD_CURRENTNESS: { releaseId }, ...body },
    { keyId: "test-key", privateKeyPkcs8, subtle },
  );
}

let storage;

beforeEach(async () => {
  __resetSessionFloorForTests();
  storage = memoryStorage();
  if (!privateKeyPkcs8) {
    const pair = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const exported = new Uint8Array(await subtle.exportKey("pkcs8", pair.privateKey));
    privateKeyPkcs8 = Buffer.from(exported).toString("base64url");
  }
});

afterEach(() => {
  __resetSessionFloorForTests();
});

describe("identity is bound to signed content, not to labels", () => {
  it("gives two payloads with identical labels different identities", async () => {
    // The probe that broke the first version: change the payload, keep the
    // date, version and releaseId, and it compared equal.
    const one = await releaseOrderingIdentity(await signedEnvelope({ body: { CARD_ART: { a: 1 } } }), { subtle });
    const two = await releaseOrderingIdentity(await signedEnvelope({ body: { CARD_ART: { a: 999 } } }), { subtle });
    expect(one.reviewedAt).toBe(two.reviewedAt);
    expect(one.version).toBe(two.version);
    expect(one.releaseId).toBe(two.releaseId);
    expect(one.contentDigest).not.toBe(two.contentDigest);
  });

  it("gives the same payload the same identity every time", async () => {
    const envelope = await signedEnvelope();
    const first = await releaseOrderingIdentity(envelope, { subtle });
    const second = await releaseOrderingIdentity(envelope, { subtle });
    expect(first.contentDigest).toBe(second.contentDigest);
    expect(first.contentDigest).toMatch(/^[a-f0-9]{64}$/);
  });

  it("refuses an identity it cannot digest", async () => {
    // Without a content digest nothing distinguishes two payloads wearing the
    // same labels, so no identity is better than a weak one.
    expect(await releaseOrderingIdentity(await signedEnvelope(), { subtle: null })).toBeNull();
    expect(await releaseOrderingIdentity({ reviewedAt: "2026-09-06" }, { subtle })).toBeNull();
    expect(await releaseOrderingIdentity({ reviewedAt: "" }, { subtle })).toBeNull();
  });
});

describe("an unreadable floor is not an absent floor", () => {
  it("refuses a rollback when the durable record is corrupt", async () => {
    // The probe: accept v3, corrupt the floor, present v2. This returned
    // refuse:false, so damaging one localStorage value turned the protection
    // off entirely.
    await recordAcceptedRelease(await signedEnvelope(), { storage, subtle });
    __resetSessionFloorForTests();
    storage.setItem(ACCEPTED_RELEASE_FLOOR_KEY, "{ truncated");
    const older = await signedEnvelope({ reviewedAt: "2026-09-05", version: "v2", releaseId: "rel-2" });
    expect(await evaluateCandidateAgainstFloor(older, { storage, subtle })).toMatchObject({
      refuse: true,
      decision: FLOOR_DECISION.DOWNGRADE_UNKNOWN,
    });
  });

  it("does not coerce a null timestamp into the epoch", async () => {
    // Number(null) is 0, which read as "accepted at the epoch" and made every
    // candidate look newer.
    const corrupt = memoryStorage({ [ACCEPTED_RELEASE_FLOOR_KEY]: JSON.stringify({ reviewedAt: null, contentDigest: "a".repeat(64) }) });
    expect(readAcceptedReleaseFloor(corrupt).state).toBe(FLOOR_STATE.UNREADABLE);
    expect(await evaluateCandidateAgainstFloor(await signedEnvelope(), { storage: corrupt, subtle })).toMatchObject({
      refuse: true,
      decision: FLOOR_DECISION.DOWNGRADE_UNKNOWN,
    });
  });

  it("rejects a stored floor whose fields are the wrong shape", () => {
    for (const value of [
      JSON.stringify({ reviewedAt: "2026-09-06", contentDigest: "a".repeat(64) }),
      JSON.stringify({ reviewedAt: 1, contentDigest: "not-a-digest" }),
      JSON.stringify({ reviewedAt: 1, contentDigest: "a".repeat(64), version: "has spaces" }),
      JSON.stringify([1, 2, 3]),
      "null",
    ]) {
      expect(readAcceptedReleaseFloor(memoryStorage({ [ACCEPTED_RELEASE_FLOOR_KEY]: value })).state)
        .toBe(FLOOR_STATE.UNREADABLE);
    }
  });

  it("keeps protecting the session when the durable record disappears", async () => {
    // A floor this session established is not forgotten because storage was
    // cleared underneath it.
    await recordAcceptedRelease(await signedEnvelope(), { storage, subtle });
    storage.removeItem(ACCEPTED_RELEASE_FLOOR_KEY);
    const reading = readAcceptedReleaseFloor(storage);
    expect(reading.state).toBe(FLOOR_STATE.UNREADABLE);
    expect(reading.floor).not.toBeNull();
    const older = await signedEnvelope({ reviewedAt: "2026-09-05", version: "v2", releaseId: "rel-2" });
    expect((await evaluateCandidateAgainstFloor(older, { storage, subtle })).decision)
      .toBe(FLOOR_DECISION.OLDER_THAN_ACCEPTED);
  });

  it("permits a first release when nothing has ever been accepted", async () => {
    expect(readAcceptedReleaseFloor(storage).state).toBe(FLOOR_STATE.ABSENT);
    expect(await evaluateCandidateAgainstFloor(await signedEnvelope(), { storage, subtle })).toMatchObject({
      refuse: false,
      decision: FLOOR_DECISION.NO_FLOOR,
    });
  });

  it("treats a throwing storage as unknown rather than absent", async () => {
    const hostile = { getItem: () => { throw new Error("blocked"); }, setItem: () => {}, removeItem: () => {} };
    expect(readAcceptedReleaseFloor(hostile).state).toBe(FLOOR_STATE.UNREADABLE);
  });
});

describe("ordering against a known floor", () => {
  it("refuses a signed release older than the accepted one", async () => {
    await recordAcceptedRelease(await signedEnvelope(), { storage, subtle });
    const older = await signedEnvelope({ reviewedAt: "2026-09-05", version: "v2", releaseId: "rel-2" });
    expect((await evaluateCandidateAgainstFloor(older, { storage, subtle })).decision)
      .toBe(FLOOR_DECISION.OLDER_THAN_ACCEPTED);
  });

  it("accepts a genuinely newer release", async () => {
    await recordAcceptedRelease(await signedEnvelope(), { storage, subtle });
    const newer = await signedEnvelope({ reviewedAt: "2026-09-20", version: "v4", releaseId: "rel-4" });
    expect((await evaluateCandidateAgainstFloor(newer, { storage, subtle })).decision).toBe(FLOOR_DECISION.NEWER);
  });

  it("treats the identical bytes as unchanged, whatever the signature", async () => {
    // ECDSA is randomised, so the same payload signed twice differs in its
    // signature. The content digest is over the signed payload, not the
    // signature, so an unchanged release stays unchanged.
    const first = await signedEnvelope();
    await recordAcceptedRelease(first, { storage, subtle });
    const resigned = await signedEnvelope();
    expect(resigned.signature.value).not.toBe(first.signature.value);
    expect((await evaluateCandidateAgainstFloor(resigned, { storage, subtle })).decision)
      .toBe(FLOOR_DECISION.SAME_RELEASE);
  });

  it("refuses same-labelled content that is not the same release", async () => {
    await recordAcceptedRelease(await signedEnvelope({ body: { CARD_ART: { a: 1 } } }), { storage, subtle });
    const impostor = await signedEnvelope({ body: { CARD_ART: { a: 999 } } });
    expect(await evaluateCandidateAgainstFloor(impostor, { storage, subtle })).toMatchObject({
      refuse: true,
      decision: FLOOR_DECISION.CONTENT_CONFLICT,
    });
  });

  it("refuses a candidate it cannot identify", () => {
    expect(compareToAcceptedFloor(null, { state: FLOOR_STATE.VALID, floor: { reviewedAt: 1, contentDigest: "a" } }))
      .toBe(FLOOR_DECISION.UNORDERABLE);
  });
});

describe("committing the floor", () => {
  it("records a release and reads it back", async () => {
    const envelope = await signedEnvelope();
    const outcome = await recordAcceptedRelease(envelope, { storage, subtle });
    expect(outcome.recorded).toBe(true);
    expect(readAcceptedReleaseFloor(storage).floor.contentDigest).toBe(outcome.floor.contentDigest);
  });

  it("refuses a write that would lower the floor", async () => {
    await recordAcceptedRelease(await signedEnvelope(), { storage, subtle });
    const older = await signedEnvelope({ reviewedAt: "2026-08-01", version: "v1", releaseId: "rel-1" });
    expect(await recordAcceptedRelease(older, { storage, subtle }))
      .toMatchObject({ recorded: false, reason: "WOULD_LOWER_THE_FLOOR" });
  });

  it("refuses to pick a winner between two same-dated conflicting releases", async () => {
    await recordAcceptedRelease(await signedEnvelope({ body: { CARD_ART: { a: 1 } } }), { storage, subtle });
    const sibling = await signedEnvelope({ body: { CARD_ART: { a: 2 } } });
    expect(await recordAcceptedRelease(sibling, { storage, subtle }))
      .toMatchObject({ recorded: false, reason: "CONFLICTS_WITH_THE_RECORDED_FLOOR" });
  });

  it("does not report success when there is no storage at all", async () => {
    // The optional call did nothing and the function said recorded: true.
    expect(await recordAcceptedRelease(await signedEnvelope(), { storage: undefined, subtle }))
      .toMatchObject({ recorded: false, reason: "STORAGE_UNAVAILABLE" });
  });

  it("does not report success when the write is silently dropped", async () => {
    expect(await recordAcceptedRelease(await signedEnvelope(), { storage: amnesiacStorage(), subtle }))
      .toMatchObject({ recorded: false, reason: "WRITE_NOT_OBSERVED" });
  });

  it("does not report success when the write throws", async () => {
    const failing = { getItem: () => null, setItem: () => { throw new Error("quota"); }, removeItem: () => {} };
    expect(await recordAcceptedRelease(await signedEnvelope(), { storage: failing, subtle }))
      .toMatchObject({ recorded: false, reason: "STORAGE_UNAVAILABLE" });
  });

  it("leaves the session floor unraised when the commit failed", async () => {
    // An in-memory floor must never claim more than the disk does.
    await recordAcceptedRelease(await signedEnvelope(), { storage: amnesiacStorage(), subtle });
    expect(readAcceptedReleaseFloor(memoryStorage()).state).toBe(FLOOR_STATE.ABSENT);
  });
});
