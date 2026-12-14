/**
 * Index of the networks (ASN) of IP2Location LITE ASN: search by number or by
 * name, and the blocks of addresses of a network, to highlight them on the map.
 */
import { getRIR } from "./rir";

// registry of a block, as a small number in the blocks sent to the page
const RIR_INDEX: { [rir: string]: number } = { ARIN: 1, RIPE: 2, APNIC: 3, LACNIC: 4, AFRINIC: 5 };

export interface IASNRow {
    start: number;
    end: number;
    asn: string;
    name: string;
}

interface IASNEntry {
    asn: number;
    name: string;
    count: number;
    /** start, end, start, end...: one flat array, far fewer objects in memory */
    ranges: number[];
}

export interface IASNSummary {
    asn: number;
    name: string;
    /** number of addresses */
    count: number;
    /** number of ranges in the data */
    ranges: number;
}

export interface IASNBlocks extends IASNSummary {
    /** CIDR blocks [first address, prefix length, registry], in address order */
    blocks: number[][];
    /** more blocks than returned */
    truncated: boolean;
    /** the largest blocks, as "a.b.c.d/n" */
    largest: string[];
}

/** networks sharing a name (e.g. the 167 ASNs of the US Department of Defense) */
export interface IASNGroup {
    name: string;
    /** their numbers, largest network first */
    asns: number[];
    count: number;
    ranges: number;
}

export interface INameBlocks {
    name: string;
    /** each network of this name, largest first */
    networks: { asn: number, count: number }[];
    count: number;
    ranges: number;
    blocks: number[][];
    truncated: boolean;
    largest: string[];
}

let index = new Map<number, IASNEntry>();
let entries: IASNEntry[] = [];
// lower-case name -> its networks, largest first
let byName = new Map<string, IASNEntry[]>();

function nameKey(name: string): string {
    return name.trim().toLowerCase();
}

export function buildASNIndex(rows: Iterable<IASNRow>): void {
    index = new Map();
    for (const row of rows) {
        if (!/^[0-9]{1,10}$/.test(row.asn)) {
            continue;  // "-": no network
        }
        const asn = Number(row.asn);
        let entry = index.get(asn);
        if (!entry) {
            entry = { asn, name: row.name, count: 0, ranges: [] };
            index.set(asn, entry);
        }
        entry.count += row.end - row.start + 1;
        const n = entry.ranges.length;
        if (n > 0 && entry.ranges[n - 1] + 1 === row.start) {
            entry.ranges[n - 1] = row.end;  // contiguous: merge
        } else {
            entry.ranges.push(row.start, row.end);
        }
    }
    // largest networks first in search results
    entries = Array.from(index.values()).sort((a, b) => b.count - a.count);
    byName = new Map();
    for (const e of entries) {
        const key = nameKey(e.name);
        const list = byName.get(key);
        if (list) {
            list.push(e);
        } else {
            byName.set(key, [e]);
        }
    }
}

function summary(e: IASNEntry): IASNSummary {
    return { asn: e.asn, name: e.name, count: e.count, ranges: e.ranges.length / 2 };
}

function group(list: IASNEntry[]): IASNGroup {
    return {
        name: list[0].name,
        asns: list.map((e) => e.asn),
        count: list.reduce((sum, e) => sum + e.count, 0),
        ranges: list.reduce((sum, e) => sum + e.ranges.length / 2, 0),
    };
}

/**
 * "15169", "AS15169" or part of a name ("google"). Networks with the same name
 * are grouped; the largest groups (in addresses) come first.
 */
export function searchASN(query: string, limit: number = 20): IASNGroup[] {
    const q = (query || "").trim();
    const num = /^(?:AS)?\s*([0-9]{1,10})$/i.exec(q);
    if (num) {
        const e = index.get(Number(num[1]));
        return e ? [group([e])] : [];
    }
    const words = q.toLowerCase().split(/\s+/).filter((w) => w.length > 0);
    if (words.length === 0 || q.length < 2) {
        return [];
    }
    const found: IASNGroup[] = [];
    byName.forEach((list, key) => {
        if (words.every((w) => key.indexOf(w) >= 0)) {
            found.push(group(list));
        }
    });
    return found.sort((a, b) => b.count - a.count).slice(0, limit);
}

function toIP(n: number): string {
    return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join(".");
}

/** split [start, end] into the largest aligned CIDR blocks */
export function rangeToCidrs(start: number, end: number): [number, number][] {
    const blocks: [number, number][] = [];
    while (start <= end) {
        let size = 1;
        let prefix = 32;
        // grow while the block stays aligned and inside the range
        while (prefix > 0 && start % (size * 2) === 0 && start + size * 2 - 1 <= end) {
            size *= 2;
            prefix--;
        }
        blocks.push([start, prefix]);
        start += size;
    }
    return blocks;
}

/** CIDR blocks of flat sorted ranges, at most max of them */
/**
 * Blocks [first address, prefix, registry] (registry: 0 unknown or IANA,
 * 1 ARIN, 2 RIPE, 3 APNIC, 4 LACNIC, 5 AFRINIC): the page colors a block
 * smaller than a map tile itself, since the tile shows the majority registry.
 */
export function toBlocks(ranges: number[], max: number): { blocks: number[][], truncated: boolean, largest: string[] } {
    let blocks: [number, number][] = [];
    for (let i = 0; i < ranges.length; i += 2) {
        for (const b of rangeToCidrs(ranges[i], ranges[i + 1])) {
            blocks.push(b);
        }
    }
    const bySize = blocks.slice().sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    const largest = bySize.slice(0, 8).map((b) => toIP(b[0]) + "/" + b[1]);
    // too many: keep the largest ones (the smallest are not visible anyway
    // at the zoom where the whole set fits), back in address order
    const truncated = blocks.length > max;
    if (truncated) {
        blocks = bySize.slice(0, max).sort((a, b) => a[0] - b[0]);
    }
    const withRIR = blocks.map(([start, prefix]) => {
        const rir = getRIR(start, start + Math.pow(2, 32 - prefix) - 1);
        return [start, prefix, RIR_INDEX[rir] || 0];
    });
    return { blocks: withRIR, truncated, largest };
}

/** every network with this exact name (case does not matter), merged */
export function getNameBlocks(name: string, max: number = 20000): INameBlocks {
    const list = byName.get(nameKey(name || ""));
    if (!list) {
        return null;
    }
    // all their ranges, in address order, contiguous ones merged
    const pairs: [number, number][] = [];
    for (const e of list) {
        for (let i = 0; i < e.ranges.length; i += 2) {
            pairs.push([e.ranges[i], e.ranges[i + 1]]);
        }
    }
    pairs.sort((a, b) => a[0] - b[0]);
    const ranges: number[] = [];
    for (const [start, end] of pairs) {
        const n = ranges.length;
        if (n > 0 && ranges[n - 1] + 1 >= start) {
            ranges[n - 1] = Math.max(ranges[n - 1], end);
        } else {
            ranges.push(start, end);
        }
    }
    const g = group(list);
    return Object.assign({
        name: g.name,
        networks: list.map((e) => ({ asn: e.asn, count: e.count })),
        count: g.count,
        ranges: ranges.length / 2,
    }, toBlocks(ranges, max));
}

export function getASNBlocks(asn: number, max: number = 20000): IASNBlocks {
    const e = index.get(asn);
    if (!e) {
        return null;
    }
    return Object.assign(summary(e), toBlocks(e.ranges, max));
}

/** the largest networks, by number of addresses */
export function topNetworks(limit: number = 20): { asn: number, name: string, count: number }[] {
    return entries.slice(0, limit).map((e) => ({ asn: e.asn, name: e.name, count: e.count }));
}

/** the largest organisations: every network sharing a name, together */
export function topOrganisations(limit: number = 20): { name: string, networks: number, count: number }[] {
    const groups: IASNGroup[] = [];
    byName.forEach((list) => groups.push(group(list)));
    return groups.sort((a, b) => b.count - a.count).slice(0, limit)
        .map((g) => ({ name: g.name, networks: g.asns.length, count: g.count }));
}

/** addresses announced by a network (ASN) */
export function announcedCount(): number {
    return entries.reduce((sum, e) => sum + e.count, 0);
}
