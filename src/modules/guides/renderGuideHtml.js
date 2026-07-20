import { DARK_TOKENS } from "../constants.js";
import {
  APP_AREAS,
  COMMON_QUESTIONS,
  GUIDE_PATHS,
  PLAN_FACTS,
  PLAN_FEATURES,
  PRICING_FACTS,
  PRIVACY_TOPICS,
  WEEKLY_ROUTINE,
} from "./guideData.js";
import { renderGuideCss } from "./guideStyles.js";

const PAGE_CONFIG = {
  free: {
    eyebrow: "Help center",
    planNote: "Everything you need to build a useful weekly habit on Free.",
  },
  pro: {
    eyebrow: "Help center",
    planNote: "Your full Pro workspace, explained by the outcome you want.",
  },
};

const ICON_PATHS = {
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  audit: '<path d="M4 19V9m5 10V5m5 14v-7m5 7V3"/>',
  bills: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3Z"/><path d="M9 8h6M9 12h6"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M16 3v4M8 3v4M3 10h18"/>',
  chat: '<path d="M21 15a4 4 0 0 1-4 4H8l-5 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4v8Z"/><path d="M8 9h8M8 13h5"/>',
  chevron: '<path d="m9 18 6-6-6-6"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  home: '<path d="m3 11 9-8 9 8v9a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1v-9Z"/>',
  portfolio: '<path d="M4 7h16v13H4zM8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M4 12h16"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  shield: '<path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z"/><path d="m9 12 2 2 4-4"/>',
  spark: '<path d="m12 3 1.4 4.1L17.5 8.5l-4.1 1.4L12 14l-1.4-4.1-4.1-1.4 4.1-1.4L12 3Z"/><path d="m18 14 .8 2.2L21 17l-2.2.8L18 20l-.8-2.2L15 17l2.2-.8L18 14Z"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><path d="M12 3v3M21 12h-3M12 21v-3M3 12h3"/>',
};

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
function renderIcon(name, className = "icon") {
  return `<svg class="${escapeHtml(className)}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[name] || ICON_PATHS.spark}</svg>`;
}

function pathIcon(pathId) {
  if (pathId === "first-win") return "spark";
  if (pathId === "plan-week") return "calendar";
  if (pathId === "cut-costs") return "bills";
  if (pathId === "cards-rewards") return "portfolio";
  return "shield";
}

function areaIcon(areaId) {
  if (areaId === "home") return "home";
  if (areaId === "audit") return "audit";
  if (areaId === "cashflow") return "calendar";
  if (areaId === "portfolio") return "portfolio";
  return "chat";
}

function renderActionButton(action, label, variant = "secondary-button") {
  return `
    <button class="${variant}" type="button" data-guide-action="${escapeHtml(action)}">
      <span>${escapeHtml(label)}</span>
      ${renderIcon("arrow")}
    </button>
  `;
}

function renderGoalCard(path, selected) {
  return `
    <button
      class="goal-card"
      type="button"
      data-guide-path="${escapeHtml(path.id)}"
      aria-pressed="${selected ? "true" : "false"}"
      aria-expanded="${selected ? "true" : "false"}"
      aria-controls="path-${escapeHtml(path.id)}"
      style="--goal-accent:var(--${escapeHtml(path.accent)});--item-accent:var(--${escapeHtml(path.accent)})"
    >
      <span class="goal-icon">${renderIcon(pathIcon(path.id))}</span>
      <span class="goal-card-copy">
        <span class="goal-meta">
          <span class="path-label">${escapeHtml(path.label)}</span>
          <span class="time-chip">${escapeHtml(path.time)}</span>
        </span>
        <h3>${escapeHtml(path.title)}</h3>
        <p>${escapeHtml(path.description)}</p>
      </span>
      <span class="goal-state" data-goal-state="true">${selected ? "Selected" : "View steps"}</span>
    </button>
  `;
}

function renderPathPanel(path, selected) {
  return `
    <article
      class="path-panel"
      id="path-${escapeHtml(path.id)}"
      data-path-panel="${escapeHtml(path.id)}"
      style="--path-accent:var(--${escapeHtml(path.accent)})"
      ${selected ? "" : "hidden"}
    >
      <div class="path-header">
        <span class="area-eyebrow">${escapeHtml(path.label)} · ${escapeHtml(path.time)}</span>
        <h3 tabindex="-1">${escapeHtml(path.title)}</h3>
        <p>${escapeHtml(path.description)}</p>
        <p class="path-note">App shortcuts close the guide and open the selected tool.</p>
      </div>
      <div class="step-list">
        ${path.steps.map((step, index) => `
          <div class="step">
            <span class="step-number">${String(index + 1).padStart(2, "0")}</span>
            <div class="step-copy">
              <h4>${escapeHtml(step.title)}</h4>
              <p>${escapeHtml(step.body)}</p>
            </div>
            ${renderActionButton(step.action, step.actionLabel, "action-button")}
          </div>
        `).join("")}
      </div>
    </article>
  `;
}

function renderArea(area, index) {
  return `
    <details
      class="area-card"
      id="area-${escapeHtml(area.id)}"
      style="--item-accent:var(--${escapeHtml(area.accent)})"
      ${index === 0 ? "open" : ""}
    >
      <summary class="area-summary">
        <span class="area-icon">${renderIcon(areaIcon(area.id))}</span>
        <span>
          <span class="area-title-row">
            <span class="area-eyebrow">${escapeHtml(area.label)} · ${escapeHtml(area.eyebrow)}</span>
          </span>
          <h3>${escapeHtml(area.title)}</h3>
          <p>${escapeHtml(area.description)}</p>
        </span>
        ${renderIcon("chevron", "disclosure-icon")}
      </summary>
      <div class="area-body">
        <ul>
          ${area.bullets.map((bullet) => `<li>${escapeHtml(bullet)}</li>`).join("")}
        </ul>
        ${renderActionButton(area.action, area.actionLabel)}
      </div>
    </details>
  `;
}

function renderRoutineStep(step, index) {
  return `
    <div class="routine-row">
      <span class="routine-number">${String(index + 1).padStart(2, "0")}</span>
      <div class="routine-copy">
        <h3>${escapeHtml(step.title)}</h3>
        <p>${escapeHtml(step.body)}</p>
      </div>
      ${renderActionButton(step.action, step.actionLabel)}
    </div>
  `;
}

function renderPlanComparisonRow(feature) {
  return `
    <div class="comparison-row">
      <strong>${escapeHtml(feature.label)}</strong>
      <div class="comparison-value">
        <span>Free</span>
        <b>${escapeHtml(feature.free)}</b>
      </div>
      <div class="comparison-value">
        <span>Pro</span>
        <b>${escapeHtml(feature.pro)}</b>
      </div>
    </div>
  `;
}

function renderPrivacyTopic(topic) {
  return `
    <article class="privacy-card">
      <h3>${escapeHtml(topic.title)}</h3>
      <p>${escapeHtml(topic.body)}</p>
      ${renderActionButton(topic.action, topic.actionLabel)}
    </article>
  `;
}

function renderFaq(item) {
  return `
    <details class="faq-item">
      <summary>
        <span>${escapeHtml(item.question)}</span>
        ${renderIcon("chevron", "disclosure-icon")}
      </summary>
      <div class="faq-answer"><p>${escapeHtml(item.answer)}</p></div>
    </details>
  `;
}

function buildSearchEntries() {
  return [
    ...GUIDE_PATHS.map((path) => ({
      title: path.title,
      body: path.description,
      target: "start",
      pathId: path.id,
      search: [path.title, path.description, path.keywords, ...path.steps.flatMap((step) => [step.title, step.body])].join(" "),
    })),
    ...APP_AREAS.map((area) => ({
      title: area.label + " · " + area.title,
      body: area.description,
      target: "area-" + area.id,
      search: [area.label, area.eyebrow, area.title, area.description, area.keywords, ...area.bullets].join(" "),
    })),
    ...PRIVACY_TOPICS.map((topic, index) => ({
      title: topic.title,
      body: topic.body,
      target: "privacy",
      search: [topic.title, topic.body, topic.keywords, String(index)].join(" "),
    })),
    ...COMMON_QUESTIONS.map((item, index) => ({
      title: item.question,
      body: item.answer,
      target: "questions",
      search: [item.question, item.answer, item.keywords, String(index)].join(" "),
    })),
  ];
}

function renderSearchResults() {
  return buildSearchEntries().map((entry) => `
    <button
      class="search-result"
      type="button"
      data-search-result="true"
      data-search-text="${escapeHtml(entry.search.toLowerCase())}"
      data-search-target="${escapeHtml(entry.target)}"
      ${entry.pathId ? `data-search-path="${escapeHtml(entry.pathId)}"` : ""}
      hidden
    >
      <span>
        <strong>${escapeHtml(entry.title)}</strong>
        <small>${escapeHtml(entry.body)}</small>
      </span>
      ${renderIcon("arrow")}
    </button>
  `).join("");
}

function renderClientScript() {
  return `
    (function () {
      var pathButtons = Array.from(document.querySelectorAll("[data-guide-path]"));
      var pathPanels = Array.from(document.querySelectorAll("[data-path-panel]"));
      var searchInput = document.querySelector("[data-guide-search]");
      var clearSearch = document.querySelector("[data-clear-search]");
      var searchPanel = document.querySelector("[data-search-panel]");
      var searchSummary = document.querySelector("[data-search-summary]");
      var searchEmpty = document.querySelector("[data-search-empty]");
      var searchResults = Array.from(document.querySelectorAll("[data-search-result]"));
      var toast = document.querySelector("[data-guide-toast]");
      var toastTimer = null;

      function showToast(message) {
        if (!toast) return;
        toast.textContent = message;
        toast.dataset.visible = "true";
        window.clearTimeout(toastTimer);
        toastTimer = window.setTimeout(function () {
          toast.dataset.visible = "false";
        }, 2600);
      }

      function selectPath(pathId, shouldScroll) {
        var selectedPanel = null;
        pathButtons.forEach(function (button) {
          var selected = button.dataset.guidePath === pathId;
          button.setAttribute("aria-pressed", selected ? "true" : "false");
          button.setAttribute("aria-expanded", selected ? "true" : "false");
          var state = button.querySelector("[data-goal-state]");
          if (state) state.textContent = selected ? "Selected" : "View steps";
        });
        pathPanels.forEach(function (panel) {
          var selected = panel.dataset.pathPanel === pathId;
          panel.hidden = !selected;
          if (selected) selectedPanel = panel;
        });
        try {
          window.sessionStorage.setItem("catalyst-guide-last-path", pathId);
        } catch (_error) {
          // The guide still works if storage is unavailable.
        }
        if (shouldScroll && selectedPanel) {
          selectedPanel.scrollIntoView({ behavior: "smooth", block: "start" });
          window.setTimeout(function () {
            var heading = selectedPanel.querySelector("h3");
            if (heading) heading.focus({ preventScroll: true });
          }, 260);
        }
      }

      pathButtons.forEach(function (button) {
        button.addEventListener("click", function () {
          selectPath(button.dataset.guidePath, true);
        });
      });

      try {
        var savedPath = window.sessionStorage.getItem("catalyst-guide-last-path");
        if (savedPath && pathPanels.some(function (panel) { return panel.dataset.pathPanel === savedPath; })) {
          selectPath(savedPath, false);
        }
      } catch (_error) {
        // The first path remains selected.
      }

      document.querySelectorAll("[data-guide-action]").forEach(function (button) {
        button.addEventListener("click", function () {
          var action = button.dataset.guideAction;
          if (!action) return;
          if (window.parent === window) {
            showToast("Open this guide inside Catalyst Cash to jump directly to that tool.");
            return;
          }
          try {
            window.parent.postMessage(
              { type: "CATALYST_GUIDE_ACTION", action: action },
              window.location.origin
            );
          } catch (_error) {
            showToast("That shortcut is unavailable right now. You can still use the app navigation.");
          }
        });
      });

      function clearSearchState(keepFocus) {
        if (!searchInput || !searchPanel) return;
        searchInput.value = "";
        searchPanel.hidden = true;
        searchResults.forEach(function (result) { result.hidden = true; });
        if (clearSearch) clearSearch.hidden = true;
        if (keepFocus) searchInput.focus();
      }

      function updateSearch() {
        if (!searchInput || !searchPanel) return;
        var query = searchInput.value.trim().toLowerCase();
        var terms = query.split(/\\s+/).filter(Boolean);
        if (clearSearch) clearSearch.hidden = query.length === 0;
        if (query.length < 2) {
          searchPanel.hidden = true;
          searchResults.forEach(function (result) { result.hidden = true; });
          return;
        }
        var matchCount = 0;
        searchResults.forEach(function (result) {
          var haystack = result.dataset.searchText || "";
          var matches = terms.every(function (term) { return haystack.indexOf(term) >= 0; });
          result.hidden = !matches;
          if (matches) matchCount += 1;
        });
        searchPanel.hidden = false;
        if (searchSummary) {
          searchSummary.textContent = matchCount + (matchCount === 1 ? " helpful result" : " helpful results");
        }
        if (searchEmpty) searchEmpty.hidden = matchCount !== 0;
      }

      if (searchInput) {
        searchInput.addEventListener("input", updateSearch);
        searchInput.addEventListener("keydown", function (event) {
          if (event.key === "Escape") clearSearchState(true);
        });
      }
      if (clearSearch) {
        clearSearch.addEventListener("click", function () { clearSearchState(true); });
      }

      searchResults.forEach(function (result) {
        result.addEventListener("click", function () {
          var pathId = result.dataset.searchPath;
          var target = document.getElementById(result.dataset.searchTarget || "");
          if (pathId) selectPath(pathId, false);
          clearSearchState(false);
          if (!target) return;
          target.scrollIntoView({ behavior: "smooth", block: "start" });
          window.setTimeout(function () {
            var heading = target.querySelector("h2, h3");
            if (heading) {
              heading.setAttribute("tabindex", "-1");
              heading.focus({ preventScroll: true });
            }
          }, 260);
        });
      });

      var navLinks = Array.from(document.querySelectorAll("[data-section-link]"));
      var sections = navLinks
        .map(function (link) { return document.querySelector(link.getAttribute("href")); })
        .filter(Boolean);
      if ("IntersectionObserver" in window) {
        var observer = new IntersectionObserver(function (entries) {
          var visible = entries
            .filter(function (entry) { return entry.isIntersecting; })
            .sort(function (a, b) { return b.intersectionRatio - a.intersectionRatio; })[0];
          if (!visible) return;
          navLinks.forEach(function (link) {
            link.setAttribute("aria-current", link.getAttribute("href") === "#" + visible.target.id ? "true" : "false");
          });
        }, { rootMargin: "-32% 0px -58% 0px", threshold: [0.05, 0.25, 0.5] });
        sections.forEach(function (section) { observer.observe(section); });
      }
    })();
  `;
}

export function renderGuideHtml(pageTier = "free") {
  const tier = pageTier === "pro" ? "pro" : "free";
  const page = PAGE_CONFIG[tier];
  const plan = PLAN_FACTS[tier];
  const firstPathId = GUIDE_PATHS[0]?.id || "";

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <meta name="color-scheme" content="light dark" />
  <meta name="theme-color" content="${escapeHtml(DARK_TOKENS.bg.base)}" />
  <title>Catalyst Cash ${tier === "pro" ? "Pro" : "Free"} Guide</title>
  <script>
    (function () {
      var requestedTheme = new URLSearchParams(window.location.search).get("theme");
      var prefersLight = window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches;
      document.documentElement.dataset.theme = requestedTheme === "light" || (!requestedTheme && prefersLight) ? "light" : "dark";
    })();
  </script>
  <style>
${renderGuideCss().trimEnd()}
  </style>
</head>
<body data-guide-tier="${escapeHtml(tier)}">
  <a class="skip-link" href="#guide-main">Skip to guide content</a>
  <div class="shell">
    <header class="hero">
      <div class="hero-content">
        <div class="eyebrow-row">
          <span class="eyebrow">${renderIcon("spark")}${escapeHtml(page.eyebrow)}</span>
          <span class="plan-badge">${escapeHtml(plan.badge)} · ${escapeHtml(plan.label)}</span>
        </div>
        <h1>${escapeHtml(plan.heroTitle)}</h1>
        <p class="hero-copy">${escapeHtml(plan.heroBody)} ${escapeHtml(page.planNote)}</p>
        <ol class="guide-flow" aria-label="How to use this guide">
          <li><span class="flow-number">1</span><span><strong>Pick one goal</strong><small>Choose what matters today.</small></span></li>
          <li><span class="flow-number">2</span><span><strong>Follow the steps</strong><small>Use the short path below.</small></span></li>
          <li><span class="flow-number">3</span><span><strong>Open the tool</strong><small>The guide closes and takes you there.</small></span></li>
        </ol>
      </div>
    </header>

    <div class="guide-tools">
      <label class="search-box">
        ${renderIcon("search")}
        <input
          type="search"
          data-guide-search="true"
          aria-label="Search the Catalyst Cash guide"
          placeholder="Search the guide"
          autocomplete="off"
          enterkeyhint="search"
        />
        <button class="clear-search" type="button" data-clear-search="true" aria-label="Clear guide search" hidden>
          ${renderIcon("close")}
        </button>
      </label>
      <nav class="section-nav" aria-label="Guide sections">
        <a href="#start" data-section-link="true" aria-current="true">Goals</a>
        <a href="#app" data-section-link="true" aria-current="false">App map</a>
        <a href="#routine" data-section-link="true" aria-current="false">Routine</a>
        <a href="#plans" data-section-link="true" aria-current="false">Plans</a>
        <a href="#privacy" data-section-link="true" aria-current="false">Privacy</a>
        <a href="#questions" data-section-link="true" aria-current="false">Questions</a>
      </nav>
      <div class="search-results" data-search-panel="true" hidden>
        <p class="search-summary" data-search-summary="true" aria-live="polite">0 helpful results</p>
        <div class="search-list">${renderSearchResults()}</div>
        <p class="search-empty" data-search-empty="true" hidden>No close match yet. Try a tool name like Budget, Audit, backup, or rewards.</p>
      </div>
    </div>

    <main id="guide-main">
      <section class="section" id="start" aria-labelledby="start-title">
        <div class="section-heading">
          <span class="section-meta">${renderIcon("target")}Choose an outcome</span>
          <h2 id="start-title">What do you want to do?</h2>
          <p>Pick one path. Its steps appear below; opening a tool closes the guide and takes you there.</p>
        </div>
        <div class="goal-grid">
          ${GUIDE_PATHS.map((path) => renderGoalCard(path, path.id === firstPathId)).join("")}
        </div>
        <div aria-live="polite">
          ${GUIDE_PATHS.map((path) => renderPathPanel(path, path.id === firstPathId)).join("")}
        </div>
      </section>

      <section class="section" id="app" aria-labelledby="app-title">
        <div class="section-heading">
          <span class="section-meta">${renderIcon("home")}Learn the workspace</span>
          <h2 id="app-title">Five places, each with one job</h2>
          <p>Open a section for the exact path, what it is best at, and where to go next.</p>
        </div>
        <div class="area-grid">
          ${APP_AREAS.map(renderArea).join("")}
        </div>
      </section>

      <section class="section" id="routine" aria-labelledby="routine-title">
        <div class="section-heading">
          <span class="section-meta">${renderIcon("calendar")}Build a useful habit</span>
          <h2 id="routine-title">The weekly loop</h2>
          <p>Catalyst is most useful when it follows real changes. Refresh, review, act, and compare.</p>
        </div>
        <div class="routine-list">
          ${WEEKLY_ROUTINE.map(renderRoutineStep).join("")}
        </div>
      </section>

      <section class="section" id="plans" aria-labelledby="plans-title">
        <div class="section-heading">
          <span class="section-meta">${renderIcon("spark")}Your access</span>
          <h2 id="plans-title">${escapeHtml(plan.label)} plan</h2>
          <p>Use Free for the core weekly loop. Pro expands capacity and depth when Catalyst becomes part of your routine.</p>
        </div>
        <article class="plan-card">
          <div>
            <span class="area-eyebrow">${escapeHtml(plan.badge)}</span>
            <h3>${escapeHtml(plan.label)} is active</h3>
          </div>
          <div class="plan-facts">
            <div class="plan-fact"><span>Briefings</span><strong>${escapeHtml(plan.audits)}</strong></div>
            <div class="plan-fact"><span>Ask AI</span><strong>${escapeHtml(plan.chats)}</strong></div>
            <div class="plan-fact"><span>Connections</span><strong>${escapeHtml(plan.plaid)}</strong></div>
            <div class="plan-fact"><span>History</span><strong>${escapeHtml(plan.history)}</strong></div>
          </div>
        </article>
        <details class="comparison">
          <summary>
            <span>Compare Free and Pro</span>
            ${renderIcon("chevron", "disclosure-icon")}
          </summary>
          <div class="comparison-table">
            ${PLAN_FEATURES.map(renderPlanComparisonRow).join("")}
          </div>
        </details>
        ${tier === "free" ? `
          <aside class="upgrade-callout">
            <span class="callout-icon" style="--item-accent:var(--purple)">${renderIcon("spark")}</span>
            <div class="callout-copy">
              <h3>Upgrade only when the extra workspace helps</h3>
              <p>${escapeHtml(PRICING_FACTS.guidance)}</p>
            </div>
            ${renderActionButton("open_upgrade", "See Pro options", "upgrade-button")}
          </aside>
        ` : `
          <aside class="upgrade-callout">
            <span class="callout-icon" style="--item-accent:var(--green)">${renderIcon("shield")}</span>
            <div class="callout-copy">
              <h3>Your deeper workspace is unlocked</h3>
              <p>Use the extra audits, history, connections, ledger tools, and verified guidance when they support a real decision.</p>
            </div>
          </aside>
        `}
      </section>

      <section class="section" id="privacy" aria-labelledby="privacy-title">
        <div class="section-heading">
          <span class="section-meta">${renderIcon("shield")}Stay in control</span>
          <h2 id="privacy-title">Privacy, security, and recovery</h2>
          <p>Know what stays on your device, what optional features send, and how to get your setup back.</p>
        </div>
        <div class="privacy-grid">
          ${PRIVACY_TOPICS.map(renderPrivacyTopic).join("")}
        </div>
      </section>

      <section class="section" id="questions" aria-labelledby="questions-title">
        <div class="section-heading">
          <span class="section-meta">${renderIcon("chat")}Quick answers</span>
          <h2 id="questions-title">Common questions</h2>
          <p>Short answers to the questions that most often block a useful next step.</p>
        </div>
        <div class="faq-list">
          ${COMMON_QUESTIONS.map(renderFaq).join("")}
        </div>
        <aside class="support-callout">
          <span class="callout-icon">${renderIcon("chat")}</span>
          <div class="callout-copy">
            <h3>Have a question about your own numbers?</h3>
            <p>Ask one focused question and include the decision you are trying to make.</p>
          </div>
          <div class="callout-actions">
            ${renderActionButton("open_chat", "Open Ask AI", "action-button")}
          </div>
        </aside>
      </section>
    </main>

    <footer class="footer">
      <p><strong>Catalyst Cash provides educational analysis and decision support.</strong> It is not tax, legal, investment, or professional financial advice.</p>
      <p>Plan limits come from the same catalog used by the app. Current localized purchase terms appear only in the iOS paywall and Apple confirmation sheet.</p>
    </footer>
  </div>
  <div class="toast" data-guide-toast="true" role="status" aria-live="polite"></div>
  <script>
${renderClientScript().trim()}
  </script>
</body>
</html>`.replace(/[ \t]+$/gm, "");
}
