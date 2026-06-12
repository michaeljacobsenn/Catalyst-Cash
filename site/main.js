const DISCORD_COMMUNITY_URL = "https://discord.gg/uyKGmZj5cE";
const DISCORD_SYMBOL_PATH = "M37.1937 0C36.6265 1.0071 36.1172 2.04893 35.6541 3.11392C31.2553 2.45409 26.7754 2.45409 22.365 3.11392C21.9136 2.04893 21.3926 1.0071 20.8254 0C16.6928 0.70613 12.6644 1.94475 8.84436 3.69271C1.27372 14.9098 -0.775214 25.8374 0.243466 36.6146C4.67704 39.8906 9.6431 42.391 14.9333 43.9884C16.1256 42.391 17.179 40.6893 18.0819 38.9182C16.3687 38.2815 14.7133 37.4828 13.1274 36.5567C13.5442 36.2557 13.9493 35.9432 14.3429 35.6422C23.6384 40.0179 34.4039 40.0179 43.711 35.6422C44.1046 35.9663 44.5097 36.2789 44.9264 36.5567C43.3405 37.4943 41.6852 38.2815 39.9604 38.9298C40.8633 40.7009 41.9167 42.4025 43.109 44C48.3992 42.4025 53.3653 39.9137 57.7988 36.6377C59.0027 24.1358 55.7383 13.3007 49.1748 3.70429C45.3663 1.95633 41.3379 0.717706 37.2053 0.0231518L37.1937 0ZM19.3784 29.9816C16.5192 29.9816 14.1461 27.3886 14.1461 24.1821C14.1461 20.9755 16.4266 18.371 19.3669 18.371C22.3071 18.371 24.6455 20.9871 24.5992 24.1821C24.5529 27.377 22.2956 29.9816 19.3784 29.9816ZM38.6639 29.9816C35.7931 29.9816 33.4431 27.3886 33.4431 24.1821C33.4431 20.9755 35.7236 18.371 38.6639 18.371C41.6042 18.371 43.9309 20.9871 43.8846 24.1821C43.8383 27.377 41.581 29.9816 38.6639 29.9816Z";

function discordSymbolSvg() {
  return `<svg viewBox="0 0 59 44" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false"><path d="${DISCORD_SYMBOL_PATH}" fill="currentColor"/></svg>`;
}

function createDiscordCommunityLink(className, label, placement) {
  const link = document.createElement("a");
  link.href = DISCORD_COMMUNITY_URL;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.className = className;
  link.dataset.discordCommunityLink = placement;
  link.setAttribute("aria-label", "Join the Catalyst Cash Discord community");
  link.innerHTML = `${discordSymbolSvg()}<span>${label}</span>`;
  return link;
}

function initDiscordCommunityLinks() {
  const nav = document.getElementById("nav-links");

  if (nav && !nav.querySelector("[data-discord-community-link]")) {
    const appStoreCta = nav.querySelector(".nav-cta");
    const navLink = createDiscordCommunityLink("nav-discord", "Discord", "nav");
    if (appStoreCta) {
      nav.insertBefore(navLink, appStoreCta);
    } else {
      nav.appendChild(navLink);
    }
  }

  document.querySelectorAll(".footer-links").forEach(footerLinks => {
    if (footerLinks.querySelector("[data-discord-community-link]")) return;

    const columns = Array.from(footerLinks.querySelectorAll(".footer-col"));
    const supportColumn = columns.find(column => column.querySelector("h4")?.textContent?.trim().toLowerCase() === "support");
    if (!supportColumn) return;

    const appStoreLink = Array.from(supportColumn.querySelectorAll("a")).find(link => link.href.includes("apps.apple.com"));
    const footerLink = createDiscordCommunityLink("footer-discord", "Join Discord", "footer");
    if (appStoreLink) {
      supportColumn.insertBefore(footerLink, appStoreLink);
    } else {
      supportColumn.appendChild(footerLink);
    }
  });
}

function initNav() {
  const btn = document.getElementById("hamburger-btn");
  const nav = document.getElementById("nav-links");
  const overlay = document.getElementById("mobile-overlay");
  const body = document.body;

  if (!btn || !nav || !body) return;

  function setOpen(open) {
    nav.classList.toggle("open", open);
    btn.classList.toggle("active", open);
    btn.setAttribute("aria-expanded", String(open));
    if (overlay) overlay.classList.toggle("active", open);
    body.classList.toggle("nav-open", open);
  }

  function toggle() {
    setOpen(!nav.classList.contains("open"));
  }

  function close() {
    setOpen(false);
  }

  btn.addEventListener("click", toggle);
  if (overlay) overlay.addEventListener("click", close);

  nav.querySelectorAll("a").forEach(link => {
    link.addEventListener("click", close);
  });

  window.addEventListener("keydown", event => {
    if (event.key === "Escape") close();
  });

  window.addEventListener("resize", () => {
    if (window.innerWidth > 1024) close();
  });
}

function initFaqSearch() {
  const root = document.querySelector("[data-faq-root]");
  if (!root) return;

  const input = root.querySelector("[data-faq-input]");
  const clear = root.querySelector("[data-faq-clear]");
  const resultLabel = root.querySelector("[data-faq-results]");
  const emptyState = root.querySelector("[data-faq-empty]");
  const chips = Array.from(root.querySelectorAll("[data-faq-query]"));

  if (!input || !resultLabel || !emptyState) return;

  const items = Array.from(root.querySelectorAll("[data-faq-item]")).map(item => {
    const question = item.querySelector(".faq-question")?.textContent?.trim() ?? "";
    const answer = item.querySelector(".faq-answer")?.textContent?.trim() ?? "";
    const keywords = item.dataset.keywords ?? "";
    const category = item.dataset.category ?? "";
    const searchable = normalizeFaqText(`${question} ${answer} ${keywords} ${category}`);

    return {
      item,
      questionLabel: question,
      question: normalizeFaqText(question),
      searchable,
      tokens: buildFaqTokenSet(searchable),
      section: item.closest("[data-faq-section]"),
    };
  });

  const sections = Array.from(root.querySelectorAll("[data-faq-section]"));
  const initialQuery = new URLSearchParams(window.location.search).get("q") ?? "";

  function updateUrl(rawQuery) {
    const url = new URL(window.location.href);
    const trimmed = rawQuery.trim();
    if (trimmed) {
      url.searchParams.set("q", trimmed);
    } else {
      url.searchParams.delete("q");
    }
    window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
  }

  function render(rawQuery, shouldUpdateUrl = false) {
    const trimmed = rawQuery.trim();
    const normalizedQuery = normalizeFaqText(trimmed);
    const queryTokens = buildFaqTokenSet(normalizedQuery);
    const rawQueryTokens = tokenizeFaqText(normalizedQuery);
    const minScore = rawQueryTokens.length > 1 ? 40 : 20;
    let visibleCount = 0;
    let topMatch = null;
    let topScore = -1;

    items.forEach(entry => {
      const score = scoreFaqEntry(entry, normalizedQuery, queryTokens, rawQueryTokens);
      const visible = !normalizedQuery || score >= minScore;
      entry.item.hidden = !visible;
      entry.item.style.order = visible ? String(Math.max(0, 200 - score)) : "999";
      entry.item.open = Boolean(normalizedQuery && score >= 42);
      entry.item.classList.toggle("faq-search-match", Boolean(normalizedQuery && visible));
      entry.item.classList.remove("faq-search-top");
      if (visible) visibleCount += 1;
      if (normalizedQuery && visible && score > topScore) {
        topScore = score;
        topMatch = entry;
      }
    });

    if (topMatch) {
      topMatch.item.classList.add("faq-search-top");
    }

    sections.forEach(section => {
      const hasVisibleItems = Array.from(section.querySelectorAll("[data-faq-item]")).some(item => !item.hidden);
      section.hidden = !hasVisibleItems;
    });

    if (!normalizedQuery) {
      resultLabel.textContent = `Browse ${items.length} answers across ${sections.length} categories.`;
      emptyState.hidden = true;
    } else if (visibleCount > 0) {
      const answerLabel = visibleCount === 1 ? "answer" : "answers";
      const topLabel = topMatch ? ` Top match: ${topMatch.questionLabel}.` : "";
      resultLabel.textContent = `Showing ${visibleCount} ${answerLabel} for "${trimmed}".${topLabel}`;
      emptyState.hidden = true;
    } else {
      resultLabel.textContent = `No exact match needed. Try "bank", "rewards", "budget", "backup", or "Pro".`;
      emptyState.hidden = false;
    }

    if (clear) {
      clear.hidden = !trimmed;
    }

    chips.forEach(chip => {
      const chipQuery = normalizeFaqText(chip.dataset.faqQuery ?? "");
      chip.classList.toggle("active", Boolean(normalizedQuery && chipQuery === normalizedQuery));
    });

    if (shouldUpdateUrl) {
      updateUrl(trimmed);
    }
  }

  chips.forEach(chip => {
    chip.addEventListener("click", () => {
      const query = chip.dataset.faqQuery ?? "";
      input.value = query;
      render(query, true);
      input.focus();
    });
  });

  input.value = initialQuery;
  input.addEventListener("input", event => {
    const nextValue = event.currentTarget instanceof HTMLInputElement ? event.currentTarget.value : "";
    render(nextValue, true);
  });

  clear?.addEventListener("click", () => {
    input.value = "";
    render("", true);
    input.focus();
  });

  render(initialQuery, false);
}

function normalizeFaqText(value) {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const FAQ_STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "be",
  "can",
  "do",
  "does",
  "for",
  "from",
  "how",
  "i",
  "if",
  "is",
  "it",
  "my",
  "of",
  "on",
  "or",
  "the",
  "to",
  "what",
  "when",
  "why",
  "with",
  "your",
]);

const FAQ_ALIAS_MAP = {
  mint: ["migration", "switch", "credit", "karma"],
  credit: ["mint", "karma"],
  karma: ["mint", "credit"],
  switch: ["migration", "move", "replace", "mint", "monarch", "rocket", "ynab"],
  migration: ["switch", "move", "replace", "mint", "monarch", "rocket", "ynab"],
  move: ["migration", "switch", "replace"],
  replace: ["switch", "migration"],
  bank: ["institution", "plaid", "account", "accounts"],
  plaid: ["bank", "institution", "account", "sync"],
  sync: ["refresh", "update", "live", "stale"],
  refresh: ["sync", "update", "live"],
  update: ["sync", "refresh", "stale"],
  backup: ["restore", "recovery", "export"],
  restore: ["backup", "recovery"],
  recovery: ["backup", "restore"],
  history: ["ledger", "transactions", "archive", "import", "export"],
  ledger: ["history", "transactions", "export"],
  transactions: ["ledger", "history", "import", "export"],
  pro: ["pricing", "upgrade", "plan", "subscription", "premium"],
  pricing: ["pro", "plan", "subscription", "upgrade"],
  subscription: ["pricing", "plan", "pro"],
  askai: ["ai", "chat"],
  ai: ["askai", "chat"],
  reward: ["card", "merchant", "nearby", "store", "mall"],
  rewards: ["card", "merchant", "nearby", "store", "mall"],
  card: ["reward", "rewards", "merchant", "category"],
  nearby: ["merchant", "location", "mall", "store"],
  mall: ["nearby", "merchant", "store", "location"],
  budget: ["bills", "line", "category", "seed"],
  demo: ["sample", "scenario", "restore"],
};

function stemFaqToken(token) {
  if (token.endsWith("ies") && token.length > 4) return `${token.slice(0, -3)}y`;
  if (token.endsWith("ing") && token.length > 5) return token.slice(0, -3);
  if (token.endsWith("ed") && token.length > 4) return token.slice(0, -2);
  if (token.endsWith("s") && token.length > 4) return token.slice(0, -1);
  return token;
}

function tokenizeFaqText(text) {
  const normalized = normalizeFaqText(text);
  const rawTokens = normalized.split(" ").filter(Boolean);
  const stemmedTokens = rawTokens.map(stemFaqToken).filter(Boolean);
  const filteredTokens = stemmedTokens.filter(token => !FAQ_STOP_WORDS.has(token));
  return filteredTokens.length ? filteredTokens : stemmedTokens;
}

function buildFaqTokenSet(text) {
  const tokens = new Set(tokenizeFaqText(text));

  Array.from(tokens).forEach(token => {
    const aliases = FAQ_ALIAS_MAP[token] ?? [];
    aliases.forEach(alias => tokens.add(alias));
  });

  return tokens;
}

function scoreFaqEntry(entry, normalizedQuery, queryTokens, rawQueryTokens) {
  if (!normalizedQuery) return 1;

  let score = 0;

  if (entry.searchable.includes(normalizedQuery)) score += 70;
  if (entry.question.includes(normalizedQuery)) score += 50;

  let directMatches = 0;

  rawQueryTokens.forEach(token => {
    if (entry.tokens.has(token)) {
      directMatches += 1;
    }
  });

  queryTokens.forEach(token => {
    if (entry.tokens.has(token)) {
      score += token.length >= 5 ? 5 : 3;
    }
  });

  score += directMatches * 18;

  if (rawQueryTokens.length > 1 && directMatches === rawQueryTokens.length) {
    score += 24;
  } else if (directMatches > 0) {
    score += 6;
  }

  return score;
}

(() => {
  initDiscordCommunityLinks();
  initNav();
  initFaqSearch();
})();
