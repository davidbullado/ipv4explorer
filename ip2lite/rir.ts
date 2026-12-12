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
}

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
    const rows: { start: number, end: number, code: number }[] = [];
    for (const line of content.split("\n")) {
        const f = line.split("|");
        if (f[2] !== "ipv4" || f[3] === "*" || !(f[0] in RIR_CODES)) {
            continue;
        }
        const start = ipToInt(f[3]);
        rows.push({ start, end: start + Number(f[4]) - 1, code: RIR_CODES[f[0]] });
    }
    rows.sort((a, b) => a.start - b.start);

    const t: IRIRTable = {
        start: new Uint32Array(rows.length),
        end: new Uint32Array(rows.length),
        code: new Uint8Array(rows.length),
    };
    rows.forEach((r, i) => {
        t.start[i] = r.start;
        t.end[i] = r.end;
        t.code[i] = r.code;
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
    if (!table || table.start.length === 0) {
        return null;
    }
    // first range ending at or after ipStart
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
    const count = new Array(RIR_NAMES.length).fill(0);
    for (let i = lo; i < table.start.length && table.start[i] <= ipEnd; i++) {
        count[table.code[i]] += Math.min(table.end[i], ipEnd) - Math.max(table.start[i], ipStart) + 1;
    }
    let best = 0;
    for (let c = 1; c < count.length; c++) {
        if (count[c] > count[best]) {
            best = c;
        }
    }
    return count[best] > 0 ? RIR_NAMES[best] : null;
}

export function getRIRWhoisHost(rir: string): string {
    return RIR_WHOIS_HOSTS[rir] || null;
}
