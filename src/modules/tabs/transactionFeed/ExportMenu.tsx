import { FileSpreadsheet, FileText } from "../../icons";
import { T } from "../../constants.js";

interface ExportMenuProps {
  embedded: boolean;
  onExportCSV: () => void;
  onExportJSON: () => void;
}

export function ExportMenu({ embedded, onExportCSV, onExportJSON }: ExportMenuProps) {
  return (
    <div
      style={{
        position: "absolute",
        top: embedded ? 54 : "calc(env(safe-area-inset-top, 0px) + 56px)",
        right: 16,
        zIndex: 60,
        minWidth: 180,
        background: T.bg.card,
        borderRadius: T.radius.lg,
        border: `1px solid ${T.border.default}`,
        boxShadow: T.shadow.elevated,
        overflow: "hidden",
        animation: "txnSlideDown 0.2s ease-out",
      }}
    >
      <button type="button" onClick={onExportCSV} className="txn-export-btn" style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", padding: "13px 16px", background: "transparent", border: "none", color: T.text.primary, fontSize: 13, fontWeight: 600, cursor: "pointer", borderBottom: `1px solid ${T.border.subtle}`, textAlign: "left" }}>
        <FileSpreadsheet size={16} color={T.status.green} />
        Export as CSV
      </button>
      <button type="button" onClick={onExportJSON} className="txn-export-btn" style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", padding: "13px 16px", background: "transparent", border: "none", color: T.text.primary, fontSize: 13, fontWeight: 600, cursor: "pointer", textAlign: "left" }}>
        <FileText size={16} color={T.status.blue} />
        Export as JSON
      </button>
    </div>
  );
}
