# CONTENT_ENGINE.md — Organic content strategy (review-and-post)

> Source of truth for the weekly organic content engine. The scheduled task `catalyst-cash-content-engine` reads this each run and drafts a ready-to-post content pack to `docs/marketing/content/`. **Review-and-post only:** the task drafts; Michael reviews and posts manually. It never auto-posts (and Reddit/creator posting can't be automated without getting flagged as spam anyway).

## Product / positioning
iPhone-first, **privacy-first** personal finance app. Core hooks: maximize **credit-card rewards + welcome bonuses**, find **forgotten subscriptions**, track **net worth / debt**, link accounts via Plaid — all with a privacy-first, on-device-leaning stance. Pro: $12.99/mo · $119.99/yr · $249.99 lifetime.

## Channel priority (phased)
1. **Reddit + communities** — PRIMARY. Highest trust + intent for finance; free. The rewards/welcome-bonus angle fits r/churning, r/CreditCards; the "Mint shut down, what now?" angle fits r/personalfinance, r/ynab, r/budgeting.
2. **Finance creator outreach** — start in parallel; relationships take weeks. Gifted/affiliate, low cash. Trust transfer matters hugely for a money app.
3. **X / Threads / LinkedIn** — light, ongoing; build an owned audience.
4. **Product Hunt** — one-time launch kit; time it for when there are a few App Store reviews so the spike converts.

**Cross-cutting, do-once, highest-leverage (not weekly):**
- **ASO** — optimize App Store title/subtitle/keyword field/screenshots. Free, compounds across every channel, and lowers future ASA cost by improving ad relevance. Do this first.
- **Trust assets** — a founder/About page (who + why) and a clear data/security page. Critical for a *money* app: it's the answer to the "can I trust you with my bank data?" question every finance-community reader will ask.
- **Reviews drive** — prompt happy early users for App Store reviews (gates ASO, Product Hunt, and ad relevance). Respond to every review and every comment personally early on — it manufactures advocates.

## Reddit reality (DO NOT get banned)
Most finance subs **restrict or ban app self-promotion**. The engine must draft **value-first** content, not ads:
- **Promotion-friendly subs** (OK to post the app, with an honest "I built this" maker framing): r/iosapps, r/apphookup, r/SideProject, r/alphaandbetausers, r/iphoneapps.
- **Value-only subs** (NO direct promo — participate genuinely, mention the app only if a rule allows or someone asks, always disclose you're the maker): r/personalfinance, r/churning, r/CreditCards, r/ynab, r/budgeting, r/Frugal.
- Rules every draft must follow: respect each sub's self-promo ratio (often 9:1), **always disclose affiliation**, lead with genuine help, no guarantees, never astroturf or use sockpuppets, one sub at a time (no copy-paste blasting → spam filters).

### Reddit account warm-up & safety (do this BEFORE promoting)
- **A brand-new account that immediately promotes is the #1 spam signal.** Most finance subs enforce minimum account age + comment karma; new-account promo gets auto-removed or shadowbanned (you won't even know).
- **Use ONE real account and warm it up** for ~1–2 weeks first: comment genuinely, build to ~50–100+ comment karma, read each sub's rules/wiki. Then post.
- **Never create multiple accounts / sockpuppets / vote rings.** That's ban-evasion and vote manipulation → sitewide ban, and it can torch the brand if exposed. "Engagement farming" here means *legitimate community participation*, not manipulation.
- Prefer an account with some history/identity over a throwaway; finance communities trust real humans.

### Privacy-claim accuracy (compliance AND trust)
The app uses Plaid + a backend worker, so data does leave the device. **Do not claim "data never leaves your phone" or "fully on-device" if untrue.** Use precise, defensible language: "privacy-first," "we don't sell your data," "your financial data isn't monetized/brokered" — only if literally true. Overstating privacy is both a legal risk and, in finance communities, a credibility-killer that invites scrutiny.

## Compliance guardrails (all channels)
No guaranteed savings/returns. **Not financial advice.** Privacy claims must be literally true (match real app behavior). Disclose maker/affiliation. Promo claims current and accurate. Anything that can't be made compliant is dropped.

## Weekly pack contents (what each run produces)
A dated file in `docs/marketing/content/` with, in priority order:
1. **Reddit (primary):** 1–2 ready-to-post items for promotion-friendly subs (title + body + which sub + why), plus 2–3 value comments/answers for live threads in value-only subs (with the disclosure line). Each tagged with the sub's key rule.
2. **Creator outreach:** 2–3 personalized DM/email drafts + a shortlist of FinTok/YouTube finance creators to approach (with the angle to pitch each).
3. **X / Threads / LinkedIn:** 2–3 short posts/threads (rewards tip, privacy angle, build-in-public update).
4. **Note:** flag when it's time for the one-time **Product Hunt** kit (after first reviews land).

Each item: copy-paste ready, compliant, and labeled with where to post + any rule to respect. Michael reviews, tweaks, posts.

**Formatting + voice rules for the pack itself (Michael's preferences):**
- NO em dashes anywhere. Use commas or periods.
- Conversational, relatable voice, same as the website.
- Plain, easy-to-copy text. Do NOT wrap post copy in blockquotes, code fences, or heavy `**Title:**`/`**Body:**` labels. A short plain label line, then the text on its own, so it can be selected and pasted in one grab.
- Minimal markdown decoration. Light section headers are fine; avoid nested bold and quote blocks.

**Account-state awareness:** if Michael's Reddit account is new/low-karma, the pack must lead with a warm-up plan (genuine comments, ~50-100 karma first) and hold promo posts until later, rather than telling him to post promo immediately.

## Measurement
Tie back to the Amplitude funnel (now live) + App Store Connect. Watch which channels precede `app_opened`/`setup_completed` upticks. Refine angles toward whatever converts. Related: [[KEYWORD_CSV_FORMAT]] (paid side), AD_PLAYBOOK.md (compliance).
