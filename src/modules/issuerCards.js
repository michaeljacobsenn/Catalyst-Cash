  import { isRewardsCatalogCardDiscontinued } from "./rewardsCatalog.js";
  import { db } from "./utils.js";

const CACHE_KEY = "issuer-cards-cache";
const CACHE_TS_KEY = "issuer-cards-updated";
const THIRTY_DAYS_MS = 1000 * 60 * 60 * 24 * 30;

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

export const DEFAULT_CATALOG = {
  lastUpdated: "2026-02-22",
  issuers: {
    "American Express": {
      personal: [
        "The Platinum Card from American Express",
        "American Express Platinum Card for Schwab",
        "Morgan Stanley Platinum Card from American Express",
        "American Express Gold Credit Card",
        "American Express Green Card",
        "American Express Blue Cash Everyday Card",
        "American Express Blue Cash Preferred Card",
        "Cash Magnet Card",
        "Delta SkyMiles Reserve American Express Card",
        "Delta SkyMiles Platinum American Express Card",
        "Delta SkyMiles Gold American Express Card",
        "Delta SkyMiles Blue American Express Card",
        "Hilton Honors American Express Card",
        "Hilton Honors American Express Surpass Card",
        "Hilton Honors American Express Aspire Card",
        "Marriott Bonvoy Brilliant American Express Card",
        "Marriott Bonvoy Bevy American Express Card",
        "Marriott Bonvoy American Express Card",
      ],
      business: [
        "The Business Platinum Card from American Express",
        "American Express Business Gold Card",
        "American Express Business Green Rewards Card",
        "The Plum Card",
        "American Express Blue Business Plus Card",
        "American Express Blue Business Cash Card",
        "Amazon Business Prime Card",
        "Amazon Business Card",
        "Delta SkyMiles Reserve Business American Express Card",
        "Delta SkyMiles Platinum Business American Express Card",
        "Delta SkyMiles Gold Business American Express Card",
        "Hilton Honors American Express Business Card",
        "Marriott Bonvoy Business American Express Card",
        "Lowe's Business Rewards Card",
        "Lowe's Business Credit Card",
      ],
    },
    Chase: {
      personal: [
        "Chase Sapphire Reserve",
        "Chase Sapphire Preferred",
        "Chase Freedom Unlimited",
        "Chase Freedom Flex",
        "Chase Freedom Rise",
        "Slate",
        "Southwest Rapid Rewards Plus",
        "Southwest Rapid Rewards Priority",
        "Southwest Rapid Rewards Premier",
        "United Explorer",
        "United Quest",
        "United Gateway",
        "United Club Infinite",
        "Marriott Bonvoy Boundless",
        "Marriott Bonvoy Bountiful",
        "Marriott Bonvoy Bold",
        "The Ritz-Carlton Credit Card",
        "IHG One Rewards Premier",
        "IHG One Rewards Traveler",
        "Disney Inspire Visa",
        "Disney Premier Visa",
        "Disney Visa",
        "World of Hyatt",
        "Aeroplan",
        "British Airways Visa Signature",
        "Aer Lingus Visa Signature",
        "Iberia Visa Signature",
        "Prime Visa",
        "Amazon Visa",
        "DoorDash Rewards Mastercard",
        "Instacart Mastercard",
      ],
      business: [
        "Sapphire Reserve for Business",
        "Ink Business Unlimited",
        "Ink Business Preferred",
        "Ink Business Cash",
        "Ink Business Premier",
        "Southwest Rapid Rewards Performance Business",
        "Southwest Rapid Rewards Premier Business",
        "United Business",
        "United Club Business",
        "IHG One Rewards Premier Business",
        "World of Hyatt Business",
      ],
    },
    Discover: {
      personal: [
        "Discover it Cash Back",
        "Discover it Student Cash Back",
        "Discover it Student Chrome",
        "Discover it Secured",
        "Discover it Miles",
        "Discover it Chrome",
        "Discover NHL Credit Card",
      ],
      business: [],
    },
    "Bank of America": {
      personal: [
        "Bank of America Customized Cash Rewards credit card",
        "Bank of America Unlimited Cash Rewards credit card",
        "Bank of America Travel Rewards credit card",
        "Bank of America Premium Rewards credit card",
        "Bank of America Premium Rewards Elite credit card",
        "Alaska Airlines Visa Signature credit card",
        "Atmos Rewards Summit Visa Infinite Credit Card",
        "Air France KLM Visa Signature Credit Card",
        "Free Spirit Travel More World Elite Mastercard",
      ],
      business: [
        "Business Advantage Customized Cash Rewards Mastercard",
        "Business Advantage Unlimited Cash Rewards Mastercard",
        "Business Advantage Travel Rewards World Mastercard",
        "Alaska Airlines Visa Business card",
      ],
    },
    Barclays: {
      personal: [
        "JetBlue Plus Card",
        "JetBlue Card",
        "AAdvantage Aviator Red World Elite Mastercard",
        "AAdvantage Aviator Silver World Elite Mastercard",
        "Wyndham Rewards Earner Card",
        "Wyndham Rewards Earner Plus Card",
        "Choice Privileges Select Mastercard",
        "Choice Privileges Mastercard",
        "Hawaiian Airlines World Elite Mastercard",
        "Frontier Airlines World Mastercard",
        "Carnival World Mastercard",
        "Holland America Line Rewards Visa Card",
        "Princess Cruises Rewards Visa Card",
        "Emirates Skywards Rewards World Elite Mastercard",
        "Emirates Skywards Premium World Elite Mastercard",
      ],
      business: [
        "JetBlue Business Card",
        "AAdvantage Aviator Business Mastercard",
        "Wyndham Rewards Earner Business Card",
        "Hawaiian Airlines Business Mastercard",
      ],
    },
    "Capital One": {
      personal: [
        "Quicksilver Cash Rewards",
        "QuicksilverOne Cash Rewards",
        "SavorOne Cash Rewards",
        "Savor Cash Rewards",
        "Venture Rewards",
        "Venture X Rewards",
        "VentureOne Rewards",
        "Platinum Mastercard",
      ],
      business: [
        "Spark Cash Plus",
        "Spark Cash Select",
        "Capital One Spark Classic for Business",
        "Spark Miles for Business",
        "Spark Miles Select",
        "Venture X Business",
      ],
    },
    Citi: {
      personal: [
        "Citi Custom Cash Card",
        "Citi / AAdvantage Platinum Select World Elite Mastercard",
        "American Airlines AAdvantage MileUp Card",
        "Citi / AAdvantage Executive World Elite Mastercard",
        "Citi / AAdvantage Globe Mastercard",
        "Citi Diamond Preferred Card",
        "Citi Double Cash Credit Card",
        "Costco Anywhere Visa Card by Citi",
        "Citi Simplicity Card",
        "Citi Strata Card",
        "Citi Strata Premier Card",
        "Citi Strata Elite Card",
        "Citi Secured Mastercard",
        "AT&T Points Plus Card From Citi",
        "Bloomingdale's Credit Cards",
        "Exxon Mobil Smart Card+ Credit Card",
        "L.L.Bean Mastercard",
        "My Best Buy Credit Cards",
        "Macy's Credit Cards",
        "Pro Xtra Credit Card",
        "The Home Depot Consumer Credit Card",
        "TSC Store Card",
        "TSC Visa Card",
        "Wayfair's Credit Cards",
      ],
      business: ["Citi / AAdvantage Business World Elite Mastercard", "Costco Anywhere Visa Business Card by Citi"],
    },
    FNBO: {
      personal: ["FNBO Evergreen Rewards Visa Card", "FNBO Getaway Rewards Visa Card"],
      business: ["Evergreen by FNBO Business Credit Card"],
    },
    "Goldman Sachs": {
      personal: ["Apple Card", "My GM Rewards Card"],
      business: [],
    },
    HSBC: {
      personal: ["HSBC Elite Credit Card", "HSBC Premier Credit Card"],
      business: [],
    },
    "Navy Federal": {
      personal: [
        "cashRewards Credit Card",
        "Platinum Credit Card",
        "GO REWARDS Credit Card",
        "More Rewards American Express Card",
        "Visa Signature Flagship Rewards Credit Card",
        "nRewards Secured Credit Card",
      ],
      business: [],
    },
    OnePay: {
      personal: ["OnePay CashRewards World Mastercard"],
      business: [],
    },
    PenFed: {
      personal: [
        "PenFed Power Cash Rewards Visa Signature",
        "PenFed Platinum Rewards Visa Signature",
        "PenFed Gold Visa Card",
      ],
      business: [],
    },
    Synchrony: {
      personal: [
        "Verizon Visa Card",
        "Sam's Club Mastercard",
        "PayPal Cashback Mastercard",
        "Venmo Credit Card",
        "Walgreens Mastercard",
        "Rakuten Cash Back Visa",
        "Amazon Store Card",
        "Lowe's Advantage Card",
      ],
      business: ["Sam's Club Business Mastercard"],
    },
    "TD Bank": {
      personal: [
        "TD Double Up Credit Card",
        "TD Clear Credit Card",
        "TD Cash Credit Card",
        "Target Circle Credit Card",
      ],
      business: ["TD Business Solutions Credit Card"],
    },
    "US Bank": {
      personal: [
        "U.S. Bank Smartly Visa Signature Card",
        "U.S. Bank Altitude Reserve Visa Infinite Card",
        "U.S. Bank Altitude Go Visa Signature Card",
        "U.S. Bank Altitude Go Secured Card",
        "U.S. Bank Altitude Connect Visa Signature Card",
        "U.S. Bank Cash+ Visa Signature Card",
        "U.S. Bank Shopper Cash Rewards Visa Signature Card",
        "U.S. Bank Cash Rewards Visa Signature Card",
        "U.S. Bank Shield Visa Card",
        "U.S. Bank Secured Visa Card",
        "Kroger Rewards World Elite Mastercard",
        "Ralphs Rewards World Elite Mastercard",
      ],
      business: [
        "U.S. Bank Business Altitude Power World Elite Mastercard",
        "U.S. Bank Business Altitude Connect World Elite Mastercard",
        "U.S. Bank Business Leverage Visa Signature Card",
        "U.S. Bank Triple Cash Rewards Visa Business Card",
      ],
    },
    USAA: {
      personal: [
        "USAA Cashback Rewards Plus American Express",
        "USAA Rate Advantage Visa Platinum",
        "USAA Rewards Visa Signature",
      ],
      business: [],
    },
    "Wells Fargo": {
      personal: [
        "Wells Fargo Active Cash Card",
        "Wells Fargo Autograph Card",
        "Wells Fargo Autograph Journey Card",
        "Wells Fargo Attune Card",
        "Wells Fargo Reflect Card",
        "Bilt World Elite Mastercard",
        "One Key Card",
        "One Key+ Card",
        "Choice Privileges Mastercard",
        "Choice Privileges Select Mastercard",
      ],
      business: ["Signify Business Cash Card by Wells Fargo"],
    },
    "Bread Financial": {
      personal: [
        "Bread Cashback American Express Credit Card",
        "Bread Rewards American Express Credit Card",
        "AAA Daily Advantage Visa Signature Credit Card",
        "AAA Travel Advantage Visa Signature Credit Card",
      ],
      business: [],
    },
    "Citizens Bank": {
      personal: [
        "Citizens Cash Back Plus World Mastercard",
        "Citizens Clear Value Mastercard",
        "Citizens Bank Platinum Card",
      ],
      business: ["Citizens Everyday Business Credit Card"],
    },
    "Elan Financial": {
      personal: ["Max Cash Preferred Card", "Everyday Rewards+ Card", "Platinum Card", "Travel Rewards+ Card"],
      business: ["Max Cash Preferred Business Card"],
    },
    "Fifth Third Bank": {
      personal: ["1.67% Cash/Back Visa", "Truly Simple Visa", "Stand By Me Visa", "Secured Card"],
      business: ["Business Rewards Visa"],
    },
    "PNC Bank": {
      personal: ["PNC Cash Rewards Visa", "PNC Core Visa", "PNC points Visa"],
      business: ["PNC Cash Rewards Visa Signature Business", "PNC points Visa Business"],
    },
    Truist: {
      personal: ["Truist Enjoy Cash", "Truist Enjoy Travel", "Truist Enjoy Beyond", "Truist Future"],
      business: ["Truist Business Cash Rewards"],
    },
    "Alliant Credit Union": {
      personal: [
        "Alliant Cashback Visa Signature Credit Card",
        "Alliant Visa Platinum Rewards Credit Card",
        "Alliant Visa Platinum Credit Card",
      ],
      business: [],
    },
    BECU: {
      personal: ["BECU Cash Back Credit Card", "BECU Low Rate Credit Card", "BECU Secured Credit Card"],
      business: [],
    },
    "First Tech FCU": {
      personal: [
        "Odyssey Rewards World Elite Mastercard",
        "Choice Rewards World Mastercard",
        "Platinum Rewards Mastercard",
        "Platinum Mastercard",
        "Platinum Secured Mastercard",
      ],
      business: [],
    },
    "SchoolsFirst FCU": {
      personal: [
        "SchoolsFirst FCU Inspire Mastercard",
        "SchoolsFirst FCU Rewards Mastercard",
        "School Employee Mastercard",
        "SchoolsFirst FCU Share-Secured Mastercard",
      ],
      business: [],
    },
    "State Employees' CU": {
      personal: ["SECU Cash Rewards Visa", "SECU Points Rewards Visa", "SECU Classic Visa"],
      business: [],
    },
    Other: {
      personal: [
        "Fidelity Rewards Visa Signature Card",
        "Robinhood Gold Card",
        "Sofi Credit Card",
        "Gemini Credit Card",
        "Nexo Card",
        "Petal 1 Visa Credit Card",
        "Petal 2 Visa Credit Card",
        "Tomo Credit Card",
        "Deserve EDU Mastercard",
        "Chime Credit Builder Visa Secured Credit Card",
        "Varo Believe Secured Credit Card",
        "Cred.ai Guaranty Card",
      ],
      business: ["Brex Card", "Ramp Card", "Divvy Corporate Card"],
      discontinued: ["X1 Card", "BlockFi Rewards Visa Signature Card"],
    },
  },
};

const defaultPopular = {
  "American Express": [
    "American Express Gold Credit Card",
    "The Platinum Card from American Express",
    "American Express Blue Cash Preferred Card",
  ],
  Chase: ["Chase Sapphire Preferred", "Chase Freedom Unlimited", "Chase Freedom Flex"],
  "Capital One": ["Venture Rewards", "SavorOne Cash Rewards", "Quicksilver Cash Rewards"],
  Citi: ["Citi Custom Cash Card", "Citi Strata Premier Card", "Citi Double Cash Credit Card"],
  Discover: ["Discover it Cash Back", "Discover it Miles", "Discover it Chrome"],
};

const remoteUrl = () => {
  const v = import.meta?.env?.VITE_CARDS_URL;
  if (v) return v;
  const proxy = import.meta?.env?.VITE_PROXY_URL;
  return proxy ? `${proxy.replace(/\/$/, "")}/cards` : "";
};

function mergeCatalog(localCatalog, remoteCatalog) {
  if (!remoteCatalog?.issuers) return localCatalog;
  const merged = { ...remoteCatalog, issuers: { ...remoteCatalog.issuers } };
  const localIssuers = localCatalog?.issuers || {};
  Object.keys(localIssuers).forEach(issuer => {
    const local = localIssuers[issuer] || { personal: [], business: [], discontinued: [] };
    const remote = merged.issuers[issuer] || { personal: [], business: [], discontinued: [] };
    const key = (t, name) => `${t}:${name}`.toLowerCase();
    const remoteSet = new Set([
      ...(remote.personal || []).map(n => key("personal", n)),
      ...(remote.business || []).map(n => key("business", n)),
    ]);
    const keepPersonal = (local.personal || []).filter(n => !remoteSet.has(key("personal", n)));
    const keepBusiness = (local.business || []).filter(n => !remoteSet.has(key("business", n)));
    merged.issuers[issuer] = {
      personal: [...(remote.personal || []), ...keepPersonal],
      business: [...(remote.business || []), ...keepBusiness],
      discontinued: Array.from(new Set([...(remote.discontinued || []), ...(local.discontinued || [])])),
    };
  });
  return merged;
}

export async function loadCardCatalog() {
  const cached = await db.get(CACHE_KEY);
  const cachedAt = await db.get(CACHE_TS_KEY);
  let catalog = cached || DEFAULT_CATALOG;
  let updatedAt = cachedAt || null;

  const shouldRefresh = !cachedAt || Date.now() - cachedAt > THIRTY_DAYS_MS;
  const url = remoteUrl();
  if (url && shouldRefresh) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        const remote = await res.json();
        catalog = mergeCatalog(catalog, remote);
        updatedAt = Date.now();
        await db.set(CACHE_KEY, catalog);
        await db.set(CACHE_TS_KEY, updatedAt);
      }
    } catch {
      // Silent fail, use cache
    }
  }
  return { catalog, updatedAt };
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
  const pinned = (catalog?.popular && catalog.popular[issuer]) || defaultPopular[issuer] || [];
  return pinned;
}
