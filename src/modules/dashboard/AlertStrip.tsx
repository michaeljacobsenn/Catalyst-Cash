  import { T } from "../constants.js";

/**
 * AlertStrip — Horizontal scrolling alert pill strip for predictive insights.
 * Props: alerts — array of { icon, color, title, text, pulse? }
 */
export default function AlertStrip({ alerts }) {
  if (!alerts || alerts.length === 0) return null;

  return (
    <div
      className="alert-strip"
      data-swipe-nav-blocker="true"
      role="status"
      aria-live="polite"
      aria-label="Financial alerts"
      style={{
        display: "flex",
        gap: "8px 18px",
        flexWrap: "wrap",
        overflowX: "auto",
        paddingBottom: 10,
        marginBottom: 4,
        WebkitOverflowScrolling: "touch",
        scrollbarWidth: "none",
        msOverflowStyle: "none",
        touchAction: "pan-x",
        overscrollBehaviorX: "contain",
      }}
    >
      {alerts.map((a, i) => (
        <div
          key={i}
          className="alert-pill"
          style={{
            background: "transparent",
            border: "none",
            boxShadow: "none",
            animationDelay: `${i * 0.08}s`,
            animation: `slideInRight .4s ease-out ${i * 0.08}s both`,
            display: "flex",
            alignItems: "baseline",
            padding: 0,
            borderRadius: 0,
            minWidth: "max-content",
            gap: 6,
            position: "relative",
          }}
        >
          <div
            style={{ fontSize: 9, fontWeight: 800, color: a.color, fontFamily: T.font.mono, letterSpacing: "0.05em", textTransform: "uppercase", flexShrink: 0 }}
          >
            {a.title}
          </div>
          <div style={{ fontSize: 10, color: T.text.primary, fontWeight: 550 }}>{a.text}</div>
        </div>
      ))}
    </div>
  );
}
