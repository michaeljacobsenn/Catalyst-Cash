import { BADGE_DEFINITIONS, TIER_COLORS } from "../badges.js";
import { T } from "../constants.js";
import UiGlyph from "../UiGlyph.js";

interface BadgeStripProps {
  badges?: Record<string, unknown> | null;
}

export default function BadgeStrip({ badges }: BadgeStripProps) {
  const storedIds = new Set(Object.keys(badges || {}));
  const unlockedBadges = BADGE_DEFINITIONS.filter((badge) => storedIds.has(badge.id));
  const lockedCount = Math.max(0, BADGE_DEFINITIONS.length - unlockedBadges.length);

  return (
    <section data-achievements-strip="true" aria-labelledby="home-milestones-title">
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, marginBottom: 12 }}>
        <div>
          <div id="home-milestones-title" style={{ fontSize: 13, fontWeight: 800, color: T.text.primary }}>
            Milestones
          </div>
          <div style={{ marginTop: 3, fontSize: 10.5, lineHeight: 1.4, color: T.text.dim }}>
            Progress you have already made.
          </div>
        </div>
        <span style={{ flexShrink: 0, fontSize: 10, fontWeight: 750, color: T.text.secondary, fontFamily: T.font.mono }}>
          {unlockedBadges.length} earned
        </span>
      </div>

      {unlockedBadges.length > 0 ? (
        <div
          data-swipe-nav-blocker="true"
          style={{
            display: "flex",
            gap: 18,
            overflowX: "auto",
            padding: "2px 0 4px",
            WebkitOverflowScrolling: "touch",
            scrollbarWidth: "none",
            touchAction: "pan-x",
            overscrollBehaviorX: "contain",
          }}
        >
          {unlockedBadges.map((badge) => {
            const tier = TIER_COLORS[badge.tier] || TIER_COLORS.bronze;
            return (
              <div
                key={badge.id}
                title={`${badge.name}: ${badge.desc}`}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 9,
                  minWidth: 128,
                  maxWidth: 164,
                  flexShrink: 0,
                }}
              >
                <div
                  aria-hidden="true"
                  style={{
                    width: 34,
                    height: 34,
                    display: "grid",
                    placeItems: "center",
                    flexShrink: 0,
                    borderRadius: 99,
                    background: tier.bg,
                    color: tier.text,
                  }}
                >
                  <UiGlyph glyph={badge.emoji} size={16} color={tier.text} />
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 10.5, fontWeight: 800, color: T.text.primary, lineHeight: 1.25 }}>
                    {badge.name}
                  </div>
                  <div style={{ marginTop: 2, fontSize: 8.5, color: T.text.muted, textTransform: "capitalize" }}>
                    {badge.tier}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div style={{ padding: "4px 0", fontSize: 11, color: T.text.muted }}>
          Complete your first audit to record a milestone.
        </div>
      )}

      {lockedCount > 0 ? (
        <div style={{ marginTop: 10, fontSize: 9.5, color: T.text.muted }}>
          {lockedCount} more milestone{lockedCount === 1 ? "" : "s"} to discover
        </div>
      ) : null}
    </section>
  );
}
