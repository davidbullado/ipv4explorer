import fs = require("fs");
import path = require("path");

/**
 * Country flags (flag-icons, MIT) as data URIs, to embed in the SVG tiles:
 * a tile is displayed as an image, so it cannot load external files.
 */
const FLAGS_DIR = path.join(path.dirname(require.resolve("flag-icons/package.json")), "flags", "4x3");
const cache = new Map<string, string>();

/**
 * Text data URI: smaller than base64 once compressed (Cloudflare compresses
 * the tiles). Quotes, <, >, &, # and % are encoded, so it is also safe inside
 * an XML attribute.
 */
function toDataUri(svg: string): string {
    return "data:image/svg+xml," + svg
        .replace(/"/g, "'")
        .replace(/\s+/g, " ")
        .replace(/%/g, "%25")
        .replace(/#/g, "%23")
        .replace(/</g, "%3C")
        .replace(/>/g, "%3E")
        .replace(/&/g, "%26");
}

/** data:image/svg+xml URI of a country flag (ISO 3166-1 alpha-2), or null */
export function getFlagDataUri(countryCode: string): string {
    if (!countryCode || !/^[A-Za-z]{2}$/.test(countryCode)) {
        return null;
    }
    const code = countryCode.toLowerCase();
    if (!cache.has(code)) {
        const file = path.join(FLAGS_DIR, code + ".svg");
        cache.set(code, fs.existsSync(file) ? toDataUri(fs.readFileSync(file, "utf8")) : null);
    }
    return cache.get(code);
}
