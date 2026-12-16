/*
 * robots.txt and sitemap.xml, for search engines.
 */
import express = require("express");
import { getStats } from "../ip2lite/stats";
import { getDataSources } from "../ip2lite/dataInfo";
import { selectionPath } from "./index";

const router: express.Router = express.Router();

// the map tiles and the data endpoints are for the page itself, not for crawlers
router.get("/robots.txt", (req: express.Request, res: express.Response) => {
    res.type("text").send([
        "User-agent: *",
        "Allow: /",
        "Disallow: /tiles/",
        "Disallow: /block/",
        "Disallow: /search/",
        "Disallow: /whois/",
        "Disallow: /nslookup/",
        "Disallow: /info/",
        "Disallow: /ip",
        "Disallow: /health",
        "",
        `Sitemap: ${res.locals.siteUrl}/sitemap.xml`,
        "",
    ].join("\n"));
});

// where to report a security issue (RFC 9116). Expires is required: it is
// always half a year ahead, since the contact does not change.
export function securityTxt(siteUrl: string, now: Date = new Date()): string {
    const expires = new Date(now.getTime() + 182 * 24 * 3600 * 1000);
    expires.setUTCHours(0, 0, 0, 0);
    return [
        // in two parts: the address is not in clear in the source code
        "Contact: mailto:" + "security" + "@" + "ipv4.dev.sarl",
        "Expires: " + expires.toISOString().replace(".000Z", "Z"),
        "Preferred-Languages: en, fr",
        `Canonical: ${siteUrl}/.well-known/security.txt`,
        "",
    ].join("\n");
}

router.get("/.well-known/security.txt", (req: express.Request, res: express.Response) => {
    res.set("Cache-Control", "public, max-age=86400");
    res.type("text").send(securityTxt(res.locals.siteUrl));
});
// the older location, still looked up
router.get("/security.txt", (req: express.Request, res: express.Response) => {
    res.redirect(301, "/.well-known/security.txt");
});

// well-known addresses people look up
const FAMOUS = ["8.8.8.8", "1.1.1.1", "9.9.9.9", "208.67.222.222", "4.2.2.2", "8.8.4.4", "1.0.0.1"];

function escapeXml(s: string): string {
    return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** every page worth indexing: home, each /8, the largest networks and countries, free space */
export function sitemapPaths(): string[] {
    const paths: string[] = ["/"];
    for (let i = 0; i < 256; i++) {
        paths.push(selectionPath(`${i}.0.0.0/8`));
    }
    const stats = getStats();
    stats.organisations.forEach((o) => paths.push(selectionPath(o.networks > 1 ? "name:" + o.name : "")));
    stats.networks.forEach((n) => paths.push(selectionPath("AS" + n.asn)));
    stats.countries.forEach((c) => paths.push(selectionPath("country:" + c.code)));
    (stats.available || []).filter((a) => a.available > 0).forEach((a) => paths.push(selectionPath("available:" + a.name)));
    FAMOUS.forEach((ip) => paths.push(selectionPath(ip)));
    // no duplicates, no empty selection (a single-network organisation is its AS page)
    return paths.filter((p, i) => !/@ip=&/.test(p) && paths.indexOf(p) === i);
}

router.get("/sitemap.xml", (req: express.Request, res: express.Response) => {
    const dates = getDataSources().map((s) => s.date).filter((d) => d).sort();
    const lastmod = dates.length ? dates[dates.length - 1].slice(0, 10) : null;
    const urls = sitemapPaths().map((p) => "  <url><loc>" + escapeXml(res.locals.siteUrl + p) + "</loc>"
        + (lastmod ? `<lastmod>${lastmod}</lastmod>` : "") + "</url>");
    res.set("Cache-Control", "public, max-age=3600");
    res.type("application/xml").send('<?xml version="1.0" encoding="UTF-8"?>\n'
        + '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + urls.join("\n") + "\n</urlset>\n");
});

export default router;
