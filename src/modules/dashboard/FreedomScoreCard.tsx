import { useState } from "react";
import { T } from "../constants.js";
import { Activity, ChevronDown, DollarSign, Lock, Shield, Target, TrendingUp } from "../icons";

/**
 * @typedef {Object} PillarData
 * @property {number} score
 * @property {string} label
 * @property {string} tip
 */

/**
 * @typedef {Object} FreedomScoreData
 * @property {number} score
 * @property {string} label
 * @property {Object} pillars
 * @property {PillarData} pillars.debtMomentum
 * @property {PillarData} pillars.liquidityShield
 * @property {PillarData} pillars.incomeStability
 * @property {PillarData} pillars.spendingDiscipline
 * @property {PillarData} pillars.wealthBuilding
 */

const PILLAR_META = [
  { key: "debtMomentum",      name: "Debt Momentum",       Icon: Target,     accentKey: "amber" },
  { key: "liquidityShield",   name: "Liquidity Shield",    Icon: Shield,     accentKey: "blue" },
  { key: "incomeStability",   name: "Income Stability",    Icon: DollarSign, accentKey: "green" },
  { key: "spendingDiscipline",name: "Spending Discipline",  Icon: Activity,   accentKey: "purple" },
  { key: "wealthBuilding",    name: "Wealth Building",     Icon: TrendingUp, accentKey: "emerald" },
];

function pillarColor(accentKey) {
  const map = {
    amber: T.status.amber,
    blue: T.status.blue,
    green: T.status.green,
    purple: T.status.purple || "#8a2be2",
    emerald: T.accent.emerald,
  };
  return map[accentKey] || T.accent.primary;
}

function scoreGradient(score) {
  if (score >= 80) return [T.status.green, T.accent.emerald];
  if (score >= 60) return [T.status.blue, T.accent.primary];
  if (score >= 40) return [T.status.amber, T.status.blue];
  return [T.status.red, T.status.amber];
}

/**
 * Premium ring-gauge card for the Financial Freedom Score.
 *
 * @param {{ data: FreedomScoreData | null, proEnabled: boolean, onUpgrade: () => void }} props
 */
export default function FreedomScoreCard({ data, proEnabled, onUpgrade }) {
  const [expanded, setExpanded] = useState(false);

  if (!data || typeof data.score !== "number") return null;

  const { score, label, pillars } = data;
  const [gradStart, gradEnd] = scoreGradient(score);

  // SVG ring parameters
  const size = 72;
  const strokeW = 5;
  const r = (size - strokeW) / 2;
  const circumference = 2 * Math.PI * r;
  const progress = Math.max(0, Math.min(1, score / 100));
  const dashOffset = circumference * (1 - progress);

  const gradId = "ffs-ring-grad";

  return (
    <div
      style={{
        marginBottom: 12,
        borderRadius: T.radius.xl,
        background: `linear-gradient(155deg, ${T.bg.card} 0%, ${T.bg.elevated} 50%, ${T.bg.surface} 100%)`,
        border: `1px solid ${gradStart}22`,
        boxShadow: `0 12px 40px rgba(0,0,0,0.25), inset 0 1px 0 rgba(255,255,255,0.05)`,
        overflow: "hidden",
      }}
    >
      {/* ── Top section: ring + headline ── */}
      <button
        type="button"
        onClick={() => {
          setExpanded(prev => !prev);
        }}
        style={{
          width: "100%",
          padding: "20px 18px 16px",
          background: "transparent",
          border: "none",
          cursor: "pointer",
          display: "flex",
          alignItems: "center",
          gap: 16,
          textAlign: "left",
        }}
      >
        {/* Ring gauge */}
        <div style={{ position: "relative", width: size, height: size, flexShrink: 0 }}>
          <svg width={size} height={size} style={{ transform: "rotate(-90deg)" }}>
            <defs>
              <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor={gradStart} />
                <stop offset="100%" stopColor={gradEnd} />
              </linearGradient>
            </defs>
            {/* Track */}
            <circle
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke={`${T.border.subtle}`}
              strokeWidth={strokeW}
            />
            {/* Progress arc */}
            <circle
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke={`url(#${gradId})`}
              strokeWidth={strokeW}
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              strokeLinecap="round"
              style={{ transition: "stroke-dashoffset 0.8s cubic-bezier(0.4, 0, 0.2, 1)" }}
            />
          </svg>
          {/* Center score text */}
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <span
              style={{
                fontSize: 20,
                fontWeight: 900,
                color: gradStart,
                fontFamily: T.font.mono,
                lineHeight: 1,
                letterSpacing: "-0.02em",
              }}
            >
              {score}
            </span>
            <span
              style={{
                fontSize: 7,
                fontWeight: 800,
                color: T.text.dim,
                textTransform: "uppercase",
                letterSpacing: "0.08em",
                marginTop: 2,
              }}
            >
              / 100
            </span>
          </div>
        </div>

        {/* Headline */}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div
            style={{
              fontSize: 9,
              fontWeight: 850,
              color: T.text.dim,
              letterSpacing: "0.14em",
              textTransform: "uppercase",
              fontFamily: T.font.mono,
              marginBottom: 5,
            }}
          >
            FREEDOM SCORE
          </div>
          <div
            style={{
              fontSize: 16,
              fontWeight: 800,
              color: T.text.primary,
              letterSpacing: "-0.02em",
              lineHeight: 1.2,
              marginBottom: 4,
            }}
          >
            {label}
          </div>
          <div
            style={{
              fontSize: 11,
              color: T.text.secondary,
              lineHeight: 1.4,
            }}
          >
            {score >= 85 ? "Your financial position is exceptionally strong." :
             score >= 70 ? "Solid foundation — keep building momentum." :
             score >= 50 ? "Making progress across multiple pillars." :
             score >= 30 ? "Early stages — each improvement compounds." :
             "Start filling in your profile to see this score grow."}
          </div>
        </div>

        {/* Expand chevron */}
        <ChevronDown
          size={16}
          color={T.text.muted}
          style={{
            transform: expanded ? "rotate(180deg)" : "rotate(0deg)",
            transition: "transform 0.25s ease",
            flexShrink: 0,
          }}
        />
      </button>

      {/* ── Expanded: pillar breakdown ── */}
      {expanded && (
        <div
          style={{
            padding: "0 18px 18px",
            animation: "fadeSlideDown 0.3s cubic-bezier(0.16, 1, 0.3, 1)",
          }}
        >
          {/* Pro-gated pillar detail */}
          {proEnabled ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {PILLAR_META.map(({ key, name, Icon, accentKey }) => {
                const pillar = pillars[key];
                if (!pillar) return null;
                const color = pillarColor(accentKey);
                return (
                  <div
                    key={key}
                    style={{
                      padding: "12px 14px",
                      borderRadius: T.radius.lg,
                      background: T.bg.elevated,
                      border: `1px solid ${T.border.subtle}`,
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        marginBottom: 8,
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <Icon size={14} color={color} strokeWidth={2.4} />
                        <span
                          style={{
                            fontSize: 11,
                            fontWeight: 800,
                            color: T.text.primary,
                            letterSpacing: "0.02em",
                          }}
                        >
                          {name}
                        </span>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <span
                          style={{
                            fontSize: 10,
                            fontWeight: 700,
                            color: T.text.secondary,
                          }}
                        >
                          {pillar.label}
                        </span>
                        <span
                          style={{
                            fontSize: 13,
                            fontWeight: 900,
                            color,
                            fontFamily: T.font.mono,
                          }}
                        >
                          {pillar.score}
                        </span>
                      </div>
                    </div>
                    {/* Progress bar */}
                    <div
                      style={{
                        height: 5,
                        borderRadius: 3,
                        background: T.bg.surface,
                        overflow: "hidden",
                        marginBottom: 6,
                      }}
                    >
                      <div
                        style={{
                          width: `${pillar.score}%`,
                          height: "100%",
                          borderRadius: 3,
                          background: `linear-gradient(90deg, ${color}, ${color}cc)`,
                          transition: "width 0.6s cubic-bezier(0.4, 0, 0.2, 1)",
                        }}
                      />
                    </div>
                    {/* Tip */}
                    <div
                      style={{
                        fontSize: 10,
                        color: T.text.secondary,
                        lineHeight: 1.5,
                      }}
                    >
                      {pillar.tip}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            /* Free user: locked overlay */
            <div
              style={{
                position: "relative",
                borderRadius: T.radius.lg,
                overflow: "hidden",
              }}
            >
              {/* Blurred preview */}
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                  filter: "blur(6px)",
                  opacity: 0.4,
                  pointerEvents: "none",
                  userSelect: "none",
                }}
              >
                {PILLAR_META.map(({ key, name, Icon }) => (
                  <div
                    key={key}
                    style={{
                      padding: "12px 14px",
                      borderRadius: T.radius.lg,
                      background: T.bg.elevated,
                      border: `1px solid ${T.border.subtle}`,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
                      <Icon size={14} color={T.text.secondary} strokeWidth={2.4} />
                      <span style={{ fontSize: 11, fontWeight: 800, color: T.text.primary }}>{name}</span>
                    </div>
                    <div style={{ height: 5, borderRadius: 3, background: T.bg.surface }} />
                  </div>
                ))}
              </div>
              {/* Lock overlay CTA */}
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 10,
                }}
              >
                <div
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 12,
                    background: `${T.accent.primary}18`,
                    border: `1px solid ${T.accent.primary}30`,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Lock size={18} color={T.accent.primary} />
                </div>
                <div
                  style={{
                    fontSize: 13,
                    fontWeight: 800,
                    color: T.text.primary,
                    textAlign: "center",
                  }}
                >
                  Unlock Pillar Breakdown
                </div>
                <div
                  style={{
                    fontSize: 11,
                    color: T.text.secondary,
                    textAlign: "center",
                    maxWidth: 260,
                    lineHeight: 1.4,
                  }}
                >
                  See which pillars are dragging your score down with actionable tips to improve each one.
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onUpgrade();
                  }}
                  className="hover-btn"
                  style={{
                    padding: "10px 24px",
                    borderRadius: 999,
                    border: "none",
                    background: `linear-gradient(135deg, ${T.accent.primary}, ${T.accent.primarySoft || T.accent.primary})`,
                    color: "#fff",
                    fontSize: 12,
                    fontWeight: 800,
                    cursor: "pointer",
                    letterSpacing: "0.02em",
                    boxShadow: `0 4px 16px ${T.accent.primary}40`,
                  }}
                >
                  Upgrade to Pro
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
