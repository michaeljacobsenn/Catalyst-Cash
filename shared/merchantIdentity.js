export const BRAND_ALIASES = {
  doordash: ["doordash", "dashpass", "caviar"],
  instacart: ["instacart"],
  jetblue: ["jetblue", "jet blue"],
  united: ["united", "united airlines"],
  delta: ["delta", "delta air lines", "delta airlines"],
  southwest: ["southwest", "southwest airlines"],
  american_airlines: ["american airlines", "aa.com"],
  alaska_airlines: ["alaska airlines", "alaska air"],
  hawaiian_airlines: ["hawaiian airlines", "hawaiian air"],
  spirit: ["spirit airlines", "spirit air", "flyspirit"],
  air_canada: ["air canada"],
  british_airways: ["british airways", "ba.com"],
  aer_lingus: ["aer lingus", "aerlingus"],
  iberia: ["iberia", "iberia airlines"],
  level: ["level airlines", "flylevel"],
  frontier_airlines: ["frontier airlines", "flyfrontier"],
  marriott: [
    "marriott",
    "jw marriott",
    "courtyard",
    "residence inn",
    "fairfield inn",
    "springhill suites",
    "towneplace suites",
    "ritz carlton",
    "ritz-carlton",
    "sheraton",
    "westin",
    "st regis",
    "st. regis",
    "aloft",
    "le meridien",
    "autograph collection",
    "moxy",
    "w hotels",
  ],
  hilton: [
    "hilton",
    "hampton",
    "doubletree",
    "embassy suites",
    "homewood suites",
    "home2 suites",
    "tru by hilton",
    "curio",
    "conrad",
    "waldorf",
    "canopy",
  ],
  hyatt: [
    "hyatt",
    "grand hyatt",
    "park hyatt",
    "hyatt place",
    "hyatt house",
    "andaz",
  ],
  ihg: [
    "ihg",
    "intercontinental",
    "holiday inn",
    "crowne plaza",
    "kimpton",
    "hotel indigo",
    "staybridge suites",
    "candlewood suites",
    "even hotels",
  ],
  wyndham: [
    "wyndham",
    "la quinta",
    "days inn",
    "super 8",
    "ramada",
  ],
  choice_hotels: [
    "choice hotels",
    "comfort inn",
    "comfort suites",
    "quality inn",
    "sleep inn",
    "clarion",
    "radisson",
  ],
  // Amazon Prime ecosystem aliases. These bills/charges don't say "Amazon"
  // in the merchant string, but they bill against the Amazon brand so cards
  // with Amazon merchant bonuses (Prime Visa 5x, Amazon Visa 3x) should win.
  amazon: [
    "amazon",
    "amazon.com",
    "amazon marketplace",
    "amazon fresh",
    "amazon business",
    "amzn",
    "amazon prime",
    "prime video",
    "prime student",
    "prime music",
    "amazon music",
    "audible",
    "kindle",
    "kindle unlimited",
    "amazon photos",
    "amazon kids",
  ],
  aws: ["aws", "amazon web services"],
  wholefoods: ["whole foods", "whole foods market", "wholefds"],
  walmart: ["walmart", "wal-mart"],
  target: ["target"],
  traderjoes: ["trader joe's", "trader joes", "trader joe s", "traderjoes"],
  bestbuy: ["best buy", "bestbuy"],
  wayfair: ["wayfair"],
  homedepot: ["home depot", "the home depot"],
  lowes: ["lowe s", "lowes", "lowe's"],
  menards: ["menards"],
  acehardware: ["ace hardware", "ace hardware store"],
  harborfreight: ["harbor freight"],
  staples: ["staples"],
  officedepot: ["office depot", "officedepot"],
  fedex: ["fedex", "fedex office", "fedex kinkos", "fedex kinko's"],
  upsstore: ["the ups store", "ups store"],
  costco: ["costco", "costco gas"],
  samsclub: ["sam s club", "sam's club"],
  paypal: ["paypal"],
  airbnb: ["airbnb"],
  vrbo: ["vrbo"],
  chase_travel: ["chase travel", "chase travel portal"],
  capital_one_travel: ["capital one travel", "cap one travel"],
  amex_travel: ["amex travel", "american express travel"],
  citi_travel: ["citi travel"],
  aadvantage_hotels: ["aadvantage hotels", "aadvantagehotels"],
  aadvantage_cars: ["aadvantage cars", "aadvantagecars"],
  clearplus: ["clear plus"],
  globalentry: ["global entry", "nexus"],
  tsaprecheck: ["tsa precheck", "tsa pre check"],
  expedia: ["expedia"],
  booking: ["booking.com", "booking com", "booking"],
  hotelsdotcom: ["hotels.com", "hotels com"],
  travelocity: ["travelocity"],
  orbitz: ["orbitz"],
  opentable: ["opentable", "open table", "sapphire exclusive tables"],
  priceline: ["priceline"],
  kayak: ["kayak"],
  netflix: ["netflix"],
  spotify: ["spotify", "spot premium", "spot"],
  hulu: ["hulu"],
  disneyplus: ["disney plus"],
  max: ["hbo max", "max streaming"],
  paramountplus: ["paramount plus"],
  peacock: ["peacock tv", "peacock premium"],
  icloud: ["icloud", "icloud+", "apple icloud", "icloud storage"],
  appletv: ["apple tv+", "apple tv plus", "apple tv"],
  applemusic: ["apple music"],
  applecare: ["applecare", "applecare+", "applecare one", "apple care", "apple care+", "apple care one"],
  apple: ["apple.com/bill", "apple bill", "apl itunes", "itunes", "apple inc", "apple"],
  googleone: ["google one", "google storage", "google one storage"],
  googleworkspace: ["google workspace", "workspace google", "google workplace"],
  googleai: ["google ai", "google ai pro", "google one ai premium"],
  gemini: ["gemini", "gemini advanced"],
  chatgpt: ["chatgpt", "chatgpt pro", "chat gpt", "chat gpt pro"],
  openai: ["openai"],
  claude: ["claude", "claude pro", "claude max", "claude ai", "anthropic"],
  perplexity: ["perplexity", "perplexity ai", "perplexity pro"],
  microsoftcopilot: ["microsoft copilot", "copilot", "copilot pro"],
  midjourney: ["midjourney", "midjourney inc"],
  google: ["google"],
  youtube: ["googl youtube", "google youtube", "youtube"],
  youtubepremium: ["youtube premium", "youtube music"],
  youtubetv: ["youtube tv"],
  siriusxm: ["sirius xm", "siriusxm", "sirius"],
  crunchyroll: ["crunchyroll"],
  tidal: ["tidal"],
  deezer: ["deezer"],
  newyorktimes: ["the new york times", "new york times", "nytimes", "nyt"],
  wallstreetjournal: ["the wall street journal", "wall street journal", "wsj"],
  cvs: ["cvs", "cvs pharmacy"],
  walgreens: ["walgreens"],
  hims: ["hims", "hims & hers", "hims hers", "hers", "for hims", "for hers", "hims subscription", "hers subscription"],
  geico: ["geico"],
  usaa: ["usaa", "usaa insurance"],
  g2a: ["g2a", "g2a com", "g2a.com"],
  verizon: ["verizon", "verizon mobile", "verizon wireless"],
  xfinity: ["xfinity", "xfinity internet", "comcast xfinity"],
  att: ["at&t", "att", "at and t", "att wireless"],
  tmobile: ["t-mobile", "tmobile", "t mobile"],
  spectrum: ["spectrum", "spectrum internet", "charter spectrum"],
  cox: ["cox", "cox communications", "coxcomms"],
  coned: ["con edison", "coned", "con ed"],
  pseg: ["pseg"],
  dukeenergy: ["duke energy"],
  dominionenergy: ["dominion energy"],
  xcelenergy: ["xcel energy"],
  fpl: ["fpl", "florida power and light"],
  nationalgrid: ["national grid"],
  pge: ["pg&e", "pge", "pacific gas and electric"],
  sdge: ["sdg&e", "sdge", "san diego gas electric"],
  googlefiber: ["google fiber"],
  optimum: ["optimum"],
  directv: ["directv", "direct tv"],
  dish: ["dish network", "dish"],
  dentalsave: ["dentalsave", "dental save", "dentalsave plan", "dental save plan"],
  ezpass: ["ezpass", "e-zpass", "e zpass", "ez pass", "ez-pass", "e-z pass", "e z-pass", "tolls by mail"],
  ipass: ["ipass", "i-pass", "illinois tollway"],
  sunpass: ["sunpass", "sun pass"],
  fastrack: ["fastrak", "fastrack", "bay area fastrak"],
  goodtogo: ["good to go", "goodtogo"],
  eztag: ["ez tag", "eztag", "hctra"],
  peachpass: ["peach pass", "peachpass"],
  txtag: ["txtag", "tx tag"],
  parkmobile: ["parkmobile", "park mobile"],
  spothero: ["spothero", "spot hero"],
  lazparking: ["laz parking"],
  theparkingspot: ["the parking spot"],
  parkwhiz: ["parkwhiz", "park whiz"],
  paybyphone: ["paybyphone", "pay by phone"],
  passportparking: ["passport parking", "passportparking"],
  omny: ["omny"],
  ncquickpass: ["nc quick pass", "ncquickpass"],
  epass: ["e-pass", "epass"],
  statefarm: ["state farm"],
  progressive: ["progressive"],
  allstate: ["allstate"],
  libertymutual: ["liberty mutual"],
  travelers: ["travelers insurance", "travelers"],
  nationwide: ["nationwide"],
  farmers: ["farmers insurance"],
  unitedhealthcare: ["unitedhealthcare", "united healthcare", "uhc"],
  cigna: ["cigna"],
  anthem: ["anthem"],
  humana: ["humana"],
  acura: ["acura", "acura payment", "acura financial"],
  honda: ["honda", "honda financial"],
  toyota: ["toyota", "toyota financial"],
  ford: ["ford", "ford credit"],
  tesla: ["tesla"],
  activefit: ["active and fit", "active & fit", "active fit", "active n fit", "active and fit direct", "active & fit direct", "active n fit direct", "activefit", "activefit direct", "active n fit dirsan"],
  classpass: ["classpass", "class pass"],
  corepower: ["corepower", "corepower yoga"],
  purebarre: ["pure barre", "purebarre"],
  clubpilates: ["club pilates", "clubpilates"],
  yogasix: ["yogasix", "yoga six", "yoga6"],
  stretchlab: ["stretchlab", "stretch lab"],
  rumbleboxing: ["rumble boxing", "rumble"],
  cyclebar: ["cyclebar", "cycle bar"],
  hevy: ["hevy", "hevy pro", "hevy workout", "hevy subscription"],
  planetfitness: ["planet fitness"],
  lafitness: ["la fitness"],
  equinox: ["equinox"],
  orangetheory: ["orange theory", "orangetheory"],
  strava: ["strava"],
  fitbod: ["fitbod"],
  whoop: ["whoop"],
  peloton: ["peloton", "onepeloton", "peloton interactive"],
  garmin: ["garmin"],
  adobe: ["adobe"],
  blacklane: ["blacklane"],
  giftcards: ["giftcards.com", "giftcards com", "gift cards.com", "gift cards com"],
  onemedical: ["one medical", "onemedical"],
  carbonhealth: ["carbon health"],
  citymd: ["citymd", "city md"],
  zocdoc: ["zocdoc", "zoc doc"],
  labcorp: ["labcorp", "lab corp"],
  questdiagnostics: ["quest diagnostics", "quest diag"],
  minuteclinic: ["minuteclinic", "minute clinic"],
  privia: ["privia", "privia health"],
  microsoft: ["microsoft", "office 365", "microsoft 365"],
  onedrive: ["onedrive", "microsoft onedrive", "microsoft 365 onedrive"],
  canva: ["canva"],
  github: ["github"],
  notion: ["notion"],
  slack: ["slack"],
  zoom: ["zoom"],
  ziprecruiter: ["ziprecruiter", "zip recruiter"],
  linkedin: ["linkedin", "linked in"],
  figma: ["figma"],
  asana: ["asana"],
  monday: ["monday.com", "monday com"],
  squarespace: ["squarespace", "square space"],
  wix: ["wix"],
  shopify: ["shopify"],
  square: ["squareup", "square up", "square"],
  stripe: ["stripe"],
  mailchimp: ["mailchimp", "mail chimp"],
  quickbooks: ["quickbooks", "quick books"],
  turbotax: ["turbotax", "turbo tax"],
  intuit: ["intuit"],
  vercel: ["vercel"],
  cloudflare: ["cloudflare", "cloud flare"],
  cursor: ["cursor"],
  jetbrains: ["jetbrains", "jet brains"],
  dropbox: ["dropbox"],
  duolingo: ["duolingo"],
  grammarly: ["grammarly"],
  headspace: ["headspace"],
  fitbit: ["fitbit"],
  myfitnesspal: ["myfitnesspal", "my fitness pal"],
  noom: ["noom"],
  weightwatchers: ["weight watchers", "ww"],
  ouraring: ["oura ring", "oura", "ouraring"],
  futurepersonal: ["future personal training", "future training", "future fitness"],
  livenation: ["live nation", "livenation"],
  "1stdibs": ["1stdibs", "1st dibs"],
  goldbelly: ["goldbelly", "gold belly"],
  winecom: ["wine.com", "wine com"],
  wonder: ["wonder"],
  ring: ["ring"],
  nordvpn: ["nordvpn", "nord vpn"],
  expressvpn: ["expressvpn", "express vpn"],
  surfshark: ["surfshark"],
  hmart: ["h mart", "hmart"],
  ranch99: ["99 ranch", "ranch 99", "99 ranch market"],
  freshmarket: ["fresh market", "the fresh market"],
  freshdirect: ["freshdirect", "fresh direct"],
  thrivemarket: ["thrive market"],
  imperfectfoods: ["imperfect foods"],
  steam: ["steam", "steamgames"],
  playstation: ["playstation", "play station", "psn"],
  xbox: ["xbox", "xbox live", "game pass"],
  nintendo: ["nintendo", "nintendo switch online", "nintendo eshop"],
  roblox: ["roblox"],
  discord: ["discord"],
  twitch: ["twitch"],
  // Dining chains: bills/transactions for these are usually missing both
  // an MCC and any dining keyword, so they need explicit brand mapping.
  starbucks: ["starbucks"],
  dunkin: ["dunkin", "dunkin donuts"],
  shakeshack: ["shake shack", "shakeshack"],
  chipotle: ["chipotle"],
  mcdonalds: ["mcdonald s", "mcdonalds"],
  chickfila: ["chick fil a", "chick-fil-a", "chickfila"],
  dominos: ["domino s", "dominos pizza", "dominos"],
  pizzahut: ["pizza hut"],
  papajohns: ["papa john s", "papa johns"],
  subway: ["subway"],
  tacobell: ["taco bell"],
  wendys: ["wendy s", "wendys"],
  kfc: ["kfc", "kentucky fried chicken"],
  burgerking: ["burger king"],
  fiveguys: ["five guys"],
  sweetgreen: ["sweetgreen"],
  panera: ["panera", "panera bread"],
  chilis: ["chili s", "chilis grill"],
  olivegarden: ["olive garden"],
  cheesecakefactory: ["cheesecake factory"],
  applebees: ["applebee s", "applebees"],
  ihop: ["ihop"],
  dennys: ["denny s", "dennys"],
  buffalowildwings: ["buffalo wild wings", "bww"],
  redrobin: ["red robin"],
  outback: ["outback steakhouse"],
  jerseymikes: ["jersey mike s", "jersey mikes"],
  jimmyjohns: ["jimmy john s", "jimmy johns"],
  whataburger: ["whataburger"],
  inandout: ["in n out", "in-n-out", "in and out burger"],
  popeyes: ["popeyes"],
  arbys: ["arby s", "arbys"],
  panda: ["panda express"],
  qdoba: ["qdoba"],
  // Gas stations (commonly missing MCC in Plaid sandbox/manual entry)
  shell: ["shell", "shell oil", "shell gas"],
  chevron: ["chevron"],
  exxon: ["exxon", "exxonmobil"],
  mobil: ["mobil gas"],
  bp_gas: ["bp gas", "bp fuel"],
  speedway: ["speedway gas"],
  sunoco: ["sunoco"],
  arco: ["arco gas"],
  // Ride/transit brands not currently captured (uber/lyft already match the
  // transit keyword list, but Uber Eats should resolve to dining).
  ubereats: ["uber eats", "ubereats"],
  grubhub: ["grubhub"],
  postmates: ["postmates"],
  stubhub: ["stubhub"],
  turo: ["turo"],
  viagogo: ["viagogo"],
  royal_caribbean: ["royal caribbean", "royalcaribbean"],
  celebrity_cruises: ["celebrity cruises", "celebritycruises"],
  silversea: ["silversea", "silversea cruises"],
  carnival: ["carnival cruise"],
  holland_america: ["holland america"],
  princess_cruises: ["princess cruises"],
};

// Brand → reward category mapping. Centralizes what used to be a chain of
// inline `if (brand === "x") rewardCategory = "y"` checks so adding new
// brands stays a single-line change.
export const BRAND_REWARD_CATEGORY = {
  amazon: "online_shopping",
  aws: "online_shopping",
  doordash: "dining",
  ubereats: "dining",
  grubhub: "dining",
  postmates: "dining",
  aadvantage_hotels: "travel",
  aadvantage_cars: "travel",
  jetblue: "travel",
  united: "travel",
  delta: "travel",
  southwest: "travel",
  american_airlines: "travel",
  alaska_airlines: "travel",
  hawaiian_airlines: "travel",
  spirit: "travel",
  air_canada: "travel",
  british_airways: "travel",
  aer_lingus: "travel",
  iberia: "travel",
  level: "travel",
  frontier_airlines: "travel",
  marriott: "travel",
  hilton: "travel",
  hyatt: "travel",
  ihg: "travel",
  wyndham: "travel",
  choice_hotels: "travel",
  carnival: "travel",
  holland_america: "travel",
  princess_cruises: "travel",
  clearplus: "travel",
  globalentry: "travel",
  tsaprecheck: "travel",
  opentable: "dining",
  ouraring: "catch-all",
  blacklane: "travel",
  giftcards: "catch-all",
  ziprecruiter: "catch-all",
  futurepersonal: "catch-all",
  livenation: "entertainment",
  "1stdibs": "catch-all",
  goldbelly: "dining",
  winecom: "dining",
  wonder: "dining",
  stubhub: "entertainment",
  turo: "travel",
  viagogo: "entertainment",
  royal_caribbean: "travel",
  celebrity_cruises: "travel",
  silversea: "travel",
  instacart: "groceries",
  wholefoods: "groceries",
  traderjoes: "groceries",
  netflix: "streaming",
  spotify: "streaming",
  hulu: "streaming",
  disneyplus: "streaming",
  max: "streaming",
  paramountplus: "streaming",
  peacock: "streaming",
  icloud: "catch-all",
  appletv: "streaming",
  applemusic: "streaming",
  applecare: "catch-all",
  apple: "catch-all",
  googleone: "catch-all",
  googleworkspace: "utilities",
  googleai: "catch-all",
  gemini: "catch-all",
  chatgpt: "catch-all",
  openai: "catch-all",
  claude: "catch-all",
  perplexity: "catch-all",
  microsoftcopilot: "catch-all",
  midjourney: "catch-all",
  google: "catch-all",
  newyorktimes: "catch-all",
  wallstreetjournal: "catch-all",
  onedrive: "catch-all",
  linkedin: "catch-all",
  figma: "catch-all",
  asana: "catch-all",
  monday: "catch-all",
  squarespace: "catch-all",
  wix: "catch-all",
  shopify: "catch-all",
  square: "catch-all",
  stripe: "catch-all",
  mailchimp: "catch-all",
  quickbooks: "catch-all",
  turbotax: "catch-all",
  intuit: "catch-all",
  vercel: "catch-all",
  cloudflare: "catch-all",
  cursor: "catch-all",
  jetbrains: "catch-all",
  steam: "catch-all",
  playstation: "catch-all",
  xbox: "catch-all",
  nintendo: "catch-all",
  roblox: "catch-all",
  discord: "catch-all",
  twitch: "streaming",
  youtube: "streaming",
  youtubepremium: "streaming",
  youtubetv: "streaming",
  siriusxm: "streaming",
  crunchyroll: "streaming",
  tidal: "streaming",
  deezer: "streaming",
  cvs: "drugstores",
  walgreens: "drugstores",
  hims: "drugstores",
  geico: "insurance",
  g2a: "online_shopping",
  dentalsave: "drugstores",
  ezpass: "transit",
  ipass: "transit",
  sunpass: "transit",
  fastrack: "transit",
  goodtogo: "transit",
  eztag: "transit",
  peachpass: "transit",
  txtag: "transit",
  parkmobile: "transit",
  spothero: "transit",
  lazparking: "transit",
  theparkingspot: "transit",
  parkwhiz: "transit",
  paybyphone: "transit",
  passportparking: "transit",
  omny: "transit",
  ncquickpass: "transit",
  epass: "transit",
  statefarm: "insurance",
  progressive: "insurance",
  allstate: "insurance",
  libertymutual: "insurance",
  travelers: "insurance",
  nationwide: "insurance",
  farmers: "insurance",
  usaa: "catch-all",
  acura: "catch-all",
  honda: "catch-all",
  toyota: "catch-all",
  ford: "catch-all",
  tesla: "catch-all",
  verizon: "utilities",
  xfinity: "utilities",
  att: "utilities",
  tmobile: "utilities",
  spectrum: "utilities",
  cox: "utilities",
  coned: "utilities",
  pseg: "utilities",
  dukeenergy: "utilities",
  dominionenergy: "utilities",
  xcelenergy: "utilities",
  fpl: "utilities",
  nationalgrid: "utilities",
  pge: "utilities",
  sdge: "utilities",
  googlefiber: "utilities",
  optimum: "utilities",
  directv: "utilities",
  dish: "utilities",
  homedepot: "home_improvement",
  lowes: "home_improvement",
  menards: "home_improvement",
  acehardware: "home_improvement",
  harborfreight: "home_improvement",
  staples: "office_supply",
  officedepot: "office_supply",
  fedex: "shipping",
  upsstore: "shipping",
  costco: "wholesale_clubs",
  samsclub: "wholesale_clubs",
  activefit: "catch-all",
  classpass: "catch-all",
  corepower: "catch-all",
  purebarre: "catch-all",
  clubpilates: "catch-all",
  yogasix: "catch-all",
  stretchlab: "catch-all",
  rumbleboxing: "catch-all",
  cyclebar: "catch-all",
  peloton: "catch-all",
  myfitnesspal: "catch-all",
  noom: "catch-all",
  weightwatchers: "catch-all",
  hmart: "groceries",
  ranch99: "groceries",
  freshmarket: "groceries",
  freshdirect: "groceries",
  thrivemarket: "groceries",
  imperfectfoods: "groceries",
  onemedical: "catch-all",
  carbonhealth: "catch-all",
  citymd: "catch-all",
  zocdoc: "catch-all",
  labcorp: "catch-all",
  questdiagnostics: "catch-all",
  minuteclinic: "drugstores",
  privia: "catch-all",
  // Dining chains
  starbucks: "dining",
  dunkin: "dining",
  shakeshack: "dining",
  chipotle: "dining",
  mcdonalds: "dining",
  chickfila: "dining",
  dominos: "dining",
  pizzahut: "dining",
  papajohns: "dining",
  subway: "dining",
  tacobell: "dining",
  wendys: "dining",
  kfc: "dining",
  burgerking: "dining",
  fiveguys: "dining",
  sweetgreen: "dining",
  panera: "dining",
  chilis: "dining",
  olivegarden: "dining",
  cheesecakefactory: "dining",
  applebees: "dining",
  ihop: "dining",
  dennys: "dining",
  buffalowildwings: "dining",
  redrobin: "dining",
  outback: "dining",
  jerseymikes: "dining",
  jimmyjohns: "dining",
  whataburger: "dining",
  inandout: "dining",
  popeyes: "dining",
  arbys: "dining",
  panda: "dining",
  qdoba: "dining",
  // Gas stations
  shell: "gas",
  chevron: "gas",
  exxon: "gas",
  mobil: "gas",
  bp_gas: "gas",
  speedway: "gas",
  sunoco: "gas",
  arco: "gas",
};

// Plaid (and similar) ship verbose categories that don't map 1:1 to the
// reward-category taxonomy. Normalize a few common shapes; anything not
// listed falls through to null (catch-all), which is safer than letting a
// junk string like "food drink" leak into the rewards engine.
export const PLAID_CATEGORY_TO_REWARD = {
  "food and drink": "dining",
  "food drink": "dining",
  "food drink restaurants": "dining",
  "food and drink restaurants": "dining",
  "food and drink fast food": "dining",
  "food and drink coffee": "dining",
  "restaurants": "dining",
  "fast food": "dining",
  "coffee shop": "dining",
  "coffee": "dining",
  "groceries": "groceries",
  "grocery": "groceries",
  "grocery stores": "groceries",
  "supermarkets and groceries": "groceries",
  "food and drink groceries": "groceries",
  "food and drink supermarkets and groceries": "groceries",
  "gas stations": "gas",
  "gas": "gas",
  "fuel": "gas",
  "transport": "gas",
  "transportation gas": "gas",
  "transportation gas stations": "gas",
  "transportation": "transit",
  "ride share": "transit",
  "taxi and ride shares": "transit",
  "taxi": "transit",
  "public transportation": "transit",
  "travel": "travel",
  "airlines and aviation services": "travel",
  "lodging": "travel",
  "hotels": "travel",
  "car rental": "travel",
  "drugstore": "drugstores",
  "pharmacies": "drugstores",
  "shops online marketplaces": "online_shopping",
  "online shopping": "online_shopping",
  "home improvement": "home_improvement",
  "home improvement stores": "home_improvement",
  "shops hardware stores": "home_improvement",
  "hardware stores": "home_improvement",
  "building materials": "home_improvement",
  "wholesale clubs": "wholesale_clubs",
  "subscription": "catch-all",
  "entertainment streaming services": "streaming",
  // Intentionally NOT mapped (left for catch-all):
  //   "shops", "service", "services", "recreation", "bank fees", "tax",
  //   "transfer", "payment", "interest", "other"
};

// Reject anything that isn't a known reward category before letting it
// leak into ranking. Without this gate, "food drink" or "services" used
// to be passed verbatim and ranking degenerated to catch-all (a strong
// catch-all card would win everything by default).
export const VALID_REWARD_CATEGORIES = new Set([
  "dining",
  "groceries",
  "gas",
  "travel",
  "transit",
  "online_shopping",
  "home_improvement",
  "wholesale_clubs",
  "streaming",
  "drugstores",
  "utilities",
  "shipping",
  "entertainment",
  "office_supply",
  "catch-all",
]);

export const REWARD_CATEGORY_KEYWORDS = {
  dining: ["restaurant", "dining", "coffee", "cafe", "eatery", "bar", "grill"],
  groceries: ["grocery", "market", "supermarket", "foods"],
  gas: ["fuel", "gas", "gasoline"],
  travel: ["travel", "airline", "flight", "hotel", "lodging", "resort", "rental car", "vacation"],
  transit: ["transit", "uber", "lyft", "metro", "train", "rail", "railway", "parking", "garage", "toll", "taxi"],
  online_shopping: ["online", "ecommerce", "marketplace", "retail", "shopping"],
  home_improvement: ["home improvement", "hardware", "lumber", "building supply", "building materials"],
  wholesale_clubs: ["wholesale"],
  streaming: ["streaming", "video", "music"],
  drugstores: ["pharmacy", "drugstore", "drug store"],
  utilities: ["utility", "utilities", "internet", "cable", "phone", "wireless", "telecom"],
  shipping: ["shipping", "ship", "postage", "courier", "freight"],
  entertainment: "cinema|movie|movies|theatre|theater|concert|amusement|arcade".split("|"),
  office_supply: "office supply|office supplies|stationery".split("|"),
};

const TRAVEL_PORTAL_PATTERNS = [
  "expedia",
  "booking",
  "hotels.com",
  "travelocity",
  "orbitz",
  "priceline",
  "kayak",
  "travel portal",
];

const AIRLINE_BRANDS = new Set([
  "jetblue",
  "united",
  "delta",
  "southwest",
  "american_airlines",
  "alaska_airlines",
  "hawaiian_airlines",
  "spirit",
  "air_canada",
  "british_airways",
  "aer_lingus",
  "iberia",
  "level",
  "frontier_airlines",
]);
const HOTEL_BRANDS = new Set(["marriott", "hilton", "hyatt", "ihg", "wyndham", "choice_hotels"]);

export const MCC_CATEGORY_MAP = new Map([
  [5411, "groceries"],
  [5422, "groceries"],
  [5441, "groceries"],
  [5451, "groceries"],
  [5462, "groceries"],
  [5499, "groceries"],
  [5541, "gas"],
  [5542, "gas"],
  [5812, "dining"],
  [5814, "dining"],
  [5912, "drugstores"],
  [5200, "home_improvement"],
  [5211, "home_improvement"],
  [5231, "home_improvement"],
  [5251, "home_improvement"],
  [5712, "home_improvement"],
  [5713, "home_improvement"],
  [5714, "home_improvement"],
  [4111, "transit"],
  [4121, "transit"],
  [4131, "transit"],
  [4784, "transit"],
  [4789, "transit"],
  [4215, "shipping"],
  [9402, "shipping"],
  [4900, "utilities"],
  [4722, "travel"],
  [7011, "travel"],
  [3351, "travel"],
  [3352, "travel"],
  [3353, "travel"],
  [3354, "travel"],
  [3355, "travel"],
  [3357, "travel"],
  [3366, "travel"],
  [3387, "travel"],
  [3390, "travel"],
  [3405, "travel"],
  [3409, "travel"],
  [3412, "travel"],
  [7512, "travel"],
  [5300, "wholesale_clubs"],
  [5301, "wholesale_clubs"],
  [5968, "online_shopping"],
  [5969, "online_shopping"],
  [4899, "streaming"],
  // Office supply / stationery (BofA business "office supply" 3% choice category).
  ...[5111, 5943].map((mcc) => [mcc, "office_supply"]),
  // Entertainment (Capital One Savor 3%, US Bank live-entertainment): movie
  // theaters, ticketing, live/sporting events, amusement parks, arcades.
  ...[7829, 7832, 7841, 7911, 7922, 7929, 7932, 7933, 7941, 7991, 7993, 7994, 7996, 7998].map((mcc) => [mcc, "entertainment"]),
]);

function parseMcc(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;
  return Math.round(numeric);
}

function normalizeMerchantString(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const BILLING_DESCRIPTOR_WORDS = new Set([
  "autopay",
  "bill",
  "billing",
  "card",
  "charge",
  "debit",
  "payment",
  "pos",
  "purchase",
  "recurring",
  "subscription",
  "visa",
  "mastercard",
]);

function stripBusinessSuffixes(value) {
  return String(value || "")
    .replace(/\b(inc|llc|ltd|corp|corporation|co|company)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeDescriptorForAliases(value) {
  return normalizeMerchantString(value)
    .replace(/\b\d{2,}\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function compactMerchantKey(value) {
  return normalizeDescriptorForAliases(value).replace(/\s+/g, "");
}

function canonicalizeKnownBillingVariant(normalized, compact) {
  if (!normalized && !compact) return "";
  if (/\bnflx\b/.test(normalized) || compact.includes("netflix")) return "netflix";
  if (/\bspot\b/.test(normalized) || compact.includes("spotify")) return "spotify";
  if (compact.includes("applecombill") || /\bapl\s+itunes\b/.test(normalized) || /\bitunes\b/.test(normalized)) return "apple";
  if (compact.includes("amznprime") || /\bamzn\s+prime\b/.test(normalized)) return "amazon prime";
  if (compact.includes("amazonprime") || /\bprime\s+(student|video|music)\b/.test(normalized)) return "amazon prime";
  if (compact.includes("googlyoutube") || compact.includes("googleyoutube")) return "youtube";
  if (/\byoutube\s+premium\b/.test(normalized)) return "youtube premium";
  if (/\byoutube\s+tv\b/.test(normalized)) return "youtube tv";
  return "";
}

export function normalizeMerchantName(rawName, optionalContext = {}) {
  const seenRawParts = new Set();
  const raw = [
    rawName,
    optionalContext?.merchantName,
    optionalContext?.name,
    optionalContext?.description,
  ]
    .map((value) => String(value || "").trim())
    .filter((value) => {
      if (!value) return false;
      const key = value.toLowerCase();
      if (seenRawParts.has(key)) return false;
      seenRawParts.add(key);
      return true;
    })
    .join(" ");
  if (!raw) return "";

  const aliasNormalized = normalizeDescriptorForAliases(raw);
  const compact = compactMerchantKey(raw);
  const knownVariant = canonicalizeKnownBillingVariant(aliasNormalized, compact);
  if (knownVariant) return knownVariant;

  const brand = inferBrand(aliasNormalized);
  if (brand) {
    if (brand === "amazon" && /\bprime\b/.test(aliasNormalized)) return "amazon prime";
    if (brand === "youtubepremium") return "youtube premium";
    if (brand === "youtubetv") return "youtube tv";
    return brand;
  }

  return stripBusinessSuffixes(aliasNormalized)
    .split(/\s+/)
    .filter((token) => token && !BILLING_DESCRIPTOR_WORDS.has(token) && !/^\d+$/.test(token))
    .join(" ")
    .trim();
}

function escapeRegex(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function includesAny(normalized, values) {
  normalized = ` ${normalized} `;
  return values.some((value) => normalized.includes(` ${normalizeMerchantString(value)} `));
}

function includesCategoryKeyword(normalized, keyword) {
  const value = String(keyword || "").trim();
  if (!value) return false;
  return new RegExp(`(?:^|\\s)${escapeRegex(value)}(?:\\s|$)`).test(normalized);
}

function inferCategoryFromMcc(mcc) {
  if (mcc == null) return null;
  if (MCC_CATEGORY_MAP.has(mcc)) return MCC_CATEGORY_MAP.get(mcc);
  if (mcc >= 3000 && mcc <= 3299) return "travel";
  if (mcc >= 3300 && mcc <= 3499) return "travel";
  if (mcc >= 3500 && mcc <= 3999) return "travel";
  if (mcc === 4511) return "travel";
  return null;
}

function inferBrand(normalizedName) {
  let bestBrand = null;
  let bestLength = 0;
  normalizedName = ` ${normalizedName} `;
  for (const [brand, aliases] of Object.entries(BRAND_ALIASES)) {
    for (const alias of aliases) {
      const normalizedAlias = normalizeMerchantString(alias);
      if (normalizedName.includes(` ${normalizedAlias} `) && normalizedAlias.length > bestLength) {
        bestBrand = brand;
        bestLength = normalizedAlias.length;
      }
    }
  }
  return bestBrand;
}

function inferTravelPortalBrand(normalized) {
  if (!normalized) return null;
  if (includesAny(normalized, BRAND_ALIASES.chase_travel)) return "chase_travel";
  if (includesAny(normalized, BRAND_ALIASES.capital_one_travel)) return "capital_one_travel";
  if (includesAny(normalized, BRAND_ALIASES.amex_travel)) return "amex_travel";
  if (includesAny(normalized, BRAND_ALIASES.citi_travel)) return "citi_travel";
  if (includesAny(normalized, BRAND_ALIASES.expedia)) return "expedia";
  if (includesAny(normalized, BRAND_ALIASES.booking)) return "booking";
  if (includesAny(normalized, BRAND_ALIASES.hotelsdotcom)) return "hotelsdotcom";
  if (includesAny(normalized, BRAND_ALIASES.travelocity)) return "travelocity";
  if (includesAny(normalized, BRAND_ALIASES.orbitz)) return "orbitz";
  if (includesAny(normalized, BRAND_ALIASES.priceline)) return "priceline";
  if (includesAny(normalized, BRAND_ALIASES.kayak)) return "kayak";
  return null;
}

function inferCategoryFromKeywords(normalized) {
  for (const [category, keywords] of Object.entries(REWARD_CATEGORY_KEYWORDS)) {
    if (keywords.some((keyword) => includesCategoryKeyword(normalized, keyword))) return category;
  }
  return null;
}

export function inferMerchantIdentity(input = {}) {
  const merchantName = input.merchantName || input.name || input.description || "";
  const fallbackCategory = normalizeMerchantString(input.category || "");
  const fallbackSubcategory = normalizeMerchantString(input.subcategory || "");
  const normalizedName = normalizeMerchantString(merchantName);
  const canonicalName = normalizeMerchantName(merchantName, input);
  const normalizedWebsite = normalizeMerchantString(input.website || input.merchantWebsite || "");
  const normalizedBookingChannel = normalizeMerchantString(input.bookingChannel || input.portal || "");
  const mcc = parseMcc(input.mcc || input.merchantMcc || input.merchantCategoryCode);
  const brand = inferBrand(`${canonicalName} ${normalizedName} ${normalizedWebsite}`.trim());
  const mccCategory = inferCategoryFromMcc(mcc);
  const keywordCategory = inferCategoryFromKeywords(`${normalizedName} ${normalizedWebsite} ${fallbackCategory}`.trim());
  const travelPortalBrand =
    inferTravelPortalBrand(`${normalizedBookingChannel} ${normalizedWebsite} ${normalizedName}`.trim()) ||
    null;
  const isTravelPortal =
    Boolean(travelPortalBrand) ||
    includesAny(normalizedName, TRAVEL_PORTAL_PATTERNS) ||
    includesAny(normalizedWebsite, TRAVEL_PORTAL_PATTERNS) ||
    includesAny(normalizedBookingChannel, TRAVEL_PORTAL_PATTERNS);

  let merchantType = null;
  if (brand && AIRLINE_BRANDS.has(brand)) merchantType = "airline";
  else if (brand && HOTEL_BRANDS.has(brand)) merchantType = "hotel";
  else if (mcc === 7011) merchantType = "hotel";
  else if (mcc === 4511 || (mcc != null && mcc >= 3000 && mcc <= 3299)) merchantType = "airline";
  else if ((mcc != null && mcc >= 3351 && mcc <= 3441) || mcc === 7512) merchantType = "rental_car";
  else if (fallbackCategory === "travel" && keywordCategory === "travel") merchantType = "travel";

  // Priority for reward-category inference (most specific → least specific):
  //   1. MCC (issuer-provided)
  //   2. Brand alias (e.g. "Prime Student" → amazon → online_shopping)
  //   3. Plaid-style category mapping (normalized + alias-cleaned)
  //   4. Keyword scan ("restaurant", "fuel", etc.)
  // We intentionally do NOT fall through to raw `fallbackCategory` anymore.
  // Letting strings like "food drink" or "service" reach ranking caused
  // every card's catch-all multiplier to win by default, which surfaced as
  // "Venture Rewards everywhere." If none of the above match, leave it null
  // and the ranker will use catch-all explicitly with low confidence.
  const brandCategory = brand && BRAND_REWARD_CATEGORY[brand] ? BRAND_REWARD_CATEGORY[brand] : null;
  const plaidMappedCategory =
    (fallbackSubcategory && PLAID_CATEGORY_TO_REWARD[fallbackSubcategory]) ||
    (fallbackCategory && PLAID_CATEGORY_TO_REWARD[fallbackCategory]) ||
    null;

  let rewardCategory = mccCategory || brandCategory || plaidMappedCategory || keywordCategory || null;
  if (rewardCategory && !VALID_REWARD_CATEGORIES.has(rewardCategory)) {
    rewardCategory = null;
  }

  const merchantKey =
    String(input.merchantId || "").trim() ||
    (brand ? `brand:${brand}` : "") ||
    canonicalName ||
    normalizedName ||
    "";

  let confidence = "low";
  if (String(input.merchantId || "").trim() || mcc != null) confidence = "high";
  else if (brand || keywordCategory || plaidMappedCategory) confidence = "medium";

  return {
    merchantId: String(input.merchantId || "").trim() || null,
    merchantName: String(merchantName || "").trim() || null,
    normalizedName,
    merchantKey: merchantKey || null,
    merchantBrand: brand,
    merchantType,
    merchantMcc: mcc,
    rewardCategory: rewardCategory || null,
    isTravelPortal,
    travelPortalBrand,
    isDirectTravelMerchant: Boolean(merchantType === "airline" || merchantType === "hotel") && !isTravelPortal,
    confidence,
  };
}
