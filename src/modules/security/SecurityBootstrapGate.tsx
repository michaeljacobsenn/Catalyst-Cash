import { ShieldCheck } from "../icons";

interface SecurityBootstrapGateProps {
  status: "loading" | "blocked";
  message?: string;
  onRetry: () => void;
}

export default function SecurityBootstrapGate({ status, message, onRetry }: SecurityBootstrapGateProps) {
  const blocked = status === "blocked";
  return (
    <main
      aria-label="Catalyst Cash security check"
      style={{
        position: "fixed",
        inset: 0,
        display: "grid",
        placeItems: "center",
        padding: "max(24px, env(safe-area-inset-top)) 22px max(24px, env(safe-area-inset-bottom))",
        background: "#050911",
        color: "#f8fafc",
        fontFamily: "Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, sans-serif",
      }}
    >
      <section
        role={blocked ? "alert" : "status"}
        aria-live={blocked ? "assertive" : "polite"}
        style={{ width: "100%", maxWidth: 390, textAlign: "center" }}
      >
        <div
          aria-hidden="true"
          style={{
            width: 58,
            height: 58,
            margin: "0 auto 18px",
            borderRadius: 20,
            display: "grid",
            placeItems: "center",
            color: blocked ? "#f59e0b" : "#2dd4bf",
            background: blocked ? "rgba(245,158,11,0.12)" : "rgba(45,212,191,0.12)",
            border: `1px solid ${blocked ? "rgba(245,158,11,0.28)" : "rgba(45,212,191,0.28)"}`,
          }}
        >
          <ShieldCheck size={27} strokeWidth={2} />
        </div>
        <h1 style={{ margin: 0, fontSize: 22, letterSpacing: "-0.02em" }}>
          {blocked ? "Your data is still locked" : "Verifying App Lock"}
        </h1>
        <p style={{ margin: "12px auto 0", color: "#a8b3c7", fontSize: 14, lineHeight: 1.6 }}>
          {blocked
            ? message || "Catalyst could not verify the secure App Lock policy, so your financial data was not opened."
            : "Checking the protected security policy before loading your financial data."}
        </p>
        {blocked ? (
          <button
            type="button"
            onClick={onRetry}
            style={{
              width: "100%",
              marginTop: 24,
              minHeight: 48,
              border: "1px solid rgba(45,212,191,0.4)",
              borderRadius: 14,
              background: "rgba(45,212,191,0.14)",
              color: "#e6fffb",
              fontSize: 14,
              fontWeight: 800,
              cursor: "pointer",
            }}
          >
            Retry secure check
          </button>
        ) : null}
      </section>
    </main>
  );
}
