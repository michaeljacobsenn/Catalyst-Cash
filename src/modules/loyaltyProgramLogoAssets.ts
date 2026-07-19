type BundledLoyaltyProgramLogo = {
  catalogId: string;
  names: readonly string[];
  src: string;
};

const BUNDLED_LOYALTY_PROGRAM_LOGOS: readonly BundledLoyaltyProgramLogo[] = [
  { catalogId: "marriott-bonvoy", names: ["Marriott Bonvoy"], src: new URL("../../site/img/loyalty-logos/marriott-bonvoy.b59f9823172c.webp?no-inline", import.meta.url).href },
  { catalogId: "hilton-honors", names: ["Hilton Honors"], src: new URL("../../site/img/loyalty-logos/hilton-honors.f1ee82dac2a3.webp?no-inline", import.meta.url).href },
  { catalogId: "world-of-hyatt", names: ["World of Hyatt"], src: new URL("../../site/img/loyalty-logos/world-of-hyatt.811ee4a87874.webp?no-inline", import.meta.url).href },
  { catalogId: "ihg-one-rewards", names: ["IHG One Rewards"], src: new URL("../../site/img/loyalty-logos/ihg-one-rewards.9ef395324580.webp?no-inline", import.meta.url).href },
  { catalogId: "american-aadvantage", names: ["American Airlines AAdvantage", "American AAdvantage"], src: new URL("../../site/img/loyalty-logos/american-aadvantage.535805b44992.webp?no-inline", import.meta.url).href },
  { catalogId: "delta-skymiles", names: ["Delta SkyMiles"], src: new URL("../../site/img/loyalty-logos/delta-skymiles.5052156a92fb.webp?no-inline", import.meta.url).href },
  { catalogId: "united-mileageplus", names: ["United MileagePlus"], src: new URL("../../site/img/loyalty-logos/united-mileageplus.616d57ada5d8.webp?no-inline", import.meta.url).href },
  { catalogId: "southwest-rapid-rewards", names: ["Southwest Rapid Rewards"], src: new URL("../../site/img/loyalty-logos/southwest-rapid-rewards.b3f0e332b224.webp?no-inline", import.meta.url).href },
  { catalogId: "jetblue-trueblue", names: ["JetBlue TrueBlue"], src: new URL("../../site/img/loyalty-logos/jetblue-trueblue.50d3a2a4087e.webp?no-inline", import.meta.url).href },
  { catalogId: "atmos-rewards", names: ["Atmos Rewards", "Alaska Mileage Plan", "Alaska Airlines Mileage Plan"], src: new URL("../../site/img/loyalty-logos/atmos-rewards.317835c46e82.webp?no-inline", import.meta.url).href },
  { catalogId: "aeroplan", names: ["Aeroplan", "Air Canada Aeroplan"], src: new URL("../../site/img/loyalty-logos/aeroplan.de2c2ba06d09.webp?no-inline", import.meta.url).href },
  { catalogId: "british-airways-club-avios", names: ["British Airways Club (Avios)", "British Airways Executive Club", "Avios"], src: new URL("../../site/img/loyalty-logos/british-airways-club-avios.7de3a26cfd88.webp?no-inline", import.meta.url).href },
  { catalogId: "amtrak-guest-rewards", names: ["Amtrak Guest Rewards"], src: new URL("../../site/img/loyalty-logos/amtrak-guest-rewards.56ee939b5d55.webp?no-inline", import.meta.url).href },
  { catalogId: "national-emerald-club", names: ["National Emerald Club"], src: new URL("../../site/img/loyalty-logos/national-emerald-club.7f56b9998c85.webp?no-inline", import.meta.url).href },
  { catalogId: "hertz-gold-plus-rewards", names: ["Hertz Gold Plus Rewards"], src: new URL("../../site/img/loyalty-logos/hertz-gold-plus-rewards.f4f5227bb479.webp?no-inline", import.meta.url).href },
  { catalogId: "enterprise-plus", names: ["Enterprise Plus"], src: new URL("../../site/img/loyalty-logos/enterprise-plus.e6166f859830.webp?no-inline", import.meta.url).href },
  { catalogId: "avis-preferred", names: ["Avis Preferred"], src: new URL("../../site/img/loyalty-logos/avis-preferred.dbcd66c44c04.webp?no-inline", import.meta.url).href },
  { catalogId: "wyndham-rewards", names: ["Wyndham Rewards"], src: new URL("../../site/img/loyalty-logos/wyndham-rewards.ea601acee2a6.webp?no-inline", import.meta.url).href },
  { catalogId: "choice-privileges", names: ["Choice Privileges"], src: new URL("../../site/img/loyalty-logos/choice-privileges.c2089e4eb681.webp?no-inline", import.meta.url).href },
];

const normalizeLookupKey = (value: string | null | undefined) => String(value || "").replace(/[^a-z0-9]+/gi, "").toLowerCase();

const LOGO_BY_CATALOG_ID = new Map(BUNDLED_LOYALTY_PROGRAM_LOGOS.map((logo) => [normalizeLookupKey(logo.catalogId), logo.src]));
const LOGO_BY_PROGRAM_NAME = new Map(BUNDLED_LOYALTY_PROGRAM_LOGOS.flatMap((logo) => (
  logo.names.map((name) => [normalizeLookupKey(name), logo.src] as const)
)));

export function getBundledLoyaltyProgramLogo(catalogId: string | null | undefined, name: string | null | undefined) {
  return LOGO_BY_CATALOG_ID.get(normalizeLookupKey(catalogId))
    || LOGO_BY_PROGRAM_NAME.get(normalizeLookupKey(name))
    || null;
}
