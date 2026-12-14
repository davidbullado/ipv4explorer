/**
 * Rankings shown in the Statistics panel, computed once the data is loaded
 * (the app restarts after each daily refresh), and the blocks of a country.
 */
import { ip2lite } from "./ip2lite";
import { getRIRShares, getStatusCounts, getStatusRanges, STATUS_AVAILABLE } from "./rir";
import { topNetworks, topOrganisations, announcedCount, toBlocks } from "./asnIndex";

const TOTAL = 4294967296;

export interface IStats {
    total: number;
    /** addresses with a country in IP2Location LITE */
    located: number;
    /** addresses announced by a network */
    announced: number;
    networks: { asn: number, name: string, count: number }[];
    organisations: { name: string, networks: number, count: number }[];
    countries: { code: string, name: string, count: number }[];
    /** registry of each delegated range (NRO), and what is left */
    registries: { name: string, count: number }[];
    /** still free in each registry's pool, and kept aside (NRO statuses) */
    available: { name: string, available: number, reserved: number }[];
}

let stats: IStats = null;
// country code -> its ranges, flat (start, end, start, end...), contiguous ones merged
let countryRanges = new Map<string, number[]>();
let countryNames = new Map<string, string>();

export function computeStats(limit: number = 20): IStats {
    countryRanges = new Map();
    countryNames = new Map();
    const counts = new Map<string, number>();
    let located = 0;
    for (const row of ip2lite.ipArray || []) {
        const code = row.countryCode;
        if (!/^[A-Z]{2}$/.test(code)) {
            continue;  // "-": no country
        }
        const start = row.ipRangeStart.pVal;
        const end = row.ipRangeEnd.pVal;
        const n = end - start + 1;
        located += n;
        counts.set(code, (counts.get(code) || 0) + n);
        countryNames.set(code, row.countryLabel);
        let ranges = countryRanges.get(code);
        if (!ranges) {
            ranges = [];
            countryRanges.set(code, ranges);
        }
        const last = ranges.length;
        if (last > 0 && ranges[last - 1] + 1 === start) {
            ranges[last - 1] = end;
        } else {
            ranges.push(start, end);
        }
    }
    const countries = Array.from(counts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, limit)
        .map(([code, count]) => ({ code, name: countryNames.get(code), count }));

    const delegated = (getRIRShares(0, TOTAL - 1) || []).filter((r) => r.name !== "Reserved");
    const delegatedTotal = delegated.reduce((sum, r) => sum + r.count, 0);
    const registries = delegated.concat([{ name: "Reserved", count: TOTAL - delegatedTotal }]);

    stats = {
        total: TOTAL,
        located,
        announced: announcedCount(),
        networks: topNetworks(limit),
        organisations: topOrganisations(limit),
        countries,
        registries,
        available: getStatusCounts()
            .map((c) => ({ name: c.name, available: c.available, reserved: c.reserved }))
            .sort((a, b) => b.available - a.available),
    };
    return stats;
}

export function getStats(): IStats {
    return stats || computeStats();
}

/** blocks of a country (ISO 3166-1 alpha-2), to highlight on the map */
export function getCountryBlocks(code: string, max: number = 20000) {
    const ranges = countryRanges.get((code || "").toUpperCase());
    if (!ranges) {
        return null;
    }
    let count = 0;
    for (let i = 0; i < ranges.length; i += 2) {
        count += ranges[i + 1] - ranges[i] + 1;
    }
    return Object.assign({
        code: code.toUpperCase(),
        name: countryNames.get(code.toUpperCase()),
        count,
        ranges: ranges.length / 2,
    }, toBlocks(ranges, max));
}

/** blocks still available in a registry's pool (all registries without one) */
export function getAvailableBlocks(rir: string, max: number = 20000) {
    const ranges = getStatusRanges(STATUS_AVAILABLE, rir || null);
    let count = 0;
    for (let i = 0; i < ranges.length; i += 2) {
        count += ranges[i + 1] - ranges[i] + 1;
    }
    return Object.assign({ name: rir || "All registries", count, ranges: ranges.length / 2 }, toBlocks(ranges, max));
}

/**
 * Countries matching a search: an ISO code ("FR") or words of the name
 * ("france", "united kingdom"), most addresses first.
 */
export function searchCountries(query: string, limit: number = 5): { code: string, name: string, count: number, exact: boolean }[] {
    const q = (query || "").trim().toLowerCase();
    if (q.length < 2) {
        return [];
    }
    const words = q.split(/\s+/);
    const found: { code: string, name: string, count: number, exact: boolean }[] = [];
    countryNames.forEach((name, code) => {
        const lower = name.toLowerCase();
        // the data says e.g. "United States of America", "Korea (the Republic of)"
        // "united kingdom": the beginning of a long name, from two words on
        const exact = code.toLowerCase() === q || lower === q || lower.replace(/ \(.*\)$/, "") === q
            || (words.length >= 2 && lower.indexOf(q + " ") === 0);
        if (exact || words.every((w) => lower.indexOf(w) >= 0)) {
            const ranges = countryRanges.get(code) || [];
            let count = 0;
            for (let i = 0; i < ranges.length; i += 2) {
                count += ranges[i + 1] - ranges[i] + 1;
            }
            found.push({ code, name, count, exact });
        }
    });
    return found.sort((a, b) => Number(b.exact) - Number(a.exact) || b.count - a.count).slice(0, limit);
}
