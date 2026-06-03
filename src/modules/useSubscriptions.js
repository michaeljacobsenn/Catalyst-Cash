  import { useCallback,useEffect,useState } from "react";
  import { log } from "./logger.js";
  import { getShortCardLabel } from "./cards.js";
  import { getBankAccountLabel,RENEWAL_PAYMENT_TYPES } from "./renewalPaymentSources.js";
  import { filterDeletedRenewals,getDeletedRenewalKeys,isRenewalDeleted } from "./renewalTombstones.js";
  import { getHydratedStoredTransactions } from "./storedTransactions.js";
  import { db } from "./utils.js";
  import { normalizeMerchantName } from "../../shared/merchantIdentity.js";

// Common subscription names and keywords to match against transaction descriptions.
const SUB_KEYWORDS = [
    "netflix", "spotify", "hulu", "amazon prime", "amzn prime", "apple.com/bill",
    "apple bill", "disney plus", "disney+", "hbo max", "max.com", "peacock", "paramount",
    "gym", "planet fitness", "equinox", "peloton", "strava", "anytime fitness",
    "adobe", "microsoft", "google one", "google storage", "icloud", "dropbox",
    "chatgpt", "openai", "open ai",
    "nytimes", "wsj", "washington post", "patreon", "substack",
    "internet", "comcast", "xfinity", "verizon", "t-mobile", "att", "at&t", "mint mobile",
    "insurance", "geico", "state farm", "progressive", "allstate", "lemonade",
    "electric", "water", "gas", "utility", "trash"
];

const RECURRING_CATEGORY_RULES = [
    {
        category: "insurance",
        categoryTerms: ["insurance"],
        descriptionTerms: [
            "insurance", "geico", "state farm", "progressive", "allstate", "lemonade",
            "liberty mutual", "nationwide", "usaa insurance", "travelers insurance",
        ],
    },
    {
        category: "housing",
        categoryTerms: [
            "rent and utilities", "utilities", "utility", "telecommunication", "cable",
            "internet and cable", "home and bills", "rent", "mortgage",
        ],
        descriptionTerms: [
            "rent", "mortgage", "hoa", "electric", "water", "utility", "utilities",
            "trash", "sewer", "internet", "comcast", "xfinity", "spectrum", "cox",
            "verizon", "t-mobile", "tmobile", "att", "at&t", "mint mobile",
            "frontier", "optimum", "fios",
        ],
    },
    {
        category: "transport",
        categoryTerms: [
            "transportation", "transport", "automotive", "gas", "parking", "tolls",
            "public transit", "taxi", "rideshare",
        ],
        descriptionTerms: [
            "ezpass", "e-zpass", "e zpass", "toll", "parking", "metrocard", "mta",
            "nj transit", "amtrak", "uber", "lyft", "shell", "exxon", "chevron",
            "bp", "sunoco", "marathon", "wawa",
        ],
    },
    {
        category: "medical",
        categoryTerms: [
            "medical", "health", "healthcare", "pharmacy", "personal care", "fitness",
        ],
        descriptionTerms: [
            "doctor", "clinic", "dental", "dentist", "therapy", "therapist",
            "pharmacy", "cvs", "walgreens", "rite aid", "gym", "planet fitness",
            "equinox", "peloton", "strava", "anytime fitness", "fitbit",
            "myfitnesspal", "whoop",
        ],
    },
    {
        category: "essentials",
        categoryTerms: [
            "groceries", "grocery", "supermarket", "essential", "essentials",
        ],
        descriptionTerms: [
            "instacart", "whole foods", "kroger", "aldi", "wegmans", "safeway",
            "publix", "chewy autoship", "autoship", "subscribe and save",
        ],
    },
    {
        category: "subs",
        categoryTerms: [
            "subscription", "subscriptions", "streaming", "entertainment", "music",
            "video", "digital", "software",
        ],
        descriptionTerms: [
            "netflix", "spotify", "hulu", "amazon prime", "amzn prime",
            "apple.com/bill", "apple bill", "disney plus", "disney+", "hbo max",
            "max.com", "peacock", "paramount", "adobe", "microsoft", "google one",
            "google storage", "icloud", "dropbox", "chatgpt", "openai", "open ai",
            "nytimes", "wsj", "washington post", "patreon", "substack",
        ],
    },
];

const HARD_IGNORE_KEYWORDS = ["payroll", "deposit", "transfer", "atm", "cash", "venmo", "zelle", "paypal"];
const SOFT_PAYMENT_NOISE_KEYWORDS = ["payment", "credit"];
const ONE_TIME_NOISE_PATTERNS = [
    /\bone[-\s]?time\b/i,
    /\bsingle\s+(purchase|charge|use)\b/i,
    /\bcredit\s+pack\b/i,
    /\btoken\s+pack\b/i,
    /\btop[-\s]?up\b/i,
    /\breload\b/i,
    /\bgift\s+card\b/i,
    /\bevent\s+ticket\b/i,
    /\bticketmaster\b/i,
    /\b(order|receipt)\s+#?\d{3,}\b/i,
    /\busage[-\s]?based\b/i,
    /\bpay[-\s]?as[-\s]?you[-\s]?go\b/i,
    /\boverage\b/i,
];

function amountKey(amount) {
    return Math.round((Math.abs(parseFloat(amount) || 0)) * 100);
}

function getDayOfMonth(dateValue) {
    const parsed = new Date(`${dateValue || ""}T12:00:00Z`);
    if (Number.isNaN(parsed.getTime())) return null;
    return parsed.getUTCDate();
}

function sameDayCluster(left, right) {
    if (left == null || right == null) return false;
    const direct = Math.abs(left - right);
    const wrapped = Math.min(left, right) + 31 - Math.max(left, right);
    return Math.min(direct, wrapped) <= 2;
}

function splitByRenewalDay(entries) {
    const sorted = [...entries].sort((a, b) => {
        const dateCompare = (a.date || "").localeCompare(b.date || "");
        if (dateCompare !== 0) return dateCompare;
        return String(a.id || a.description || "").localeCompare(String(b.id || b.description || ""));
    });
    const clusters = [];

    for (const entry of sorted) {
        const day = getDayOfMonth(entry.date);
        const cluster = clusters.find(item => sameDayCluster(item.anchorDay, day));
        if (cluster) {
            cluster.entries.push(entry);
            const days = cluster.entries.map(item => getDayOfMonth(item.date)).filter(dayValue => dayValue != null);
            cluster.anchorDay = Math.round(days.reduce((sum, value) => sum + value, 0) / Math.max(days.length, 1));
        } else {
            clusters.push({ anchorDay: day, entries: [entry] });
        }
    }

    return clusters.length ? clusters : [{ anchorDay: null, entries: sorted }];
}

function getBillingCycleKey(entry) {
    const parsed = new Date(`${entry?.date || ""}T12:00:00Z`);
    if (Number.isNaN(parsed.getTime())) return entry?.date || "unknown";
    return `${parsed.getUTCFullYear()}-${String(parsed.getUTCMonth() + 1).padStart(2, "0")}`;
}

function splitDuplicateOccurrenceLanes(entries) {
    const byCycle = new Map();
    for (const entry of entries) {
        const cycleKey = getBillingCycleKey(entry);
        if (!byCycle.has(cycleKey)) byCycle.set(cycleKey, []);
        byCycle.get(cycleKey).push(entry);
    }

    for (const cycleEntries of byCycle.values()) {
        cycleEntries.sort((a, b) => {
            const dateCompare = (a.date || "").localeCompare(b.date || "");
            if (dateCompare !== 0) return dateCompare;
            return String(a.id || a.description || "").localeCompare(String(b.id || b.description || ""));
        });
    }

    const maxOccurrences = Math.max(...Array.from(byCycle.values()).map(cycleEntries => cycleEntries.length), 1);
    const lanes = Array.from({ length: maxOccurrences }, () => []);
    const sortedCycles = Array.from(byCycle.keys()).sort();

    for (const cycleKey of sortedCycles) {
        const cycleEntries = byCycle.get(cycleKey) || [];
        cycleEntries.forEach((entry, index) => {
            lanes[index].push(entry);
        });
    }

    return lanes.filter(lane => lane.length > 0);
}

export function splitSubscriptionTransactionLanes(entries = []) {
    const partitions = new Map();

    for (const entry of entries) {
        // Do not split by payment source here. Users often move a subscription
        // from one card to another; same merchant + amount + cycle is still one lane.
        const key = `amount:${amountKey(entry.amount)}`;
        if (!partitions.has(key)) partitions.set(key, []);
        partitions.get(key).push(entry);
    }

    const lanes = [];
    for (const [partitionKey, partitionEntries] of partitions) {
        const dayClusters = splitByRenewalDay(partitionEntries);
        dayClusters.forEach((cluster, clusterIndex) => {
            splitDuplicateOccurrenceLanes(cluster.entries).forEach((laneEntries, occurrenceIndex) => {
                lanes.push({
                    key: `${partitionKey}|day:${cluster.anchorDay ?? "unknown"}|occ:${occurrenceIndex}`,
                    entries: laneEntries,
                    renewalDay: cluster.anchorDay,
                    occurrenceIndex,
                    clusterIndex,
                });
            });
        });
    }

    return lanes;
}

function trackingBucketKey(item) {
    const name = normalizeMerchantName(String(item.name || "").replace(/\s+#\d+$/, ""));
    const renewalDay = getDayOfMonth(item.nextDue);
    return `${name}|${amountKey(item.amount)}|day:${renewalDay ?? "unknown"}`;
}

function suggestionDismissalKey(normName, lane, entries = []) {
    const transactionFingerprint = [...entries]
        .map(entry => [
            entry.id || "",
            entry.accountId || "",
            entry.linkedCardId || "",
            entry.linkedBankAccountId || "",
            entry.date || "",
            amountKey(entry.amount),
        ].join(":"))
        .sort()
        .join("|");
    return `subscription-suggestion:${cyrb53(`${normName}|${lane?.key || ""}|${transactionFingerprint}`)}`;
}

function buildExistingRenewalBuckets(existingRenewals = []) {
    const buckets = new Map();
    for (const renewal of existingRenewals || []) {
        if (!renewal || renewal.isCancelled || renewal.archivedAt || renewal.isExpired) continue;
        const key = trackingBucketKey(renewal);
        buckets.set(key, (buckets.get(key) || 0) + 1);
    }
    return buckets;
}

/**
 * Estimate the next due date based on the last transaction date and detected frequency.
 */
function estimateNextDue(lastDate, frequency) {
    const parts = String(lastDate || "").split("T")[0].split("-").map(Number);
    const d = parts.length === 3 && parts.every(Number.isFinite)
        ? new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], 12))
        : new Date(lastDate);
    if (isNaN(d.getTime())) return "";
    switch (frequency) {
        case "weekly": d.setUTCDate(d.getUTCDate() + 7); break;
        case "bi-weekly": d.setUTCDate(d.getUTCDate() + 14); break;
        case "monthly": d.setUTCMonth(d.getUTCMonth() + 1); break;
        case "quarterly": d.setUTCMonth(d.getUTCMonth() + 3); break;
        case "annual": d.setUTCFullYear(d.getUTCFullYear() + 1); break;
        default: d.setUTCMonth(d.getUTCMonth() + 1); break;
    }
    return d.toISOString().split("T")[0];
}

/**
 * Map frequency string to interval/unit for the renewal model.
 */
function frequencyToInterval(frequency) {
    switch (frequency) {
        case "weekly": return { interval: 1, intervalUnit: "weeks" };
        case "bi-weekly": return { interval: 2, intervalUnit: "weeks" };
        case "quarterly": return { interval: 3, intervalUnit: "months" };
        case "annual": return { interval: 1, intervalUnit: "years" };
        default: return { interval: 1, intervalUnit: "months" };
    }
}

function detectRecurringFrequency(entries) {
    const dates = entries
        .map(e => new Date(`${String(e.date || "").split("T")[0]}T12:00:00Z`))
        .filter(d => !isNaN(d.getTime()))
        .sort((a, b) => a - b);

    if (dates.length < 2) return null;

    const gaps = [];
    for (let i = 1; i < dates.length; i++) {
        const gap = (dates[i] - dates[i - 1]) / (1000 * 60 * 60 * 24);
        if (gap > 0) gaps.push(gap);
    }
    if (gaps.length === 0) return null;

    const avgGap = gaps.reduce((s, g) => s + g, 0) / gaps.length;
    const maxSpread = Math.max(...gaps) - Math.min(...gaps);

    if (avgGap >= 5 && avgGap <= 9 && maxSpread <= 3) return "weekly";
    if (avgGap >= 11 && avgGap <= 17 && maxSpread <= 5) return "bi-weekly";
    if (avgGap >= 24 && avgGap <= 38 && maxSpread <= 8) return "monthly";
    if (avgGap >= 75 && avgGap <= 105 && maxSpread <= 18) return "quarterly";
    if (avgGap >= 330 && avgGap <= 400 && maxSpread <= 35) return "annual";
    return null;
}

function looksLikeOneTimeNoise(transaction) {
    const text = [
        transaction?.description,
        transaction?.name,
        transaction?.merchant_name,
        transaction?.category,
        transaction?.subcategory,
    ].filter(Boolean).join(" ");
    return ONE_TIME_NOISE_PATTERNS.some(pattern => pattern.test(text));
}

function normalizeCategoryText(value) {
    return String(value || "")
        .toLowerCase()
        .replace(/[_/-]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

function includesAnyTerm(text, terms) {
    return terms.some(term => text.includes(term));
}

function getRecurringSignal(description, categoryText, subcategoryText) {
    const sourceCategory = `${normalizeCategoryText(categoryText)} ${normalizeCategoryText(subcategoryText)}`.trim();
    const normalizedDescription = normalizeCategoryText(description);

    for (const rule of RECURRING_CATEGORY_RULES) {
        if (
            includesAnyTerm(sourceCategory, rule.categoryTerms) ||
            includesAnyTerm(normalizedDescription, rule.descriptionTerms)
        ) {
            return { matched: true, category: rule.category };
        }
    }
    return { matched: false, category: "subs" };
}

function hasCatalogRecurringMerchant(description) {
    return SUB_KEYWORDS.some(k => description.includes(k));
}

export function buildDetectedSubscriptionCandidates({
    txns = [],
    existingRenewals = [],
    cards = [],
    bankAccounts = [],
    dismissedIds = new Set(),
    deletedRenewalKeys = new Set(),
} = {}) {
    // Group transactions by normalized merchant name; split parallel subscription lanes later.
    const merchantGroups = new Map();

    for (const t of txns || []) {
        if (t.isCredit) continue;
        if (t.amount < 1 || t.amount > 2500) continue;
        if (looksLikeOneTimeNoise(t)) continue;

        const desc = (t.description || "").toLowerCase();
        const categoryText = String(t.category || "").toLowerCase();
        const subcategoryText = String(t.subcategory || "").toLowerCase();
        const signal = getRecurringSignal(desc, categoryText, subcategoryText);

        // Recall over keyword coverage: we no longer drop a transaction just because
        // its merchant isn't in our curated keyword/category lists. Any merchant that
        // recurs (>=2 times) with a stable amount and a regular cadence is a candidate;
        // the per-lane cadence + amount-consistency checks below supply the precision.
        // Known recurring categories still get a precise label via signal.category;
        // everything else falls back to "subs".
        if (HARD_IGNORE_KEYWORDS.some(k => desc.includes(k))) continue;
        if (
            SOFT_PAYMENT_NOISE_KEYWORDS.some(k => desc.includes(k)) &&
            signal.category === "subs" &&
            !hasCatalogRecurringMerchant(desc)
        ) {
            continue;
        }
        const category = signal.category;

        const normalizedName = normalizeMerchantName(t.description, {
            category: t.category,
            subcategory: t.subcategory,
        });
        if (!normalizedName || normalizedName.length < 3) continue;

        if (!merchantGroups.has(normalizedName)) {
            merchantGroups.set(normalizedName, {
                txns: [],
                rawName: t.description,
                category,
            });
        }
        const group = merchantGroups.get(normalizedName);
        group.txns.push({
            id: t.id || t.transactionId,
            amount: Math.abs(parseFloat(t.amount) || 0),
            date: t.date,
            accountId: t.accountId,
            linkedCardId: t.linkedCardId,
            linkedBankAccountId: t.linkedBankAccountId,
            accountName: t.accountName,
            institution: t.institution,
            description: t.description,
        });
        if ((t.description || "").length > (group.rawName || "").length) group.rawName = t.description;
    }

    const candidates = [];

    for (const [normName, group] of merchantGroups) {
        const lanes = splitSubscriptionTransactionLanes(group.txns);
        const laneCandidates = [];

        for (const lane of lanes) {
            const entries = lane.entries;
            if (entries.length < 2) continue;

            const amounts = entries.map(e => e.amount).filter(a => a > 0);
            if (amounts.length === 0) continue;
            const avg = amounts.reduce((s, a) => s + a, 0) / amounts.length;

            let confidence = 0.6;
            const frequency = detectRecurringFrequency(entries);
            if (!frequency) continue;

            const maxVariance = group.category === "housing" ? 0.25 : 0.15;
            const consistent = amounts.every(a => Math.abs(a - avg) / Math.max(avg, 1) < maxVariance);
            if (!consistent) continue;
            confidence = Math.min(0.6 + entries.length * 0.1, 1.0);

            let cleanName = group.rawName.split(/[\d*#-]/)[0].trim();
            if (cleanName.length < 3) cleanName = group.rawName.trim();
            cleanName = cleanName
                .toLowerCase()
                .replace(/\b\w/g, c => c.toUpperCase())
                .replace(/\s+/g, " ")
                .trim();

            const sortedByDate = [...entries].sort((a, b) => (b.date || "").localeCompare(a.date || ""));
            const mostRecent = sortedByDate[0];
            const { interval, intervalUnit } = frequencyToInterval(frequency);
            const nextDue = estimateNextDue(mostRecent?.date, frequency);

            const matchingCard = cards.find(card =>
                (mostRecent?.linkedCardId && card?.id === mostRecent.linkedCardId) ||
                card?._plaidAccountId === mostRecent?.accountId
            );
            const matchingBankAccount = !matchingCard
                ? bankAccounts.find(account =>
                    (mostRecent?.linkedBankAccountId && account?.id === mostRecent.linkedBankAccountId) ||
                    account?._plaidAccountId === mostRecent?.accountId
                )
                : null;

            laneCandidates.push({
                id: `sub_${cyrb53(`${normName}|${lane.key}`)}`,
                dismissalKey: suggestionDismissalKey(normName, lane, entries),
                baseName: cleanName,
                name: cleanName,
                amount: Math.round(avg * 100) / 100,
                interval,
                intervalUnit,
                cadence: `${interval} ${intervalUnit}`,
                category: group.category,
                source: `Detected from ${entries.length} transaction${entries.length > 1 ? "s" : ""}${lanes.length > 1 ? " in a separate billing lane" : ""}`,
                chargedTo: matchingCard
                    ? getShortCardLabel(cards, matchingCard)
                    : matchingBankAccount
                        ? getBankAccountLabel(bankAccounts, matchingBankAccount)
                        : mostRecent?.accountName || mostRecent?.institution || "",
                chargedToId: matchingCard?.id || matchingBankAccount?.id || "",
                chargedToType: matchingCard
                    ? RENEWAL_PAYMENT_TYPES.card
                    : matchingBankAccount
                        ? RENEWAL_PAYMENT_TYPES.bank
                        : "",
                nextDue,
                txDate: mostRecent?.date || "",
                confidence,
                frequency,
                _trackingKey: "",
            });
        }

        laneCandidates
            .sort((a, b) => {
                const dueCompare = (a.nextDue || "").localeCompare(b.nextDue || "");
                if (dueCompare !== 0) return dueCompare;
                return (a.txDate || "").localeCompare(b.txDate || "");
            })
            .forEach((candidate, index) => {
                candidate.name = laneCandidates.length > 1 ? `${candidate.baseName} #${index + 1}` : candidate.baseName;
                candidate._trackingKey = trackingBucketKey(candidate);
                delete candidate.baseName;
            });

        candidates.push(...laneCandidates);
    }

    const existingBuckets = buildExistingRenewalBuckets(filterDeletedRenewals(existingRenewals, deletedRenewalKeys));
    const untrackedCandidates = [];
    for (const candidate of candidates) {
        if (isRenewalDeleted(candidate, deletedRenewalKeys)) continue;
        const remainingTracked = existingBuckets.get(candidate._trackingKey) || 0;
        if (remainingTracked > 0) {
            existingBuckets.set(candidate._trackingKey, remainingTracked - 1);
            continue;
        }
        if (!dismissedIds.has(candidate.dismissalKey)) untrackedCandidates.push(candidate);
    }

    return untrackedCandidates
        .map(({ _trackingKey, ...candidate }) => candidate)
        .sort((a, b) => {
            if (b.confidence !== a.confidence) return b.confidence - a.confidence;
            return (b.txDate || "").localeCompare(a.txDate || "");
        });
}

/**
 * Custom hook that scans locally stored Plaid transactions for likely recurring
 * subscriptions and bills that are NOT already tracked in the user's Renewals.
 *
 * Improvements over v1:
 *   - Fuzzy name matching against existing renewals (no duplicates)
 *   - Normalized merchant names for deduplication
 *   - Frequency-aware next-due estimation
 *   - Cross-institution deduplication (same sub from multiple accounts)
 *   - Better name cleaning and title-casing
 */
export function useSubscriptions(existingRenewals = [], cards = [], bankAccounts = [], isPro = false) {
    const [detected, setDetected] = useState([]);
    const [loading, setLoading] = useState(true);
    const [refreshVersion, setRefreshVersion] = useState(0);

    useEffect(() => {
        if (!isPro) {
            setDetected([]);
            setLoading(false);
            return;
        }

        async function scan() {
            try {
                setLoading(true);
                const [stored, dismissedIds, deletedRenewalKeys] = await Promise.all([
                    getHydratedStoredTransactions(),
                    db.get("dismissed-suggestions").then(res => new Set(res || [])),
                    getDeletedRenewalKeys(),
                ]);

                if (!stored || !stored.data) {
                    setDetected([]);
                    setLoading(false);
                    return;
                }

                const results = buildDetectedSubscriptionCandidates({
                    txns: stored.data,
                    existingRenewals,
                    cards,
                    bankAccounts,
                    dismissedIds,
                    deletedRenewalKeys,
                });

                setDetected(results);
            } catch (e) {
                void log.error("subscriptions", "Subscription scan failed", { error: e });
            } finally {
                setLoading(false);
            }
        }

        scan();
    }, [existingRenewals, cards, bankAccounts, isPro, refreshVersion]);

    const refreshSuggestions = useCallback(() => {
        setRefreshVersion(version => version + 1);
    }, []);

    const dismissSuggestion = async (suggestionId) => {
        const suggestion = detected.find(item => item?.id === suggestionId);
        const dismissedKey = suggestion?.dismissalKey || suggestionId;
        setDetected(prev => prev.filter(s => s.id !== suggestionId));
        try {
            const existing = await db.get("dismissed-suggestions") || [];
            if (!existing.includes(dismissedKey)) {
                await db.set("dismissed-suggestions", [...existing, dismissedKey]);
            }
        } catch {
            // Dismissal persistence is best-effort only.
        }
    };

    return { detected, loading, dismissSuggestion, refreshSuggestions };
}

// Simple fast string hash for generating stable IDs
const cyrb53 = (str, seed = 0) => {
    let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
    for (let i = 0, ch; i < str.length; i++) {
        ch = str.charCodeAt(i);
        h1 = Math.imul(h1 ^ ch, 2654435761);
        h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return 4294967296 * (2097151 & h2) + (h1 >>> 0);
};
