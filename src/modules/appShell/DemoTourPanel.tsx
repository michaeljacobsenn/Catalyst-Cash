import { T } from "../constants.js";

interface DemoStageHighlight {
  surface: string;
  label: string;
  detail: string;
}

interface DemoStageOption {
  id: string;
  name: string;
  stageLabel: string;
  shortLabel?: string;
  focus?: string;
  outcome?: string;
  highlights?: DemoStageHighlight[];
}

interface DemoFeatureSection {
  surface: string;
  panels: string[];
}

interface DemoTourPanelProps {
  currentDemoStage: DemoStageOption | null;
  demoFeatureOutline: DemoFeatureSection[];
}

export default function DemoTourPanel({ currentDemoStage, demoFeatureOutline }: DemoTourPanelProps) {
  return (
    <section id="demo-feature-outline" className="demo-tour-panel" aria-label="Demo feature outline">
      <style>{`
        .demo-tour-panel {
          background: ${T.bg.navGlass};
          border-bottom: 1px solid ${T.status.amber}24;
          backdrop-filter: blur(28px) saturate(1.35);
          -webkit-backdrop-filter: blur(28px) saturate(1.35);
          max-height: min(62vh, 560px);
          overflow-y: auto;
          overscroll-behavior: contain;
        }
        .demo-tour-panel__inner {
          width: 100%;
          max-width: 960px;
          margin: 0 auto;
          padding: 12px clamp(14px, 3vw, 22px) 14px;
          display: grid;
          gap: 12px;
        }
        .demo-tour-grid {
          display: grid;
          grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr);
          gap: 14px;
          align-items: start;
        }
        .demo-tour-section {
          min-width: 0;
          display: grid;
          gap: 8px;
        }
        .demo-tour-section-title {
          color: ${T.text.primary};
          font-size: 12px;
          font-weight: 950;
          line-height: 1.25;
        }
        .demo-tour-section-note {
          color: ${T.text.secondary};
          font-size: 11.5px;
          font-weight: 600;
          line-height: 1.45;
        }
        .demo-tour-list {
          display: grid;
          gap: 7px;
        }
        .demo-tour-row {
          min-width: 0;
          display: grid;
          grid-template-columns: 74px minmax(0, 1fr);
          gap: 9px;
          padding: 7px 0;
          border-top: 1px solid ${T.border.subtle};
        }
        .demo-tour-row:first-child {
          border-top: none;
        }
        .demo-tour-surface {
          color: ${T.status.amber};
          font-size: 10px;
          font-family: ${T.font.mono};
          font-weight: 900;
          line-height: 1.25;
        }
        .demo-tour-copy {
          min-width: 0;
          display: grid;
          gap: 3px;
        }
        .demo-tour-label {
          color: ${T.text.primary};
          font-size: 11.5px;
          font-weight: 850;
          line-height: 1.3;
        }
        .demo-tour-detail {
          color: ${T.text.secondary};
          font-size: 11px;
          font-weight: 600;
          line-height: 1.42;
        }
        .demo-panel-map {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          column-gap: 12px;
          row-gap: 9px;
        }
        .demo-panel-group {
          min-width: 0;
          display: grid;
          gap: 5px;
          padding-top: 8px;
          border-top: 1px solid ${T.border.subtle};
        }
        .demo-panel-surface {
          color: ${T.text.primary};
          font-size: 10.5px;
          font-weight: 900;
          line-height: 1.25;
        }
        .demo-panel-items {
          color: ${T.text.secondary};
          font-size: 10.5px;
          font-weight: 600;
          line-height: 1.45;
        }
        @media (max-width: 760px) {
          .demo-tour-grid {
            grid-template-columns: 1fr;
          }
          .demo-panel-map {
            grid-template-columns: 1fr;
          }
        }
        @media (max-width: 520px) {
          .demo-tour-row {
            grid-template-columns: 1fr;
            gap: 4px;
          }
          .demo-tour-panel__inner {
            padding-left: 12px;
            padding-right: 12px;
          }
        }
      `}</style>
      <div className="demo-tour-panel__inner">
        <div className="demo-tour-grid">
          <div className="demo-tour-section">
            <div>
              <div className="demo-tour-section-title">
                {currentDemoStage ? `${currentDemoStage.stageLabel}: ${currentDemoStage.name}` : "Demo phase"}
              </div>
              <div className="demo-tour-section-note">
                {currentDemoStage?.outcome || currentDemoStage?.focus || "Use the phase selector to move through the sample household journey."}
              </div>
            </div>
            <div className="demo-tour-list">
              {(currentDemoStage?.highlights || []).map((highlight) => (
                <div className="demo-tour-row" key={`${highlight.surface}-${highlight.label}`}>
                  <div className="demo-tour-surface">{highlight.surface}</div>
                  <div className="demo-tour-copy">
                    <div className="demo-tour-label">{highlight.label}</div>
                    <div className="demo-tour-detail">{highlight.detail}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="demo-tour-section">
            <div>
              <div className="demo-tour-section-title">Feature and panel map</div>
              <div className="demo-tour-section-note">
                Every phase keeps these surfaces available; Bills includes the full recurring-spend workflow.
              </div>
            </div>
            <div className="demo-panel-map">
              {demoFeatureOutline.map((section) => (
                <div className="demo-panel-group" key={section.surface}>
                  <div className="demo-panel-surface">{section.surface}</div>
                  <div className="demo-panel-items">{section.panels.join(" · ")}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
