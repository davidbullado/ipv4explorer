import fs = require("fs");

/**
 * Regional Internet Registry of each IPv4 range, from the NRO delegated stats
 * (https://ftp.ripe.net/pub/stats/ripencc/nro-stats/latest/nro-delegated-stats).
 * Unlike the IANA /8 table, it follows transfers between registries.
 */

// index 0 = IANA (reserved, multicast, private...): displayed as no registry
const RIR_NAMES = ["", "ARIN", "RIPE", "APNIC", "LACNIC", "AFRINIC"];
const RIR_CODES: { [registry: string]: number } = {
    iana: 0, arin: 1, ripencc: 2, apnic: 3, lacnic: 4, afrinic: 5,
};
const RIR_WHOIS_HOSTS: { [rir: string]: string } = {
    ARIN: "whois.arin.net",
    RIPE: "whois.ripe.net",
    APNIC: "whois.apnic.net",
    LACNIC: "whois.lacnic.net",
    AFRINIC: "whois.afrinic.net",
};

interface IRIRTable {
    start: Uint32Array;
    end: Uint32Array;
    code: Uint8Array;
    /** STATUS_* of each range */
    status: Uint8Array;
}

// status of a range in the NRO stats: given to an organisation, still free in
// the registry's pool, or kept aside (returned space in quarantine, IETF use...)
export const STATUS_DELEGATED = 0;
export const STATUS_AVAILABLE = 1;
export const STATUS_RESERVED = 2;
const STATUS_CODES: { [status: string]: number } = { available: STATUS_AVAILABLE, reserved: STATUS_RESERVED };

let table: IRIRTable = null;

function ipToInt(ip: string): number {
    const b = ip.split(".");
    return ((+b[0] * 256 + +b[1]) * 256 + +b[2]) * 256 + +b[3];
}

/**
 * Parse NRO delegated stats lines (registry|cc|type|start|value|date|status|...).
 * Only ipv4 lines are used.
 */
export function parseRIR(content: string): IRIRTable {
    const rows: { start: number, end: number, code: number, status: number }[] = [];
    for (const line of content.split("\n")) {
        const f = line.split("|");
        if (f[2] !== "ipv4" || f[3] === "*" || !(f[0] in RIR_CODES)) {
            continue;
        }
        const start = ipToInt(f[3]);
        rows.push({ start, end: start + Number(f[4]) - 1, code: RIR_CODES[f[0]],
            status: STATUS_CODES[f[6]] || STATUS_DELEGATED });
    }
    rows.sort((a, b) => a.start - b.start);

    const t: IRIRTable = {
        start: new Uint32Array(rows.length),
        end: new Uint32Array(rows.length),
        code: new Uint8Array(rows.length),
        status: new Uint8Array(rows.length),
    };
    rows.forEach((r, i) => {
        t.start[i] = r.start;
        t.end[i] = r.end;
        t.code[i] = r.code;
        t.status[i] = r.status;
    });
    return t;
}

export function setRIRTable(t: IRIRTable) {
    table = t;
}

/** Load the RIR table, returns false if the file is missing. */
export function loadRIR(file: string): boolean {
    if (!fs.existsSync(file)) {
        console.warn("RIR file not found: " + file + " (falling back to the IANA /8 table)");
        table = null;
        return false;
    }
    table = parseRIR(fs.readFileSync(file).toString());
    console.log("Parse RIR delegations ok: " + table.start.length);
    return true;
}

/**
 * Registry managing the most addresses between ipStart and ipEnd (inclusive).
 * Returns null when no RIR table is loaded, "" for IANA (reserved) space.
 */
export function getRIR(ipStart: number, ipEnd: number): string {
    const shares = getRIRShares(ipStart, ipEnd);
    if (!shares || shares.length === 0) {
        return null;
    }
    // ties keep the registry order (sort is stable)
    return shares[0].name === "Reserved" ? "" : shares[0].name;
}

/**
 * Share of each registry between ipStart and ipEnd (inclusive), largest first.
 * Returns null when no RIR table is loaded. IANA space is named "Reserved".
 */
export function getRIRShares(ipStart: number, ipEnd: number): { name: string, count: number }[] {
    if (!table || table.start.length === 0) {
        return null;
    }
    let lo = 0;
    let hi = table.end.length - 1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (table.end[mid] < ipStart) {
            lo = mid + 1;
        } else {
            hi = mid - 1;
        }
    }
    // first range ending at or after ipStart, then every range overlapping the block
    const count = new Array(RIR_NAMES.length).fill(0);
    for (let i = lo; i < table.start.length && table.start[i] <= ipEnd; i++) {
        count[table.code[i]] += Math.min(table.end[i], ipEnd) - Math.max(table.start[i], ipStart) + 1;
    }
    return count
        .map((c, code) => ({ name: RIR_NAMES[code] || "Reserved", count: c }))
        .filter((r) => r.count > 0)
        .sort((a, b) => b.count - a.count);
}

export function getRIRWhoisHost(rir: string): string {
    return RIR_WHOIS_HOSTS[rir] || null;
}

/**
 * Addresses of each registry by status: still available in its pool, kept
 * aside (reserved), given out. IANA is named "IANA" here.
 */
export function getStatusCounts(): { name: string, available: number, reserved: number, delegated: number }[] {
    if (!table) {
        return [];
    }
    const counts = RIR_NAMES.map((n, code) => ({ name: code === 0 ? "IANA" : n, available: 0, reserved: 0, delegated: 0 }));
    for (let i = 0; i < table.start.length; i++) {
        const n = table.end[i] - table.start[i] + 1;
        const c = counts[table.code[i]];
        if (table.status[i] === STATUS_AVAILABLE) {
            c.available += n;
        } else if (table.status[i] === STATUS_RESERVED) {
            c.reserved += n;
        } else {
            c.delegated += n;
        }
    }
    return counts;
}

/**
 * Ranges with a status, of one registry ("APNIC"...) or all ("" or null), flat
 * (start, end, start, end...) in address order, contiguous ones merged.
 */
export function getStatusRanges(status: number, rir: string): number[] {
    const ranges: number[] = [];
    if (!table) {
        return ranges;
    }
    const code = rir ? RIR_NAMES.indexOf(rir) : -1;
    for (let i = 0; i < table.start.length; i++) {
        if (table.status[i] !== status || (code >= 0 && table.code[i] !== code) || (rir === "IANA" && table.code[i] !== 0)) {
            continue;
        }
        const n = ranges.length;
        if (n > 0 && ranges[n - 1] + 1 === table.start[i]) {
            ranges[n - 1] = table.end[i];
        } else {
            ranges.push(table.start[i], table.end[i]);
        }
    }
    return ranges;
}
