const DISCORD_COMMUNITY_URL = "https://discord.gg/uyKGmZj5cE";
const DISCORD_SYMBOL_PATH = "M37.1937 0C36.6265 1.0071 36.1172 2.04893 35.6541 3.11392C31.2553 2.45409 26.7754 2.45409 22.365 3.11392C21.9136 2.04893 21.3926 1.0071 20.8254 0C16.6928 0.70613 12.6644 1.94475 8.84436 3.69271C1.27372 14.9098 -0.775214 25.8374 0.243466 36.6146C4.67704 39.8906 9.6431 42.391 14.9333 43.9884C16.1256 42.391 17.179 40.6893 18.0819 38.9182C16.3687 38.2815 14.7133 37.4828 13.1274 36.5567C13.5442 36.2557 13.9493 35.9432 14.3429 35.6422C23.6384 40.0179 34.4039 40.0179 43.711 35.6422C44.1046 35.9663 44.5097 36.2789 44.9264 36.5567C43.3405 37.4943 41.6852 38.2815 39.9604 38.9298C40.8633 40.7009 41.9167 42.4025 43.109 44C48.3992 42.4025 53.3653 39.9137 57.7988 36.6377C59.0027 24.1358 55.7383 13.3007 49.1748 3.70429C45.3663 1.95633 41.3379 0.717706 37.2053 0.0231518L37.1937 0ZM19.3784 29.9816C16.5192 29.9816 14.1461 27.3886 14.1461 24.1821C14.1461 20.9755 16.4266 18.371 19.3669 18.371C22.3071 18.371 24.6455 20.9871 24.5992 24.1821C24.5529 27.377 22.2956 29.9816 19.3784 29.9816ZM38.6639 29.9816C35.7931 29.9816 33.4431 27.3886 33.4431 24.1821C33.4431 20.9755 35.7236 18.371 38.6639 18.371C41.6042 18.371 43.9309 20.9871 43.8846 24.1821C43.8383 27.377 41.581 29.9816 38.6639 29.9816Z";
const CARD_DESIGN_NOTICE = "Card designs and issuer marks are the property of their respective issuers and are shown for identification only.";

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

  document.querySelectorAll(".footer-grid").forEach(footerLinks => {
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

function initCardDesignNotice() {
  document.querySelectorAll(".footer-legal").forEach(footer => {
    if (footer.textContent.includes(CARD_DESIGN_NOTICE)) return;
    footer.appendChild(document.createElement("br"));
    footer.append(CARD_DESIGN_NOTICE);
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

function initReveal() {
  const items = Array.from(document.querySelectorAll(".reveal"));
  if (!items.length) return;

  if (!("IntersectionObserver" in window) || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    items.forEach(item => item.classList.add("in"));
    return;
  }

  const observer = new IntersectionObserver(
    entries => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          entry.target.classList.add("in");
          observer.unobserve(entry.target);
        }
      });
    },
    { rootMargin: "0px 0px -8% 0px", threshold: 0.1 }
  );

  items.forEach(item => observer.observe(item));
}

function initFaqFilter() {
  const input = document.querySelector("[data-faq-input]");
  if (!input) return;

  const items = Array.from(document.querySelectorAll(".faq-item"));
  const cats = Array.from(document.querySelectorAll(".faq-cat"));
  const meta = document.querySelector("[data-faq-meta]");
  const idleText = `${items.length} answers across ${cats.length} sections`;

  function apply() {
    const query = input.value.trim().toLowerCase();
    const tokens = query.split(/\s+/).filter(Boolean);
    let shown = 0;

    items.forEach(item => {
      const hay = `${item.textContent} ${item.dataset.keywords || ""}`.toLowerCase();
      const hit = tokens.every(token => hay.includes(token));
      item.classList.toggle("hide", !hit);
      if (hit) shown++;
    });

    cats.forEach(cat => {
      cat.classList.toggle("hide", !cat.querySelector(".faq-item:not(.hide)"));
    });

    if (meta) {
      meta.textContent = tokens.length
        ? shown
          ? `${shown} ${shown === 1 ? "answer matches" : "answers match"}`
          : "No match. Try shorter words like bank, rewards, backup, or Pro."
        : idleText;
    }
  }

  input.addEventListener("input", apply);
  apply();
}

(() => {
  initDiscordCommunityLinks();
  initCardDesignNotice();
  initNav();
  initReveal();
  initFaqFilter();
})();
