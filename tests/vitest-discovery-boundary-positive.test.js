import { expect, test } from "vitest";

const POSITIVE_CONTROL_MARKER = "VITEST_INTENDED_TEST_ROOT_POSITIVE_CONTROL_EXECUTED";

test("Vitest discovers the intended tests root", () => {
  if (globalThis.process?.env?.VITEST_DISCOVERY_BOUNDARY_CHILD === "1") {
    globalThis.console?.log(POSITIVE_CONTROL_MARKER);
  }
  expect(true).toBe(true);
});
