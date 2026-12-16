import { IPv4, getIPFromXYZ } from "../ipv4/index";
import { getCountriesRange, getASNsRange, filterOnIpWhois } from "./ipDetails";
import { isTileInfoMoreThanOne } from "./tilesvg";
import { getRIR, getRIRShares } from "../ip2lite/rir";

const MAX_ZOOM = 16;
// tileConstruct splits a heterogeneous tile into quarters, at most 3 levels deep
const MAX_SPLIT_DEPTH = 3;
const TOP_ITEMS = 8;

export interface IShare {
    name: string;
    share: number;   // 0..1, part of the block's addresses
    code?: string;   // ISO 3166-1 alpha-2 country code, for countries
}

export interface IBlockInfo {
    cidr: string;
    start: string;
    end: string;
    prefix: number;
    count: number;
    rir: string;
    registries: IShare[];
    designations: string[];
    countries: IShare[];
    countryTotal: number;
    asns: IShare[];
    asnTotal: number;
}

/**
 * Zoom level of the square drawn under (x, y) on a tile of zoom z, using the
 * same rule as tileConstruct: homogeneous tiles are drawn whole, others are
 * split into quarters (up to 3 levels).
 * x and y are absolute coordinates at zoom 16 (0..65535).
 */
export function getDisplayedBlockZoom(x: number, y: number, z: number): number {
    let d = z;
    for (let level = 0; level < MAX_SPLIT_DEPTH && d < MAX_ZOOM; level++) {
        const coord = { x: x >> (MAX_ZOOM - d), y: y >> (MAX_ZOOM - d), z: d };
        if (!isTileInfoMoreThanOne(coord)) {
            break;
        }
        d++;
    }
    return d;
}

/** Address count of each item in the ranges overlapping [start, end]. */
function shares<T extends { ipRangeStart: IPv4, ipRangeEnd: IPv4 }>(
        ranges: T[], start: number, end: number, item: (r: T) => { name: string, code?: string }): { list: IShare[], total: number } {
    const counts = new Map<string, IShare & { count: number }>();
    for (const r of ranges) {
        const overlap = Math.min(r.ipRangeEnd.pVal, end) - Math.max(r.ipRangeStart.pVal, start) + 1;
        if (overlap > 0) {
            const it = item(r);
            const entry = counts.get(it.name) || { ...it, share: 0, count: 0 };
            entry.count += overlap;
            counts.set(it.name, entry);
        }
    }
    const size = end - start + 1;
    const list: IShare[] = Array.from(counts.values())
        .sort((a, b) => b.count - a.count)
        .map(({ count, ...it }) => ({ ...it, share: count / size }));
    return { list: list.slice(0, TOP_ITEMS), total: list.length };
}

/** Everything we know about the block start/prefix. */
// Blocks of /8 and larger cover millions of ranges and take up to half a second
// to compute: there are only 511 of them, kept once computed. The data never
// changes while the server runs (new data restarts it).
const LARGE_PREFIX = 8;
const largeBlocks = new Map<string, IBlockInfo>();

export function getBlockInfo(start: IPv4, prefix: number): IBlockInfo {
    if (prefix > LARGE_PREFIX || start.pVal % Math.pow(2, 32 - prefix) !== 0) {
        return computeBlockInfo(start, prefix);
    }
    const key = start.pVal + "/" + prefix;
    let info = largeBlocks.get(key);
    if (!info) {
        info = computeBlockInfo(start, prefix);
        largeBlocks.set(key, info);
    }
    return info;
}

function computeBlockInfo(start: IPv4, prefix: number): IBlockInfo {
    const end: IPv4 = start.getLastIPMask(prefix);
    const s = start.pVal;
    const e = end.pVal;

    const designations = Array.from(new Set(filterOnIpWhois(start, end).map((w) => w.designation)));
    const registries = (getRIRShares(s, e) || []).map((r) => ({ name: r.name, share: r.count / (e - s + 1) }));
    const countries = shares(getCountriesRange(s, e), s, e,
        (r) => r.countryCode === "-" ? { name: "Unknown" }
            : { name: r.countryLabel + " (" + r.countryCode + ")", code: r.countryCode });
    const asns = shares(getASNsRange(s, e), s, e,
        (r) => ({ name: r.ASNName === "-" ? "No network announced" : r.ASNName }));

    return {
        cidr: start.toString() + "/" + prefix,
        start: start.toString(),
        end: end.toString(),
        prefix,
        count: e - s + 1,
        rir: getRIR(s, e),
        registries,
        designations,
        countries: countries.list,
        countryTotal: countries.total,
        asns: asns.list,
        asnTotal: asns.total,
    };
}

/** The block drawn under (x, y) at zoom z (x, y at zoom 16). */
export function getDisplayedBlock(x: number, y: number, z: number): IBlockInfo {
    const d = getDisplayedBlockZoom(x, y, z);
    const start: IPv4 = getIPFromXYZ(x >> (MAX_ZOOM - d), y >> (MAX_ZOOM - d), d);
    if (!start) {
        return null;
    }
    return getBlockInfo(start, d * 2);
}
