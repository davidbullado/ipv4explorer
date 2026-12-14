import fs = require("fs");
import crypto = require("crypto");

/**
 * Date of each dataset loaded at startup (the app restarts after each daily
 * refresh), shown in the About panel and checked by /health.
 */
export interface IDataSource {
    name: string;
    /** release date (IP2Location) or download date (IANA, NRO), ISO 8601 */
    date: string;
    ageDays: number;
    /** older than expected: the daily refresh is failing */
    stale: boolean;
}

const SOURCES: { name: string, file: string, maxDays: number }[] = [
    // IP2Location LITE is released monthly; the CSV keeps the release date
    { name: "IP2Location LITE DB1", file: "./IP2LOCATION-LITE-DB1.CSV", maxDays: 45 },
    { name: "IP2Location LITE ASN", file: "./IP2LOCATION-LITE-ASN.CSV", maxDays: 45 },
    // downloaded daily
    { name: "IANA IPv4 Address Space", file: "./build-tiles/ipv4-address-space.csv", maxDays: 10 },
    { name: "NRO delegated statistics", file: "./nro-ipv4.txt", maxDays: 5 },
];

let loaded: { name: string, date: Date, maxDays: number }[] = [];

/** remember the date of the files, when they are loaded */
export function recordDataDates(): void {
    loaded = SOURCES.map((s) => ({
        name: s.name,
        date: fs.existsSync(s.file) ? fs.statSync(s.file).mtime : null,
        maxDays: s.maxDays,
    }));
}

export function getDataSources(now: Date = new Date()): IDataSource[] {
    return loaded.map((s) => {
        const ageDays = s.date ? Math.floor((now.getTime() - s.date.getTime()) / 86400000) : null;
        return {
            name: s.name,
            date: s.date ? s.date.toISOString() : null,
            ageDays,
            stale: ageDays === null || ageDays > s.maxDays,
        };
    });
}

/** "1 Dec 2026", or "unknown" */
export function formatDate(iso: string): string {
    if (!iso) {
        return "unknown";
    }
    const d = new Date(iso);
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return d.getUTCDate() + " " + months[d.getUTCMonth()] + " " + d.getUTCFullYear();
}

/**
 * Fingerprint of the data loaded: two servers with the same data (e.g. the
 * droplet and a second machine behind the same Cloudflare tunnel) get the
 * same tile version, whenever they downloaded it.
 */
export function dataFingerprint(): string {
    const hash = crypto.createHash("sha1");
    for (const s of SOURCES) {
        if (fs.existsSync(s.file)) {
            hash.update(fs.readFileSync(s.file));
        }
    }
    return hash.digest("hex");
}
