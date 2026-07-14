import { isRewardsCatalogCardDiscontinued } from "./rewardsCatalog.js";
import { DEFAULT_CATALOG, DEFAULT_POPULAR } from "./issuerCardPickerCatalog.js";

export { DEFAULT_CATALOG, DEFAULT_POPULAR } from "./issuerCardPickerCatalog.js";

function createCoBrandCardTheme(base, mid, accent, text = "#F8FBFF") {
  return {
    gradient: `linear-gradient(135deg, ${base} 0%, ${mid} 54%, ${accent} 100%)`,
    border: `${accent}70`,
    text,
    secondaryText: `${text}C2`,
    badgeBg: `${text}1F`,
    badgeText: text,
    accent,
    shadow: `0 18px 38px ${base}52`,
  };
}

export const CARD_PRODUCT_VISUAL_THEMES = [
  {
    key: "cobrand-american-airlines",
    issuer: /.*/,
    product: /\b(aadvantage|aviator)\b/i,
    theme: createCoBrandCardTheme("#071B33", "#164A76", "#D71920"),
  },
  {
    key: "cobrand-costco",
    issuer: /.*/,
    product: /\bcostco\b/i,
    theme: createCoBrandCardTheme("#052B53", "#005DAA", "#E31837"),
  },
  {
    key: "cobrand-target",
    issuer: /.*/,
    product: /\btarget(?: circle)?\b/i,
    theme: createCoBrandCardTheme("#7A0614", "#CC001F", "#FF5368"),
  },
  {
    key: "retail-lowes",
    issuer: /.*/,
    product: /\blowe'?s\b/i,
    theme: createCoBrandCardTheme("#071F3F", "#004990", "#4E91CF"),
  },
  {
    key: "cobrand-home-depot",
    issuer: /.*/,
    product: /\b(home depot|pro xtra)\b/i,
    theme: createCoBrandCardTheme("#6B2300", "#F05A23", "#FF9A52"),
  },
  {
    key: "cobrand-macys-bloomingdales",
    issuer: /.*/,
    product: /\b(macy'?s|bloomingdale'?s)\b/i,
    theme: createCoBrandCardTheme("#17171B", "#3A343A", "#D71920"),
  },
  {
    key: "cobrand-wayfair",
    issuer: /.*/,
    product: /\bwayfair\b/i,
    theme: createCoBrandCardTheme("#35105F", "#7B2CBF", "#B96EFF"),
  },
  {
    key: "cobrand-kroger",
    issuer: /.*/,
    product: /\b(kroger|ralphs|fred meyer|fry'?s|harris teeter|king soopers|mariano'?s|smith'?s|pick '?n save)\b/i,
    theme: createCoBrandCardTheme("#052D60", "#0A5DAA", "#5AB7E8"),
  },
  {
    key: "cobrand-paypal",
    issuer: /.*/,
    product: /\bpaypal\b/i,
    theme: createCoBrandCardTheme("#041E42", "#003087", "#009CDE"),
  },
  {
    key: "cobrand-verizon",
    issuer: /.*/,
    product: /\bverizon\b/i,
    theme: createCoBrandCardTheme("#08090A", "#202327", "#EE0000"),
  },
  {
    key: "cobrand-fintech-green",
    issuer: /.*/,
    product: /\b(chime|robinhood)\b/i,
    theme: createCoBrandCardTheme("#052E27", "#087A60", "#69F0AE"),
  },
  {
    key: "cobrand-crypto",
    issuer: /.*/,
    product: /\b(blockfi|coinbase|crypto\.com|nexo|gemini)\b/i,
    theme: createCoBrandCardTheme("#071429", "#123B68", "#35C5D9"),
  },
  {
    key: "chase-sapphire",
    issuer: /\bchase\b/i,
    product: /\b(sapphire|reserve|preferred)\b/i,
    theme: {
      gradient: "linear-gradient(135deg, #07111F 0%, #102B4F 52%, #294F8E 100%)",
      border: "rgba(120, 159, 229, 0.46)",
      text: "#F6FAFF",
      secondaryText: "rgba(234, 242, 255, 0.76)",
      badgeBg: "rgba(255,255,255,0.12)",
      badgeText: "#E4EEFF",
      accent: "#5E8EE6",
      shadow: "0 18px 38px rgba(14, 43, 88, 0.34)",
    },
  },
  {
    key: "chase-freedom",
    issuer: /\bchase\b/i,
    product: /\bfreedom\b/i,
    theme: {
      gradient: "linear-gradient(135deg, #113B77 0%, #1F6FCA 54%, #6EA8FF 100%)",
      border: "rgba(117, 171, 255, 0.44)",
      text: "#F6FBFF",
      secondaryText: "rgba(238, 246, 255, 0.76)",
      badgeBg: "rgba(255,255,255,0.13)",
      badgeText: "#E8F3FF",
      accent: "#6EA8FF",
      shadow: "0 18px 38px rgba(31, 111, 202, 0.28)",
    },
  },
  {
    key: "chase-amazon",
    issuer: /.*/,
    product: /\b(amazon|prime)\b/i,
    theme: {
      gradient: "linear-gradient(135deg, #EEF7FF 0%, #9FD3FF 56%, #2C75B8 100%)",
      border: "rgba(44, 117, 184, 0.36)",
      text: "#10243A",
      secondaryText: "rgba(16, 36, 58, 0.72)",
      badgeBg: "rgba(255,255,255,0.48)",
      badgeText: "#17365B",
      accent: "#2C75B8",
      shadow: "0 18px 38px rgba(44, 117, 184, 0.22)",
    },
  },
  {
    key: "custom-cash",
    issuer: /\b(chase|citi)\b/i,
    product: /\bcustom cash\b/i,
    theme: {
      gradient: "linear-gradient(135deg, #083A40 0%, #0E8A94 52%, #5EEAD4 100%)",
      border: "rgba(94, 234, 212, 0.42)",
      text: "#F0FFFC",
      secondaryText: "rgba(224, 255, 250, 0.74)",
      badgeBg: "rgba(255,255,255,0.13)",
      badgeText: "#D8FFF8",
      accent: "#5EEAD4",
      shadow: "0 18px 38px rgba(14, 138, 148, 0.28)",
    },
  },
  {
    key: "amex-gold",
    issuer: /\b(american express|amex)\b/i,
    product: /\bgold\b/i,
    theme: {
      gradient: "linear-gradient(135deg, #5B3C10 0%, #B17A22 46%, #F2D071 100%)",
      border: "rgba(255, 223, 143, 0.5)",
      text: "#FFF7DE",
      secondaryText: "rgba(255, 247, 222, 0.76)",
      badgeBg: "rgba(255,255,255,0.14)",
      badgeText: "#FFF1C4",
      accent: "#F2D071",
      shadow: "0 18px 38px rgba(145, 103, 24, 0.28)",
    },
  },
  {
    key: "amex-platinum",
    issuer: /\b(american express|amex)\b/i,
    product: /\bplatinum\b/i,
    theme: {
      gradient: "linear-gradient(135deg, #50606D 0%, #8B9BAA 54%, #D8E3EC 100%)",
      border: "rgba(224, 233, 241, 0.48)",
      text: "#F6FBFF",
      secondaryText: "rgba(246, 251, 255, 0.76)",
      badgeBg: "rgba(255,255,255,0.14)",
      badgeText: "#F4FAFF",
      accent: "#D8E3EC",
      shadow: "0 18px 38px rgba(93, 112, 129, 0.28)",
    },
  },
  {
    key: "amex-blue-cash",
    issuer: /\b(american express|amex)\b/i,
    product: /\b(blue cash|blue business)\b/i,
    theme: {
      gradient: "linear-gradient(135deg, #DFF4FF 0%, #7EC7F3 50%, #1B6FB7 100%)",
      border: "rgba(27, 111, 183, 0.35)",
      text: "#10243A",
      secondaryText: "rgba(16, 36, 58, 0.72)",
      badgeBg: "rgba(255,255,255,0.48)",
      badgeText: "#15395F",
      accent: "#1B6FB7",
      shadow: "0 18px 38px rgba(27, 111, 183, 0.22)",
    },
  },
  {
    key: "amex-bonvoy",
    issuer: /\b(american express|amex)\b/i,
    product: /\b(bonvoy|marriott)\b/i,
    theme: {
      gradient: "linear-gradient(135deg, #2F1F18 0%, #75513D 54%, #C8A07A 100%)",
      border: "rgba(200, 160, 122, 0.38)",
      text: "#FFF8F1",
      secondaryText: "rgba(255, 248, 241, 0.74)",
      badgeBg: "rgba(255,255,255,0.13)",
      badgeText: "#FFEBD8",
      accent: "#C8A07A",
      shadow: "0 18px 38px rgba(117, 81, 61, 0.28)",
    },
  },
  {
    key: "amex-delta",
    issuer: /\b(american express|amex)\b/i,
    product: /\bdelta|skymiles\b/i,
    theme: {
      gradient: "linear-gradient(135deg, #071B3A 0%, #123E7A 50%, #B31B34 100%)",
      border: "rgba(179, 27, 52, 0.38)",
      text: "#F8FBFF",
      secondaryText: "rgba(238, 246, 255, 0.74)",
      badgeBg: "rgba(255,255,255,0.12)",
      badgeText: "#FDE7EC",
      accent: "#D22F49",
      shadow: "0 18px 38px rgba(18, 62, 122, 0.28)",
    },
  },
  {
    key: "jetblue",
    issuer: /\b(barclays|jetblue)\b/i,
    product: /\bjetblue\b/i,
    theme: {
      gradient: "linear-gradient(135deg, #FFFFFF 0%, #D8F1FF 50%, #55A5D8 100%)",
      border: "rgba(85, 165, 216, 0.36)",
      text: "#0E2C45",
      secondaryText: "rgba(14, 44, 69, 0.72)",
      badgeBg: "rgba(255,255,255,0.5)",
      badgeText: "#103B60",
      accent: "#55A5D8",
      shadow: "0 18px 38px rgba(85, 165, 216, 0.2)",
    },
  },
  {
    key: "capital-one-quicksilver",
    issuer: /\bcapital one\b/i,
    product: /\bquicksilver\b/i,
    theme: {
      gradient: "linear-gradient(135deg, #EEF3F8 0%, #C8D2DD 52%, #7D8EA2 100%)",
      border: "rgba(125, 142, 162, 0.34)",
      text: "#162235",
      secondaryText: "rgba(22, 34, 53, 0.72)",
      badgeBg: "rgba(255,255,255,0.48)",
      badgeText: "#233247",
      accent: "#7D8EA2",
      shadow: "0 18px 38px rgba(125, 142, 162, 0.2)",
    },
  },
  {
    key: "capital-one-venture-savor",
    issuer: /\bcapital one\b/i,
    product: /\b(venture|savor)\b/i,
    theme: {
      gradient: "linear-gradient(135deg, #111827 0%, #23344C 52%, #8C2334 100%)",
      border: "rgba(232, 114, 132, 0.3)",
      text: "#F7F9FD",
      secondaryText: "rgba(227, 234, 244, 0.72)",
      badgeBg: "rgba(255,255,255,0.11)",
      badgeText: "#E7EDF7",
      accent: "#E87284",
      shadow: "0 18px 38px rgba(86, 26, 39, 0.28)",
    },
  },
];

export function getIssuerCardProductTheme(institution = "", name = "") {
  const issuerText = String(institution || "").trim();
  const productText = String(name || "").trim();
  const productPriority = {
    "cobrand-american-airlines": 30,
    "cobrand-costco": 30,
    "cobrand-target": 30,
    "retail-lowes": 30,
    "cobrand-home-depot": 30,
    "cobrand-macys-bloomingdales": 30,
    "cobrand-wayfair": 30,
    "cobrand-kroger": 30,
    "cobrand-paypal": 30,
    "cobrand-verizon": 30,
    "cobrand-fintech-green": 30,
    "cobrand-crypto": 30,
    "chase-amazon": 30,
    "amex-delta": 20,
    "amex-bonvoy": 20,
    "amex-blue-cash": 18,
    "amex-platinum": 16,
    "amex-gold": 14,
  };
  const matches = CARD_PRODUCT_VISUAL_THEMES.filter((entry) => entry.issuer.test(issuerText) && entry.product.test(productText));
  return matches.sort((left, right) => (productPriority[right.key] || 0) - (productPriority[left.key] || 0))[0]?.theme || null;
}

export async function loadCardCatalog() {
  return { catalog: DEFAULT_CATALOG, updatedAt: null };
}

export function getIssuerCards(issuer, catalog) {
  const source = catalog?.issuers || DEFAULT_CATALOG.issuers;
  const entry = source[issuer];
  if (!entry) return [];
  const disc = new Set((entry.discontinued || []).map(n => n.toLowerCase()));

  const rawCards = [
    ...(entry.personal || []).map(n => ({
      name: n,
      type: "personal",
      status: disc.has(n.toLowerCase()) || isRewardsCatalogCardDiscontinued(n) ? "discontinued" : "active",
    })),
    ...(entry.business || []).map(n => ({
      name: n,
      type: "business",
      status: disc.has(n.toLowerCase()) || isRewardsCatalogCardDiscontinued(n) ? "discontinued" : "active",
    })),
  ];

  // Guarantee absolute deduplication (case-insensitive)
  const uniqueCards = [];
  const seen = new Set();
  for (const c of rawCards) {
    const key = c.name.toLowerCase().trim();
    if (!seen.has(key)) {
      seen.add(key);
      uniqueCards.push(c);
    }
  }
  return uniqueCards;
}

export function getPinnedForIssuer(issuer, catalog) {
  const pinned = (catalog?.popular && catalog.popular[issuer]) || DEFAULT_POPULAR[issuer] || [];
  return pinned;
}
