import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";

import { describe, expect, it } from "vitest";

import {
  acquireExclusiveEvidenceLock,
  decodeEvidenceBody,
  decodeNormalizedEvidenceCapture,
  encodeNormalizedEvidenceCapture,
  REWARDS_EVIDENCE_ALGORITHM_VERSION,
  REWARDS_EVIDENCE_CAPTURE_VERSION,
  REWARDS_EVIDENCE_V5_ALGORITHM_VERSION,
  REWARDS_EVIDENCE_V6_ALGORITHM_VERSION,
  extractPdfTextBounded,
  isPublicNetworkAddress,
} from "./catalog-rewards-evidence-security.mjs";

describe("catalog rewards evidence security controls", () => {
  it("emits the successor identity and keeps v5 as a distinct historical identity", () => {
    expect(REWARDS_EVIDENCE_ALGORITHM_VERSION).toBe("rewards-semantic-evidence-v6");
    expect(REWARDS_EVIDENCE_V6_ALGORITHM_VERSION).toBe(REWARDS_EVIDENCE_ALGORITHM_VERSION);
    expect(REWARDS_EVIDENCE_V5_ALGORITHM_VERSION).toBe("rewards-semantic-evidence-v5");
  });

  it("round-trips a compressed normalized capture and rejects payload tampering", () => {
    const capture = {
      text: "proof card earns 3x points on dining",
      blocks: [{ text: "proof card earns 3x points on dining", headings: ["proof card"] }],
    };
    const encoded = encodeNormalizedEvidenceCapture(capture);
    expect(decodeNormalizedEvidenceCapture(encoded)).toEqual(capture);
    expect(() => decodeNormalizedEvidenceCapture({
      ...encoded,
      captureHash: "0".repeat(64),
    })).toThrow(/size or hash mismatch/);
    expect(encoded.captureVersion).toBe(REWARDS_EVIDENCE_CAPTURE_VERSION);
    expect(() => decodeNormalizedEvidenceCapture({
      ...encoded,
      captureVersion: "future-version",
    })).toThrow(/version drift/);
    const { captureVersion: _captureVersion, ...legacy } = encoded;
    expect(decodeNormalizedEvidenceCapture({
      ...legacy,
      algorithmVersion: "rewards-semantic-evidence-v3",
    })).toEqual(capture);
  });

  it("decodes bounded server compression and rejects unknown or oversized encodings", () => {
    const source = Buffer.from("official evidence ".repeat(20));
    const compressed = zlib.gzipSync(source);
    expect(decodeEvidenceBody(compressed, "gzip", 1024)).toEqual(source);
    expect(() => decodeEvidenceBody(compressed, "gzip", 10)).toThrow(/UNSUPPORTED_ENCODING/);
    expect(() => decodeEvidenceBody(source, "compress", 1024)).toThrow(/unsupported content encoding/);
  });

  it("uses a bounded no-shell PDF extractor and returns deterministic debt on failure", () => {
    let invocation = null;
    const extracted = extractPdfTextBounded(Buffer.from("%PDF-fixture"), {
      runner(command, args, options) {
        invocation = { command, args, options };
        return { status: 0, stdout: "Proof Card\nEarn 3x points on dining." };
      },
    });
    expect(extracted).toEqual({
      status: "OK",
      text: "Proof Card\nEarn 3x points on dining.",
      reason: null,
    });
    expect(invocation).toMatchObject({
      command: "pdftotext",
      args: ["-", "-"],
      options: { shell: false, encoding: "utf8" },
    });
    expect(extractPdfTextBounded(Buffer.from("%PDF-fixture"), {
      runner: () => ({ status: 1, stdout: "" }),
    }).status).toBe("PDF_EXTRACTION_FAILED");
  });

  it("rejects IPv4 and IPv6 private, transition, mapped, and documentation addresses", () => {
    for (const address of [
      "10.0.0.1",
      "127.0.0.1",
      "169.254.169.254",
      "192.0.2.20",
      "198.51.100.20",
      "203.0.113.20",
      "::1",
      "::ffff:10.0.0.1",
      "::ffff:7f00:1",
      "::ffff:a00:1",
      "64:ff9b::7f00:1",
      "2002:7f00:1::",
      "2001:db8::1",
      "fc00::1",
      "fe80::1",
    ]) {
      expect(isPublicNetworkAddress(address), address).toBe(false);
    }
    expect(isPublicNetworkAddress("8.8.8.8")).toBe(true);
    expect(isPublicNetworkAddress("2001:4860:4860::8888")).toBe(true);
  });

  it("serializes writers with an owned lock and rejects concurrent acquisition", () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "rewards-evidence-lock-"));
    const lockPath = path.join(directory, "observe.lock");
    try {
      const release = acquireExclusiveEvidenceLock(lockPath);
      expect(fs.existsSync(lockPath)).toBe(true);
      expect(() => acquireExclusiveEvidenceLock(lockPath)).toThrow(/LOCK_HELD/);
      release();
      expect(fs.existsSync(lockPath)).toBe(false);
      const secondRelease = acquireExclusiveEvidenceLock(lockPath);
      secondRelease();
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
});
