import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildAmplitudeEvent,
  forwardToAmplitude,
  getAmplitudeTelemetryProperties,
  sendAmplitudeEvent,
  shouldForwardToAmplitude,
} from "./amplitude.js";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("buildAmplitudeEvent", () => {
  it("maps a telemetry entry to an Amplitude HTTP V2 event", () => {
    const entry = {
      event: "trial_started",
      type: "funnel",
      deviceId: "device-1",
      timestamp: "2026-06-06T12:00:00.000Z",
      context: { tier: "free", environment: "production", app_version: "9.9.9-test", build: "999", is_internal: false },
    };
    const out = buildAmplitudeEvent(entry);
    expect(out).toMatchObject({
      device_id: "device-1",
      event_type: "trial_started",
      time: Date.parse("2026-06-06T12:00:00.000Z"),
      platform: "iOS",
      event_properties: {
        tier: "free",
        environment: "production",
        app_version: "9.9.9-test",
        build: "999",
        is_internal: false,
        event_kind: "funnel",
      },
    });
    expect(out.insert_id).toBe(`device-1:trial_started:${Date.parse("2026-06-06T12:00:00.000Z")}`);
  });

  it("falls back to safe defaults for missing fields", () => {
    const out = buildAmplitudeEvent({});
    expect(out.device_id).toBe("unknown");
    expect(out.event_type).toBe("unknown");
    expect(out.event_properties).toEqual({
      environment: "development",
      app_version: "unknown",
      build: "unknown",
      is_internal: true,
      event_kind: "funnel",
    });
    expect(Number.isFinite(out.time)).toBe(true);
  });

  it("tags support events with event_kind=support", () => {
    const out = buildAmplitudeEvent({ event: "sync_failed", type: "support", deviceId: "d" });
    expect(out.event_properties.event_kind).toBe("support");
  });

  it("uses an explicit insertId when supplied", () => {
    const out = buildAmplitudeEvent({
      event: "subscription_renewed",
      type: "funnel",
      deviceId: "rc:hash:abc123",
      timestamp: "2026-06-06T12:00:00.000Z",
      insertId: "revenuecat:event-1:subscription_renewed",
    });
    expect(out.insert_id).toBe("revenuecat:event-1:subscription_renewed");
  });

  it("normalizes client and server telemetry forwarding properties", () => {
    expect(getAmplitudeTelemetryProperties({
      event: "app_opened",
      deviceId: "device-1",
      context: { environment: "testflight", app_version: "9.9.9-test", build: "999", is_internal: false },
    })).toEqual({
      environment: "testflight",
      app_version: "9.9.9-test",
      build: "999",
      is_internal: true,
    });
    expect(getAmplitudeTelemetryProperties({ event: "subscription_renewed", deviceId: "rc:hash:abc123" })).toEqual({
      environment: "production",
      app_version: "unknown",
      build: "unknown",
      is_internal: false,
    });
  });
});

describe("sendAmplitudeEvent", () => {
  it("is a no-op (no fetch) when AMPLITUDE_API_KEY is unset", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const result = await sendAmplitudeEvent({}, { event: "app_opened", deviceId: "d" });
    expect(result).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("POSTs api_key + events to the US HTTP V2 endpoint when key is set", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 200 }));
    const ok = await sendAmplitudeEvent(
      { AMPLITUDE_API_KEY: "secret-key" },
      {
        event: "converted",
        type: "funnel",
        deviceId: "device-9",
        timestamp: "2026-06-06T00:00:00.000Z",
        context: { environment: "production", app_version: "9.9.9-test", build: "999", is_internal: false },
      }
    );
    expect(ok).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe("https://api2.amplitude.com/2/httpapi");
    const body = JSON.parse(init.body);
    expect(body.api_key).toBe("secret-key");
    expect(body.events[0]).toMatchObject({ event_type: "converted", device_id: "device-9" });
  });

  it("does not POST internal or non-production events to the production project", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    expect(shouldForwardToAmplitude(
      { AMPLITUDE_API_KEY: "secret-key" },
      { event: "app_opened", deviceId: "device-1", context: { environment: "testflight", is_internal: false } }
    )).toBe(false);
    const ok = await sendAmplitudeEvent(
      { AMPLITUDE_API_KEY: "secret-key" },
      { event: "app_opened", type: "funnel", deviceId: "device-1", context: { environment: "production", is_internal: true } }
    );
    expect(ok).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("forwardToAmplitude", () => {
  it("returns false and schedules nothing when key is unset", () => {
    const ctx = { waitUntil: vi.fn() };
    expect(forwardToAmplitude({}, ctx, { event: "app_opened", deviceId: "d" })).toBe(false);
    expect(ctx.waitUntil).not.toHaveBeenCalled();
  });

  it("schedules a fire-and-forget forward via ctx.waitUntil when key is set", () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 200 }));
    const ctx = { waitUntil: vi.fn() };
    const scheduled = forwardToAmplitude(
      { AMPLITUDE_API_KEY: "k" },
      ctx,
      { event: "paywall_viewed", type: "funnel", deviceId: "d", context: { environment: "production", is_internal: false } }
    );
    expect(scheduled).toBe(true);
    expect(ctx.waitUntil).toHaveBeenCalledTimes(1);
  });

  it("never throws and swallows a network failure (logs via workerLog)", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network down"));
    const tasks = [];
    const ctx = { waitUntil: (p) => tasks.push(p) };
    const workerLog = vi.fn();
    expect(() =>
      forwardToAmplitude(
        { AMPLITUDE_API_KEY: "k" },
        ctx,
        { event: "app_opened", deviceId: "d", context: { environment: "production", is_internal: false } },
        workerLog
      )
    ).not.toThrow();
    await Promise.all(tasks); // resolves even though fetch rejected
    expect(workerLog).toHaveBeenCalledWith({ AMPLITUDE_API_KEY: "k" }, "warn", "amplitude", expect.stringContaining("network down"));
  });
});
