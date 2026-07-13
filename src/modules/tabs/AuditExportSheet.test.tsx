// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AuditRecord } from "../../types/index.js";

const mocks = vi.hoisted(() => ({
  exportAudit: vi.fn(),
  exportAuditCsv: vi.fn(),
  exportAuditJson: vi.fn(),
}));

vi.mock("../auditExports.js", () => ({
  exportAudit: mocks.exportAudit,
  exportAuditCsv: mocks.exportAuditCsv,
  exportAuditJson: mocks.exportAuditJson,
}));

import { ToastProvider } from "../Toast.js";
import AuditExportSheet from "./AuditExportSheet.js";

const audit = {
  date: "2026-03-26",
  parsed: { status: "GREEN" },
} as AuditRecord;

function renderSheet(onClose = vi.fn()) {
  render(
    <ToastProvider>
      <AuditExportSheet audit={audit} onClose={onClose} />
    </ToastProvider>
  );
  return onClose;
}

describe("AuditExportSheet", () => {
  afterEach(cleanup);

  beforeEach(() => {
    mocks.exportAudit.mockReset();
    mocks.exportAuditCsv.mockReset();
    mocks.exportAuditJson.mockReset();
  });

  it("confirms browser downloads before closing the sheet", async () => {
    mocks.exportAudit.mockResolvedValue({ completed: true, source: "browser-file-picker" });
    const onClose = renderSheet();

    fireEvent.click(screen.getByRole("button", { name: /Export PDF/ }));

    expect(await screen.findByText("PDF saved to your device")).toBeTruthy();
    expect(mocks.exportAudit).toHaveBeenCalledWith(audit, { browserDownloadMode: "data-url" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps the sheet open and shows the actual delivery error", async () => {
    mocks.exportAudit.mockRejectedValue(new Error("Share permission denied"));
    const onClose = renderSheet();

    fireEvent.click(screen.getByRole("button", { name: /Export PDF/ }));

    expect(await screen.findByText("Share permission denied")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Export audit" })).toBeTruthy();
  });

  it("silently keeps the sheet open when the user cancels", async () => {
    mocks.exportAuditJson.mockResolvedValue({ completed: false, source: "native" });
    const onClose = renderSheet();

    fireEvent.click(screen.getByRole("button", { name: /Export JSON/ }));

    await waitFor(() => expect((screen.getByRole("button", { name: /Export JSON/ }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByText("Export canceled")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });
});
