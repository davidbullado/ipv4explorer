/**
 * Index of the networks (ASN) of IP2Location LITE ASN: search by number or by
 * name, and the blocks of addresses of a network, to highlight them on the map.
 */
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
    /** CIDR blocks [first address, prefix length], in address order */
    blocks: [number, number][];
    /** more blocks than returned */
    truncated: boolean;
    /** the largest blocks, as "a.b.c.d/n" */
    largest: string[];
}

let index = new Map<number, IASNEntry>();
let entries: IASNEntry[] = [];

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
}

function summary(e: IASNEntry): IASNSummary {
    return { asn: e.asn, name: e.name, count: e.count, ranges: e.ranges.length / 2 };
}

/** "15169", "AS15169" or part of a name ("google"), largest networks first */
export function searchASN(query: string, limit: number = 20): IASNSummary[] {
    const q = (query || "").trim();
    const num = /^(?:AS)?\s*([0-9]{1,10})$/i.exec(q);
    if (num) {
        const e = index.get(Number(num[1]));
        return e ? [summary(e)] : [];
    }
    const words = q.toLowerCase().split(/\s+/).filter((w) => w.length > 0);
    if (words.length === 0 || q.length < 2) {
        return [];
    }
    const found: IASNSummary[] = [];
    for (const e of entries) {
        const name = e.name.toLowerCase();
        if (words.every((w) => name.indexOf(w) >= 0)) {
            found.push(summary(e));
            if (found.length >= limit) {
                break;
            }
        }
    }
    return found;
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

export function getASNBlocks(asn: number, max: number = 20000): IASNBlocks {
    const e = index.get(asn);
    if (!e) {
        return null;
    }
    const blocks: [number, number][] = [];
    let truncated = false;
    for (let i = 0; i < e.ranges.length; i += 2) {
        for (const b of rangeToCidrs(e.ranges[i], e.ranges[i + 1])) {
            if (blocks.length >= max) {
                truncated = true;
                break;
            }
            blocks.push(b);
        }
        if (truncated) {
            break;
        }
    }
    const largest = blocks.slice()
        .sort((a, b) => a[1] - b[1] || a[0] - b[0])
        .slice(0, 8)
        .map((b) => toIP(b[0]) + "/" + b[1]);
    return Object.assign(summary(e), { blocks, truncated, largest });
}
