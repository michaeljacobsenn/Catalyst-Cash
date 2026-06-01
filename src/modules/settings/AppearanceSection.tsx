import { T } from "../constants.js";
import { Paintbrush } from "../icons";
import { Label } from "../ui.js";
import type { ThemeMode } from "../contexts/SettingsContext.js";

export function AppearanceSection({
  activeMenu,
  themeMode,
  setThemeMode,
}: {
  activeMenu: "finance" | "profile" | "ai" | "backup" | "dev" | "security" | "plaid" | "trust" | null;
  themeMode: ThemeMode;
  setThemeMode: (mode: ThemeMode) => void;
}) {
  const optionStyle = (active: boolean) => ({
    flex: 1,
    minHeight: 44,
    borderRadius: T.radius.md,
    border: `1px solid ${active ? T.accent.primary : T.border.default}`,
    background: active ? `${T.accent.primary}18` : "transparent",
    color: active ? T.text.primary : T.text.secondary,
    fontSize: 13,
    fontWeight: 700,
    cursor: "pointer",
    transition: "transform 0.2s, opacity 0.2s, background-color 0.2s, border-color 0.2s, color 0.2s, box-shadow 0.2s",
  });

  return (
    <div style={{ display: activeMenu === "profile" ? "block" : "none", marginTop: 16 }}>
      <section
        style={{
          padding: "18px 2px 20px",
          borderTop: `1px solid ${T.accent.purple}32`,
          borderBottom: `1px solid ${T.border.subtle}`,
          background: "transparent",
        }}
      >
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: T.spacing.sm }}>
            <Paintbrush size={16} color={T.text.secondary} strokeWidth={2} />
            <Label style={{ marginBottom: 0 }}>Appearance</Label>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ padding: "12px 0", borderTop: `1px solid ${T.border.subtle}`, borderBottom: `1px solid ${T.border.subtle}` }}>
              <div style={{ fontSize: 14, color: T.text.primary, fontWeight: 600, marginBottom: 10 }}>Theme Mode</div>
              <div style={{ display: "flex", gap: 8 }}>
                <button type="button" onClick={() => setThemeMode("system")} style={optionStyle(themeMode === "system")}>
                  Auto
                </button>
                <button type="button" onClick={() => setThemeMode("light")} style={optionStyle(themeMode === "light")}>
                  Light
                </button>
                <button type="button" onClick={() => setThemeMode("dark")} style={optionStyle(themeMode === "dark")}>
                  Dark
                </button>
              </div>
            </div>
          </div>
          <p style={{ marginTop: 12, fontSize: 12, color: T.text.muted, lineHeight: 1.5 }}>
            Auto follows your device. Light and Dark apply immediately and persist across relaunches.
          </p>
        </div>
      </section>
    </div>
  );
}
