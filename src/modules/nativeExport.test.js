import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockCapacitor,
  mockWriteFile,
  mockDeleteFile,
  mockShare,
  mockExportFileShare,
  mockLogError,
} = vi.hoisted(() => ({
  mockCapacitor: {
    isNativePlatform: vi.fn(() => false),
    getPlatform: vi.fn(() => "web"),
  },
  mockWriteFile: vi.fn(),
  mockDeleteFile: vi.fn(),
  mockShare: vi.fn(),
  mockExportFileShare: vi.fn(),
  mockLogError: vi.fn(),
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: mockCapacitor,
  registerPlugin: vi.fn(() => ({ share: mockExportFileShare })),
}));

vi.mock("@capacitor/filesystem", () => ({
  Directory: { Cache: "CACHE" },
  Filesystem: {
    writeFile: mockWriteFile,
    deleteFile: mockDeleteFile,
  },
}));

vi.mock("@capacitor/share", () => ({
  Share: {
    share: mockShare,
  },
}));

vi.mock("./logger.js", () => ({
  log: {
    error: mockLogError,
  },
}));

import { nativeExport, prepareBrowserExport } from "./nativeExport.js";

describe("nativeExport", () => {
  let createObjectUrlSpy;
  let revokeObjectUrlSpy;
  let fakeAnchor;
  let originalDocument;
  let originalWindow;

  beforeEach(() => {
    mockCapacitor.isNativePlatform.mockReturnValue(false);
    mockCapacitor.getPlatform.mockReturnValue("web");
    mockWriteFile.mockReset();
    mockDeleteFile.mockReset();
    mockShare.mockReset();
    mockExportFileShare.mockReset();
    mockLogError.mockReset();
    createObjectUrlSpy = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test");
    revokeObjectUrlSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    fakeAnchor = {
      click: vi.fn(),
      href: "",
      download: "",
      target: "",
      rel: "",
    };
    originalDocument = global.document;
    originalWindow = global.window;
    global.document = {
      createElement: vi.fn(() => fakeAnchor),
      body: {
        appendChild: vi.fn(),
        removeChild: vi.fn(),
      },
    };
    global.window = {
      toast: {
        error: vi.fn(),
        info: vi.fn(),
      },
    };
  });

  afterEach(() => {
    createObjectUrlSpy.mockRestore();
    revokeObjectUrlSpy.mockRestore();
    global.document = originalDocument;
    global.window = originalWindow;
  });

  it("downloads through the browser when native export is unavailable", async () => {
    const result = await nativeExport("ledger-browser.csv", "a,b,c", "text/csv");

    expect(result).toEqual({ completed: true, source: "browser" });
    expect(fakeAnchor.click).toHaveBeenCalledTimes(1);
    expect(fakeAnchor.download).toBe("ledger-browser.csv");
    expect(fakeAnchor.target).toBe("");
    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
    const [downloadFile] = createObjectUrlSpy.mock.calls[0];
    expect(downloadFile).toBeInstanceOf(File);
    expect(downloadFile.name).toBe("ledger-browser.csv");
    expect(downloadFile.type).toBe("text/csv");
  });

  it("writes to the browser file picker with the suggested filename", async () => {
    const writable = {
      write: vi.fn(),
      close: vi.fn(),
    };
    const handle = {
      createWritable: vi.fn().mockResolvedValue(writable),
    };
    global.window.showSaveFilePicker = vi.fn().mockResolvedValue(handle);

    const browserDestination = prepareBrowserExport("CatalystCash_Audit_2026-03-26.csv", "text/csv");
    const result = await nativeExport(
      "CatalystCash_Audit_2026-03-26.csv",
      "a,b,c",
      "text/csv",
      false,
      { browserDestination }
    );

    expect(global.window.showSaveFilePicker).toHaveBeenCalledWith({
      suggestedName: "CatalystCash_Audit_2026-03-26.csv",
      types: [{
        description: "Catalyst Cash export",
        accept: { "text/csv": [".csv"] },
      }],
    });
    expect(handle.createWritable).toHaveBeenCalledTimes(1);
    expect(writable.write).toHaveBeenCalledWith(expect.any(Blob));
    expect(writable.close).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ completed: true, source: "browser-file-picker" });
    expect(fakeAnchor.click).not.toHaveBeenCalled();
    expect(createObjectUrlSpy).not.toHaveBeenCalled();
  });

  it("falls back to a named data URL when the browser picker throws synchronously", async () => {
    const pickerError = Object.assign(new Error("Picker is unavailable"), { name: "SecurityError" });
    global.window.showSaveFilePicker = vi.fn(() => {
      throw pickerError;
    });

    const browserDestination = prepareBrowserExport("CatalystCash_Audit_2026-03-26.csv", "text/csv");
    const result = await nativeExport(
      "CatalystCash_Audit_2026-03-26.csv",
      "a,b,c",
      "text/csv",
      false,
      {
        browserDestination,
        browserDownloadMode: "data-url",
      }
    );

    expect(result).toEqual({ completed: true, source: "browser-data-url" });
    expect(fakeAnchor.download).toBe("CatalystCash_Audit_2026-03-26.csv");
    expect(fakeAnchor.href).toBe("data:text/csv;base64,YSxiLGM=");
    expect(fakeAnchor.click).toHaveBeenCalledTimes(1);
    expect(createObjectUrlSpy).not.toHaveBeenCalled();
    expect(mockLogError).toHaveBeenCalledWith(
      "export",
      "Browser save picker failed",
      { error: pickerError }
    );
  });

  it("treats a canceled browser file picker as a canceled export", async () => {
    const cancelError = Object.assign(new Error("The user aborted the request"), { name: "AbortError" });
    global.window.showSaveFilePicker = vi.fn().mockRejectedValue(cancelError);

    const browserDestination = prepareBrowserExport("CatalystCash_Audit_2026-03-26.json", "application/json");
    const result = await nativeExport(
      "CatalystCash_Audit_2026-03-26.json",
      "{}",
      "application/json",
      false,
      { browserDestination }
    );

    expect(result).toEqual({ completed: false, source: "browser-file-picker" });
    expect(fakeAnchor.click).not.toHaveBeenCalled();
    expect(mockLogError).not.toHaveBeenCalled();
  });

  it("reuses the same in-flight export request for duplicate taps", async () => {
    const first = nativeExport("ledger-repeat.csv", "a,b,c", "text/csv");
    const second = nativeExport("ledger-repeat.csv", "a,b,c", "text/csv");

    await expect(first).resolves.toEqual({ completed: true, source: "browser" });
    await expect(second).resolves.toEqual({ completed: true, source: "browser" });
    expect(fakeAnchor.click).toHaveBeenCalledTimes(1);
  });

  it("creates a browser download blob directly from binary payloads", async () => {
    const result = await nativeExport(
      "ledger-binary.xlsx",
      new Uint8Array([67, 67, 49, 50]).buffer,
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );

    expect(result).toEqual({ completed: true, source: "browser" });
    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
    expect(createObjectUrlSpy.mock.calls[0][0]).toBeInstanceOf(File);
    expect(createObjectUrlSpy.mock.calls[0][0].name).toBe("ledger-binary.xlsx");
  });

  it("returns a non-throwing incomplete result when the native share sheet is cancelled", async () => {
    mockCapacitor.isNativePlatform.mockReturnValue(true);
    mockCapacitor.getPlatform.mockReturnValue("ios");
    mockWriteFile.mockResolvedValue({ uri: "file:///tmp/ledger.csv" });
    mockShare.mockRejectedValue(new Error("User cancelled share"));

    const result = await nativeExport("ledger-cancel.csv", "a,b,c", "text/csv");

    expect(result).toEqual({ completed: false, source: "native" });
    expect(mockExportFileShare).not.toHaveBeenCalled();
  });

  it("throws a clear iOS rebuild error when native export plugins are unimplemented", async () => {
    mockCapacitor.isNativePlatform.mockReturnValue(true);
    mockCapacitor.getPlatform.mockReturnValue("ios");
    mockWriteFile.mockResolvedValue({ uri: "file:///tmp/ledger.csv" });
    mockShare.mockRejectedValue({ code: "UNIMPLEMENTED", message: "not implemented" });
    mockExportFileShare.mockRejectedValue({ code: "UNIMPLEMENTED", message: "not implemented" });

    await expect(nativeExport("ledger-unimplemented.csv", "a,b,c", "text/csv")).rejects.toThrow(
      "Export is unavailable in this build. Rebuild the iPhone app and try again."
    );
    expect(global.window.toast.error).toHaveBeenCalledTimes(1);
  });

  it("normalizes binary payloads to base64 before writing native export files", async () => {
    mockCapacitor.isNativePlatform.mockReturnValue(true);
    mockCapacitor.getPlatform.mockReturnValue("ios");
    mockWriteFile.mockResolvedValue({ uri: "file:///tmp/ledger.xlsx" });
    mockShare.mockResolvedValue({ completed: true });

    await nativeExport(
      "ledger-native.xlsx",
      new Uint8Array([67, 67, 49, 50]).buffer,
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );

    expect(mockWriteFile).toHaveBeenCalledWith(
      expect.objectContaining({
        data: "Q0MxMg==",
      })
    );
    expect(mockWriteFile.mock.calls[0][0].encoding).toBeUndefined();
  });
});
