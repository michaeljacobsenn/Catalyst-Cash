/* @vitest-environment jsdom */

// The three triggers the initial load cannot cover.
//
// Wiring freshness into the initial acquisition only catches a logo that was
// already overdue when the app started. It says nothing about an image that was
// fresh on mount and aged during the session, an image adopted from a warm
// session entry on remount, or a session resumed after hours in a pocket, where
// the background timer never ran. Each of those is exercised here through the
// real hook, against the rendered object URL.

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const DAY = 24 * 60 * 60 * 1000;
const WEEK = 7 * DAY;

const cacheMocks = vi.hoisted(() => ({
  read: vi.fn(),
  readRecord: vi.fn(),
  isDue: vi.fn(),
  revalidate: vi.fn(),
  fetch: vi.fn(),
  store: vi.fn(),
}));

vi.mock("../imageBlobCache.js", () => ({
  imageBlobCache: cacheMocks,
  isRemoteImageUrl: (url: string | null | undefined) => /^https?:\/\//i.test(String(url || "")),
  DEFAULT_IMAGE_REVALIDATE_AFTER_MS: 7 * 24 * 60 * 60 * 1000,
}));

import {
  __getImageResumeListenerCountForTests,
  __emitImageResumeForTests,
} from "./persistentImageResumeSignal";
import {
  __resetSessionImageSourcesForTests,
  __setSessionImageBlobDecoderForTests,
  usePersistentImageSource,
} from "./usePersistentImageSource";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const SOURCE = "https://logo.example/brand.png";
const START = Date.parse("2026-09-05T00:00:00.000Z");

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let objectUrlSequence = 0;
let verifiedAt = START;

function Client() {
  const value = usePersistentImageSource(SOURCE, true);
  return <span data-client="primary" data-current-src={value.src || ""} />;
}

function mount(count = 1) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(<>{Array.from({ length: count }, (_, index) => <Client key={index} />)}</>);
  });
}

function unmount() {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
}

async function flush() {
  await act(async () => {
    for (let index = 0; index < 30; index += 1) await Promise.resolve();
  });
}

function currentSrc() {
  return container?.querySelector('[data-client="primary"]')?.getAttribute("data-current-src") || "";
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
  verifiedAt = START;
  objectUrlSequence = 0;
  cacheMocks.read.mockReset().mockImplementation(async () => new Blob(["durable"], { type: "image/png" }));
  cacheMocks.readRecord.mockReset().mockImplementation(async () => ({ verifiedAt }));
  cacheMocks.isDue.mockReset().mockImplementation(
    (record: { verifiedAt?: number }, maxAgeMs: number) =>
      typeof record?.verifiedAt !== "number" || Date.now() - record.verifiedAt >= maxAgeMs,
  );
  cacheMocks.revalidate.mockReset().mockImplementation(async () => {
    // A real revalidation records a new verification time; the coordinator
    // reads that back when it schedules the next deadline.
    verifiedAt = Date.now();
    return new Blob(["replacement"], { type: "image/png" });
  });
  cacheMocks.fetch.mockReset().mockResolvedValue(new Blob(["network"], { type: "image/png" }));
  cacheMocks.store.mockReset().mockResolvedValue(undefined);
  __setSessionImageBlobDecoderForTests(vi.fn(async () => true));
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: vi.fn(() => `blob:img-${++objectUrlSequence}`),
  });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
});

afterEach(() => {
  unmount();
  __resetSessionImageSourcesForTests();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Move wall-clock time without letting any scheduled timer run. */
function jumpClock(ms: number) {
  vi.setSystemTime(Date.now() + ms);
}

describe("elapsed-deadline freshness in a live session", () => {
  it("replaces a logo whose deadline passes while it is still mounted", async () => {
    mount();
    await flush();
    // Fresh on arrival: nothing to do yet, and no fetch on first paint.
    expect(currentSrc()).toBe("blob:img-1");
    expect(cacheMocks.revalidate).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(WEEK + 1_000);
    });
    await flush();

    expect(cacheMocks.revalidate).toHaveBeenCalledTimes(1);
    expect(currentSrc()).toBe("blob:img-2");
  });

  it("schedules the next deadline rather than checking on a loop", async () => {
    mount();
    await flush();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(WEEK + 1_000);
    });
    await flush();
    // One deadline passed, so exactly one refresh; the second week's timer is
    // armed but has not come due.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DAY);
    });
    await flush();
    expect(cacheMocks.revalidate).toHaveBeenCalledTimes(1);
  });

  it("checks a warm session entry adopted on remount", async () => {
    mount();
    await flush();
    expect(currentSrc()).toBe("blob:img-1");
    unmount();

    // The decoded entry survives the unmount; the timer does not. Without the
    // warm-path check this image would render for the rest of the session
    // without anyone asking how old it is.
    jumpClock(90 * DAY);
    mount();
    await flush();
    await flush();

    expect(cacheMocks.revalidate).toHaveBeenCalledTimes(1);
    expect(currentSrc()).toBe("blob:img-2");
  });

  it("checks on resume, when the timer could not have fired", async () => {
    mount();
    await flush();
    expect(cacheMocks.revalidate).not.toHaveBeenCalled();

    // A backgrounded app: wall-clock time moved, throttled timers did not.
    jumpClock(90 * DAY);
    await act(async () => {
      __emitImageResumeForTests();
    });
    await flush();

    expect(cacheMocks.revalidate).toHaveBeenCalledTimes(1);
    expect(currentSrc()).toBe("blob:img-2");
  });

  it("collapses two mounted consumers and a burst of resumes into one refresh", async () => {
    mount(2);
    await flush();
    jumpClock(90 * DAY);
    await act(async () => {
      __emitImageResumeForTests();
      __emitImageResumeForTests();
      __emitImageResumeForTests();
    });
    await flush();

    expect(cacheMocks.revalidate).toHaveBeenCalledTimes(1);
    for (const node of container?.querySelectorAll('[data-client="primary"]') || []) {
      expect(node.getAttribute("data-current-src")).toBe("blob:img-2");
    }
  });

  it("stops watching once nothing is mounted", async () => {
    mount();
    await flush();
    expect(__getImageResumeListenerCountForTests()).toBe(1);
    expect(vi.getTimerCount()).toBeGreaterThan(0);

    unmount();
    await flush();
    expect(__getImageResumeListenerCountForTests()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);

    // And a resume for an unmounted key does nothing.
    jumpClock(90 * DAY);
    __emitImageResumeForTests();
    await flush();
    expect(cacheMocks.revalidate).not.toHaveBeenCalled();
  });

  it("keeps rendering the known-good image when the overdue check finds nothing", async () => {
    cacheMocks.revalidate.mockImplementation(async () => null);
    mount();
    await flush();
    jumpClock(90 * DAY);
    await act(async () => {
      __emitImageResumeForTests();
    });
    await flush();

    expect(cacheMocks.revalidate).toHaveBeenCalledTimes(1);
    expect(currentSrc()).toBe("blob:img-1");
  });
});
