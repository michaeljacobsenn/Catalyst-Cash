import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Strip 'crossorigin' from <script> and <link> tags — it causes issues in Capacitor's
// WKWebView which serves content from capacitor:// scheme.
function stripCrossorigin() {
  return {
    name: "strip-crossorigin",
    enforce: "post",
    transformIndexHtml(html) {
      // Strip crossorigin from all tags (script and link modulepreload)
      return html.replace(/ crossorigin/g, "");
    },
  };
}

export default defineConfig({
  plugins: [react(), stripCrossorigin()],
  // Capacitor requires assets served from root, not a sub-path
  base: "/",
  worker: {
    format: "es",
  },
  build: {
    outDir: "dist",
    rollupOptions: {
      output: {
        hoistTransitiveImports: false,
        manualChunks(id) {
          // React core
          if (id.includes("node_modules/react-dom") || id.includes("node_modules/react/")) {
            return "vendor-react";
          }
          // Capacitor plugins (many small packages)
          if (id.includes("node_modules/@capacitor") || id.includes("node_modules/@capacitor-community")) {
            return "vendor-capacitor";
          }
          // AI prompts — large text blob (~85 KB source)
          if (id.includes("/modules/prompts.js")) {
            return "prompts";
          }
          // Issuer card catalog — large static data
          if (id.includes("/modules/issuerCards.js")) {
            return "card-catalog";
          }
          // Market data worker + ticker universe
          if (id.includes("/modules/marketData.js")) {
            return "market-data";
          }
          // Plaid implementation stays in one lazy shared chunk. Keep the tiny
          // state/portfolio helpers separate because App boot already imports them.
          if (
            id.includes("/modules/plaid/connectionState.js") ||
            id.includes("/modules/plaid/connectionPortfolio.js")
          ) {
            return "plaid-state";
          }
          if (id.includes("/modules/plaid/")) {
            return "plaid";
          }
          // Export pipeline stays cold until a user actually exports
          if (id.includes("/modules/auditExports.js")) {
            return "audit-exports";
          }
          if (id.includes("/modules/nativeExport.js")) {
            return "native-export";
          }
          // Charting library (recharts + d3 deps)
          if (id.includes("node_modules/recharts") || id.includes("node_modules/d3-")) {
            return "vendor-charts";
          }
          // Animation library (framer-motion)
          if (id.includes("node_modules/framer-motion")) {
            return "vendor-motion";
          }
          // Icon library (lucide-react)
          if (id.includes("node_modules/lucide-react")) {
            return "vendor-icons";
          }
          // Welcome is synchronous on first launch. Keep the shared controls in
          // a small first-render chunk and defer form-heavy controls with later pages.
          if (id.includes("/modules/tabs/setupWizard/basicPrimitives.")) {
            return "welcome-primitives";
          }
          if (id.includes("/modules/tabs/setupWizard/primitives.")) {
            return "wizard-primitives";
          }
          // Negotiation scripts — large text blob, cold until user opens negotiation
          if (id.includes("/modules/negotiation.js")) {
            return "negotiation";
          }
          // Decision rules engine — only needed at audit time
          if (id.includes("/modules/decisionRules.js")) {
            return "decision-rules";
          }
          // Signed-value primitives and the per-record authority contracts are
          // shared by currentness, OTA admission, and rewards consumers. Keep
          // each layer independently visible instead of charging it to whichever
          // legacy feature chunk Rollup happens to encounter first.
          if (
            id.includes("/shared/recordAvailability.js") ||
            id.includes("/shared/rewardsRecordIdentity.js") ||
            id.includes("/shared/nativeRewardsAuthority.js")
          ) {
            return "rewards-record-contract";
          }
          if (
            id.includes("/shared/rewardsRecordCapability.js") ||
            id.includes("/modules/ota/rewardsRecordAdmission.js") ||
            id.includes("/modules/rewardsDeclaredUniverse.js")
          ) {
            return "rewards-record-runtime";
          }
          // Catalog currentness is a shared fail-closed runtime. Keep it separate
          // from static catalogs so each payload retains an honest independent cap.
          if (id.includes("/shared/recordCurrentness") || id.includes("/shared/catalogRowFreshness.js")) {
            return "record-currentness";
          }
          // Keep the bundled merchant fallback separate from the matching engine so
          // data growth cannot silently consume the engine's bundle budget.
          if (
            id.includes("/catalog/sections/merchant-identity-rules.json") ||
            id.includes("/shared/merchantIdentityRules.js")
          ) {
            return "mi-data";
          }
          // Shared merchant normalization is reused across rewards, bills, and
          // transaction views; keep it independent of any one feature catalog.
          if (id.includes("/shared/merchantIdentity.js")) {
            return "merchant-identity";
          }
          // Receipt validation and high-risk annual-fee eligibility are isolated
          // but remain included in the aggregate rewards budget below.
          if (id.includes("/modules/rewardsEvidenceRuntime.js") || id.includes("/modules/dailyRewardRowEvidence.js")) {
            return "rewards-evidence-runtime";
          }
          // Evidence receipts are immutable data. Keep them separately cached and
          // budgeted so receipt growth cannot consume the rewards engine budget.
          if (id.includes("/modules/rewardsEvidenceReceipt.js")) {
            return "rewards-evidence-receipt";
          }
          // Rewards catalog — large static data, cold until card wizard
          if (id.includes("/modules/rewardsCatalog.js")) {
            return "rewards-catalog";
          }
          // Reward offer and public catalog matching stay in one cold shared chunk.
          if (
            id.includes("/modules/rewardOffers.") ||
            id.includes("/modules/publicCatalogCardMatcher.js")
          ) {
            return "reward-offers";
          }
          // Merchant database — large static data
          if (id.includes("/modules/merchantDatabase.js")) {
            return "merchant-database";
          }
          // Ticker catalog — only needed in portfolio view
          if (id.includes("/modules/tickerCatalog.js")) {
            return "ticker-catalog";
          }
          // FIRE calculator — niche feature
          if (id.includes("/modules/fire.js")) {
            return "fire-calc";
          }
          // Bank catalog — static data, cold until settings
          if (id.includes("/modules/bankCatalog.js")) {
            return "bank-catalog";
          }
        },
      },
    },
  },
  server: {
    // Allow LAN access for testing on iPhone over WiFi before native build
    host: true,
    port: 5173,
  },
  test: {
    include: [
      "src/**/*.{test,spec}.{js,jsx,ts,tsx}",
      "shared/**/*.{test,spec}.{js,jsx,ts,tsx}",
      "worker/src/**/*.{test,spec}.{js,jsx,ts,tsx}",
      "scripts/**/*.{test,spec}.{js,mjs,cjs,jsx,ts,tsx}",
      "tests/**/*.{test,spec}.{js,mjs,cjs,jsx,ts,tsx}",
    ],
    exclude: ["tests/e2e/**", ".claude/**", "node_modules/**", "tmp/**"],
  },
});
