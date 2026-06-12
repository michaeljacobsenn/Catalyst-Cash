import { describe, expect, it } from "vitest";

import { parseStoredJson } from "./json.js";

describe("worker parseStoredJson", () => {
  it("returns parsed objects and preserves the supplied fallback for blank or invalid JSON", () => {
    const fallback = { safe: true };

    expect(parseStoredJson('{"ok":true}', fallback)).toEqual({ ok: true });
    expect(parseStoredJson("", fallback)).toBe(fallback);
    expect(parseStoredJson("not-json", fallback)).toBe(fallback);
  });
});
