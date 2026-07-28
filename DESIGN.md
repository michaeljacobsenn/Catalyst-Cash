---
name: Catalyst Cash
description: A private, answer-first financial decision system for iPhone.
colors:
  ink-base: "#050812"
  ink-card: "#0B111C"
  ink-elevated: "#111827"
  ink-surface: "#172235"
  text-primary: "#F1F7FF"
  text-secondary: "#AEBBD1"
  text-dim: "#7F8DA6"
  text-muted: "#6F7C94"
  catalyst-violet: "#9B6CFF"
  catalyst-violet-deep: "#6C3DF4"
  progress-emerald: "#43F19A"
  interface-teal: "#2DD4BF"
  info-blue: "#72D7FF"
  review-amber: "#D4A15F"
  destructive-red: "#DE6B72"
  paper-base: "#F6F8FC"
  paper-card: "#FFFFFF"
  paper-text: "#161C26"
  paper-violet: "#7B69D8"
  paper-emerald: "#29956A"
typography:
  display:
    fontFamily: "SF Pro Display, -apple-system, BlinkMacSystemFont, system-ui, sans-serif"
    fontSize: "48px"
    fontWeight: 700
    lineHeight: 1
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "SF Pro Display, -apple-system, BlinkMacSystemFont, system-ui, sans-serif"
    fontSize: "32px"
    fontWeight: 700
    lineHeight: 1.12
    letterSpacing: "-0.01em"
  title:
    fontFamily: "SF Pro Display, -apple-system, BlinkMacSystemFont, system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 700
    lineHeight: 1.25
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, system-ui, SF Pro Text, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "-apple-system, BlinkMacSystemFont, system-ui, SF Pro Text, sans-serif"
    fontSize: "12px"
    fontWeight: 650
    lineHeight: 1.4
  mono:
    fontFamily: "ui-monospace, SF Mono, JetBrains Mono, monospace"
    fontSize: "11px"
    fontWeight: 700
    lineHeight: 1.35
    letterSpacing: "0.08em"
  website-display:
    fontFamily: "Clash Display, SF Pro Display, system-ui, sans-serif"
    fontSize: "clamp(2.6rem, 7vw, 5.8rem)"
    fontWeight: 600
    lineHeight: 0.94
    letterSpacing: "-0.035em"
  website-body:
    fontFamily: "Switzer, -apple-system, BlinkMacSystemFont, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.6
rounded:
  sm: "12px"
  md: "16px"
  lg: "20px"
  xl: "28px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
  2xl: "32px"
components:
  button-primary:
    backgroundColor: "{colors.catalyst-violet-deep}"
    textColor: "#FFFFFF"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "0 18px"
    height: "44px"
  button-secondary:
    backgroundColor: "{colors.ink-surface}"
    textColor: "{colors.text-primary}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "0 18px"
    height: "44px"
  input:
    backgroundColor: "{colors.ink-surface}"
    textColor: "{colors.text-primary}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "0 14px"
    height: "44px"
  card:
    backgroundColor: "{colors.ink-card}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.lg}"
    padding: "20px"
  sheet:
    backgroundColor: "{colors.ink-elevated}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.xl}"
    padding: "24px"
---

# Design System: Catalyst Cash

## Overview

**Creative North Star: "The Private Ledger"**

Catalyst Cash should feel like a calm, precise financial instrument that gives the answer first, explains it clearly, and keeps the user in control. The iPhone app is the primary product. The website is its editorial, product-proof expression rather than a separate visual identity.

The experience is dark-first and trust-led, with deep navy foundations, restrained violet brand emphasis, and emerald reserved for positive outcomes. Existing routes, factual copy, analytics hooks, logo assets, legal language, and real product screenshots remain canonical unless a product decision explicitly changes them.

**Key Characteristics:**

- Answer-first hierarchy
- Calm, high-contrast dark surfaces
- Restrained violet identity with semantic emerald feedback
- Native iPhone behavior for routine interactions
- Purposeful, interruptible motion
- Shared components and predictable behavior across app and website

### Named Rules

**The Answer-First Rule.** Lead with the current answer or decision, then supporting context, then actions.

**The Two-Accent Rule.** Violet identifies Catalyst and selection; emerald communicates positive financial state. Do not decorate a surface with both unless their meanings are clear.

**The Native Choice Rule.** Use a real platform-native select for short, ordinary value lists. Use a searchable selection sheet only when volume or lookup cost makes search materially useful, including issuer and card catalogs. Action menus are menus, not dropdown fields.

**The Motion Has a Job Rule.** Motion may explain entry, exit, hierarchy, continuity, direct manipulation, or earned feedback. It must not delay routine work or run forever for decoration.

**The 44-Point Rule.** Every interactive target is at least 44 by 44 points, even when its visible icon is smaller.

## Colors

The palette is a private midnight workspace with restrained, legible signals rather than a field of competing neon accents.

### Primary

- **Catalyst Violet** (`#9B6CFF`): Brand, focus, selection, and primary action.
- **Deep Catalyst Violet** (`#6C3DF4`): Button depth and pressed states.

### Secondary

- **Progress Emerald** (`#43F19A`): Positive financial state and success.
- **Interface Teal** (`#2DD4BF`): Secondary informational chrome.

### Tertiary

- **Information Blue** (`#72D7FF`): Informational state.
- **Review Amber** (`#D4A15F`): Warning and review-needed state.
- **Destructive Red** (`#DE6B72`): Error and destructive state.

### Neutral

- **Midnight Base** (`#050812`): App and page background.
- **Ledger Card** (`#0B111C`): Primary grouped surfaces.
- **Raised Ink** (`#111827`): Sheets, dialogs, and raised controls.
- **Control Slate** (`#172235`): Inputs, selected rows, and nested regions.
- **Paper White** (`#F1F7FF`): Headings and essential values.
- **Quiet Silver** (`#AEBBD1`): Supporting copy.
- **Evidence Gray** (`#7F8DA6`): Tertiary metadata.
- **Resting Gray** (`#6F7C94`): Lowest-emphasis readable labels.

Light mode uses `#F6F8FC` for the base, white for cards, `#161C26` for primary text, `#7B69D8` for violet, and `#29956A` for emerald. Preserve the same semantic roles; do not merely invert dark colors.

### Named Rules

**The One Dominant Accent Rule.** One accent leads each component. Status colors describe status; they are not decorative alternatives.

**The Evidence Beyond Color Rule.** Financial meaning always has a text, icon, shape, or position cue in addition to color.

## Typography

**Display Font:** SF Pro Display (with Apple system fallbacks)

**Body Font:** SF Pro Text (through the Apple system stack)

**Label/Mono Font:** SF Mono-compatible system monospace

**Website Display Font:** Clash Display (with SF Pro Display and system fallbacks)

**Website Body Font:** Switzer (with Apple system fallbacks)

**Character:** The app uses native optical sizing and familiar iOS rhythm. The website uses a more editorial headline voice while retaining the app's calm precision.

### Hierarchy

- **Display** (700, 48px, 1): Rare app-level statements and consequential values.
- **Headline** (700, 32px, 1.12): Page and major section anchors.
- **Title** (700, 20px, 1.25): Cards, sheets, and decision groups.
- **Body** (400, 14px, 1.45): Explanations and routine content; expand to 16px on editorial website copy.
- **Label** (650, 12px, 1.4): Controls and compact metadata.
- **Mono Label** (700, 11px, 0.08em tracking): Short uppercase eyebrows, system facts, and evidence markers only.

### Named Rules

**The Sentence-Case Rule.** Actions and headings use sentence case. Uppercase monospace is reserved for short eyebrow text.

**The Critical Value Rule.** Decision-critical values receive size before weight and never truncate solely to preserve a fixed card height.

## Layout

Use a 4-point base grid with the shared steps `4, 8, 12, 16, 24, 32`. Standard app page padding is 16 points on compact widths, with 24 to 32 points separating major sections. Cards use 16 to 24 points of internal space depending on information density.

The answer occupies the strongest position. Supporting explanation follows directly. Primary actions sit near the outcome they affect; secondary and destructive actions remain visibly distinct. Settings use predictable grouped rows. Repeated entities use stable row geometry so scanning feels effortless.

Respect iPhone safe areas. Avoid fixed heights where copy, Dynamic Type, localized strings, keyboard appearance, or validation messages can change content. On the website, use a centered editorial grid, fluid type, and content-led breakpoints rather than shrinking a desktop canvas.

## Elevation & Depth

Depth is a hybrid of tonal layering, quiet borders, and restrained shadows. It communicates containment and interaction, not importance by itself. Cards use a quiet border and low shadow. Dialogs and sheets use the elevated surface, a stronger boundary, and one backdrop. Translucent material appears only when the content behind it provides useful spatial context.

### Shadow Vocabulary

- **Quiet Edge** (`0 1px 2px rgba(0,0,0,0.24)`): Compact controls and subtle separation.
- **Ledger Card** (`0 10px 28px rgba(0,0,0,0.22), 0 2px 8px rgba(0,0,0,0.12)`): Primary grouped surfaces.
- **Presented Surface** (`0 16px 40px rgba(0,0,0,0.28), 0 6px 18px rgba(0,0,0,0.14)`): Dialogs, sheets, and temporary elevated content.
- **Brand Trace** (`0 0 26px rgba(155,108,255,0.12)`): Rare, static identity emphasis.

### Named Rules

**The Containment Before Shadow Rule.** Use tonal steps and subtle borders before adding stronger shadows.

**The No Attention Loop Rule.** A routine setting, offer, or control never uses a perpetual glow, shimmer, or bounce to demand attention.

## Shapes

The radius scale is 12, 16, 20, and 28 points. Inputs and compact controls use 12 to 16 points. Cards and grouped surfaces use 16 to 20 points. Sheets and major presentation surfaces use 28 points at exposed corners.

Pills are reserved for tags, compact filters, segmented controls, and short status labels. Borders are usually one pixel and subdued. A selected state combines color, boundary, and an icon or text cue rather than relying on fill alone.

## Components

### Buttons

Buttons are tactile and confident without becoming loud.

- **Shape:** Rounded rectangle, normally 16px.
- **Primary:** Deep violet, 44px minimum height, 18px horizontal padding; large calls to action are 52px.
- **Hover / Focus:** Immediate color response, visible three-pixel focus ring, and restrained press feedback. Hover motion is limited to devices with fine pointers.
- **Secondary / Quiet / Destructive:** Share geometry and loading behavior; differ through semantic color and emphasis.

### Inputs and Choices

Inputs are calm, labeled, and resilient.

- **Style:** Raised ink or control slate background, subdued border, 12 to 16px radius, 44px minimum target.
- **Focus:** Violet boundary plus visible focus ring.
- **Error / Disabled:** Preserve entered work, explain recovery, and use more than color.
- **Native selection:** Short ordinary lists use the native iOS picker through a real HTML `select` in the web runtime.
- **Searchable selection:** Large or unfamiliar catalogs may use a searchable sheet. Issuer and card selection stay searchable because Catalyst Cash supports enough choices that lookup is meaningfully faster.

### Cards / Containers

Cards group one idea. They use Ledger Card or Raised Ink, 16 to 20px corners, a quiet border, low shadow, and 16 to 24px internal padding. Avoid nested cards when spacing and dividers can establish the same structure.

### Dialogs and Sheets

Use the shared dialog surface for focus containment, scroll locking, Escape or backdrop behavior, safe-area spacing, and symmetric entry and exit. A grabber appears only when the sheet is actually draggable. Titles describe the decision; descriptions explain consequences; the primary action is unambiguous.

### Navigation

Bottom navigation keeps icon and label visible, uses 44-point targets, and indicates the active destination with more than color. Website navigation keeps the current page visible, contains keyboard focus on mobile, and restores focus when closed.

### Empty, Loading, Error, and Success States

Every state answers what happened, what the user can do next, and whether data is safe. Skeletons approximate final geometry. Empty states teach without shaming. Errors preserve entered work and offer recovery. Success feedback is brief unless the outcome is genuinely earned or consequential.

## Do's and Don'ts

### Do

- **Do** put the user's current financial answer before charts and history.
- **Do** reuse shared action, dialog, spacing, color, and motion primitives.
- **Do** keep manual entry first-class and connected-account assistance optional.
- **Do** use native iOS behavior for short selections and familiar system interactions.
- **Do** keep motion interruptible, fast, and reversible; honor reduced motion without removing useful state feedback.
- **Do** test dark and light themes, compact and large widths, keyboard navigation, VoiceOver semantics, and real iPhone safe areas.
- **Do** keep website facts and shell elements generated from a single canonical source.

### Don't

- **Don't** add ornamental gradients, perpetual shimmer, bouncing, or glow to routine surfaces.
- **Don't** animate core navigation, charts, or list rows merely to make the interface feel busy.
- **Don't** use tiny icon buttons, nested clickable controls, false drag handles, or invisible active states.
- **Don't** replace a useful searchable issuer or card catalog with a long native picker.
- **Don't** invent product claims, testimonials, plan limits, prices, or security promises.
- **Don't** create one-off modal, button, or spacing systems inside feature files.
- **Don't** hide destructive consequences, silently resolve ambiguous financial choices, or make AI output look more certain than deterministic calculations.
