// Foreign objects cannot obtain the binder's private closed TEST metadata or capture brand.
import assert from "node:assert/strict";
import { it } from "vitest";
import { prepareOriginalPilotTestStartupEnvironment, inspectOriginalPilotTestStartupEnvironment,
  inspectOriginalPilotTestStartupBinding, isOriginalPilotTestStartupCapture } from "./freshness-pilot-environment.mjs";
for (const kind of ["missing", "copy", "serialized", "proxy"]) it("refuses " + kind + " environment without inspecting or calling supplied properties", async () => {
  let hooks = 0;
  const target = { captureAttempt: () => { hooks++; }, close: () => { hooks++; } };
  const supplied = kind === "missing" ? undefined : kind === "serialized" ? JSON.parse(JSON.stringify(target))
    : kind === "proxy" ? new Proxy(target, { get() { hooks++; }, ownKeys() { hooks++; return []; } }) : { ...target };
  await assert.rejects(() => prepareOriginalPilotTestStartupEnvironment(supplied), /ORIGINAL_STARTUP_ENVIRONMENT_REQUIRED/);
  assert.throws(() => inspectOriginalPilotTestStartupEnvironment(supplied), /ORIGINAL_STARTUP_ENVIRONMENT_REQUIRED/);
  assert.equal(hooks, 0);
});
it("a callable or serialized binding cannot construct an original capture brand or private metadata", () => {
  let hooks = 0;
  const fake = new Proxy(() => { hooks++; }, { get() { hooks++; } });
  assert.equal(isOriginalPilotTestStartupCapture(fake), false);
  for (const binding of [{}, Object.freeze({}), fake])
    assert.throws(() => inspectOriginalPilotTestStartupBinding(binding), /ORIGINAL_STARTUP_BINDING_REQUIRED/);
  assert.equal(hooks, 0);
});
