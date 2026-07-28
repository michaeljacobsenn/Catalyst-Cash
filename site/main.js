function initNav() {
  const button = document.getElementById("hamburger-btn");
  const nav = document.getElementById("nav-links");
  const overlay = document.getElementById("mobile-overlay");
  const desktopQuery = window.matchMedia("(min-width: 1025px)");

  if (!button || !nav) return;

  let previousFocus = null;

  function isOpen() {
    return nav.classList.contains("open");
  }

  function focusableItems() {
    return [button, ...nav.querySelectorAll("a[href], button:not([disabled])")];
  }

  function syncAccessibility(open) {
    const mobileClosed = !desktopQuery.matches && !open;
    button.setAttribute("aria-expanded", String(open));
    button.setAttribute("aria-controls", "nav-links");
    nav.setAttribute("aria-hidden", String(mobileClosed));
    nav.inert = mobileClosed;
  }

  function setOpen(open, { restoreFocus = true } = {}) {
    const nextOpen = Boolean(open && !desktopQuery.matches);
    if (nextOpen && !isOpen()) {
      previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : button;
    }

    nav.classList.toggle("open", nextOpen);
    button.classList.toggle("active", nextOpen);
    overlay?.classList.toggle("active", nextOpen);
    document.body.classList.toggle("nav-open", nextOpen);
    syncAccessibility(nextOpen);

    if (nextOpen) {
      requestAnimationFrame(() => nav.querySelector("a[href]")?.focus());
    } else if (restoreFocus && previousFocus?.isConnected) {
      previousFocus.focus({ preventScroll: true });
    }
  }

  button.addEventListener("click", () => setOpen(!isOpen()));
  overlay?.addEventListener("click", () => setOpen(false));
  nav.querySelectorAll("a").forEach((link) => {
    link.addEventListener("click", () => setOpen(false, { restoreFocus: false }));
  });

  document.addEventListener("keydown", (event) => {
    if (!isOpen()) return;
    if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
      return;
    }
    if (event.key !== "Tab") return;

    const items = focusableItems();
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  });

  const handleModeChange = () => {
    if (desktopQuery.matches) {
      nav.classList.remove("open");
      button.classList.remove("active");
      overlay?.classList.remove("active");
      document.body.classList.remove("nav-open");
      nav.removeAttribute("aria-hidden");
      nav.inert = false;
      button.setAttribute("aria-expanded", "false");
      return;
    }
    syncAccessibility(isOpen());
  };

  desktopQuery.addEventListener?.("change", handleModeChange);
  handleModeChange();
}

function initReveal() {
  const items = Array.from(document.querySelectorAll(".reveal"));
  if (!items.length) return;

  if (!("IntersectionObserver" in window) || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    items.forEach((item) => item.classList.add("in"));
    return;
  }

  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add("in");
        observer.unobserve(entry.target);
      });
    },
    { rootMargin: "0px 0px -8% 0px", threshold: 0.1 }
  );

  items.forEach((item) => observer.observe(item));
}

function initFaqDisclosures() {
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  document.querySelectorAll(".faq-item").forEach((details) => {
    const summary = details.querySelector(":scope > summary");
    if (!summary || details.querySelector(":scope > .faq-answer")) return;

    const answer = document.createElement("div");
    answer.className = "faq-answer";
    const answerInner = document.createElement("div");
    answerInner.className = "faq-answer-inner";
    Array.from(details.children)
      .filter((child) => child !== summary)
      .forEach((child) => answerInner.appendChild(child));
    answer.appendChild(answerInner);
    details.appendChild(answer);

    let closeTimer = 0;
    const showAnswer = () => {
      if (!details.open) return;
      requestAnimationFrame(() => details.setAttribute("data-answer-visible", "true"));
    };

    summary.addEventListener("click", (event) => {
      if (!details.open || reduceMotion) return;
      event.preventDefault();
      details.removeAttribute("data-answer-visible");
      window.clearTimeout(closeTimer);

      const finishClose = () => {
        details.open = false;
        details.removeAttribute("data-answer-closing");
      };
      details.setAttribute("data-answer-closing", "true");
      answer.addEventListener(
        "transitionend",
        (transitionEvent) => {
          if (transitionEvent.target === answer && transitionEvent.propertyName === "opacity") finishClose();
        },
        { once: true }
      );
      closeTimer = window.setTimeout(finishClose, 180);
    });

    details.addEventListener("toggle", () => {
      if (details.open) showAnswer();
      else details.removeAttribute("data-answer-visible");
    });

    if (details.open) showAnswer();
  });
}

function initFaqFilter() {
  const input = document.querySelector("[data-faq-input]");
  if (!input) return;

  const items = Array.from(document.querySelectorAll(".faq-item"));
  const categories = Array.from(document.querySelectorAll(".faq-cat"));
  const meta = document.querySelector("[data-faq-meta]");
  const idleText = `${items.length} answers across ${categories.length} sections`;

  function apply() {
    const tokens = input.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    let shown = 0;

    items.forEach((item) => {
      const haystack = `${item.textContent} ${item.dataset.keywords || ""}`.toLowerCase();
      const matches = tokens.every((token) => haystack.includes(token));
      item.classList.toggle("hide", !matches);
      if (matches) shown += 1;
    });

    categories.forEach((category) => {
      category.classList.toggle("hide", !category.querySelector(".faq-item:not(.hide)"));
    });

    if (!meta) return;
    meta.textContent = tokens.length
      ? shown
        ? `${shown} ${shown === 1 ? "answer matches" : "answers match"}`
        : "No match. Try shorter words like bank, rewards, backup, or Pro."
      : idleText;
  }

  input.addEventListener("input", apply);
  apply();
}

(() => {
  initNav();
  initReveal();
  initFaqDisclosures();
  initFaqFilter();
})();
