/*
 * Search networks (ASN) by number or name.
 */
import express = require("express");
import { searchASN, getASNBlocks, getNameBlocks } from "../ip2lite/asnIndex";
import { getStats, getCountryBlocks, getAvailableBlocks, searchCountries } from "../ip2lite/stats";

const router: express.Router = express.Router();

// /search/asn?q=google or ?q=AS15169
router.get("/asn", (req: express.Request, res: express.Response) => {
    const q = typeof req.query.q === "string" ? req.query.q.slice(0, 100) : "";
    res.json({ query: q, results: searchASN(q), countries: /^(AS)?[0-9 ]+$/i.test(q) ? [] : searchCountries(q) });
});

// /search/name?n=...: blocks of every network with this exact name
router.get("/name", (req: express.Request, res: express.Response) => {
    const name = typeof req.query.n === "string" ? req.query.n.slice(0, 200) : "";
    const blocks = name ? getNameBlocks(name) : null;
    if (!blocks) {
        return res.status(404).json({ error: "Unknown network name" });
    }
    res.json(blocks);
});

// /search/stats: rankings of the Statistics panel
router.get("/stats", (req: express.Request, res: express.Response) => {
    res.set("Cache-Control", "public, max-age=3600");
    res.json(getStats());
});

// /search/country/FR: blocks of this country
router.get("/country/:code", (req: express.Request, res: express.Response) => {
    if (!/^[A-Za-z]{2}$/.test(req.params.code)) {
        return res.status(400).json({ error: "Expected a two-letter country code, e.g. /search/country/FR" });
    }
    const blocks = getCountryBlocks(req.params.code);
    if (!blocks) {
        return res.status(404).json({ error: "Unknown country" });
    }
    res.json(blocks);
});

// /search/available?rir=APNIC: blocks still free in a registry's pool (all without rir)
router.get("/available", (req: express.Request, res: express.Response) => {
    const rir = typeof req.query.rir === "string" ? req.query.rir : "";
    if (rir && ["ARIN", "RIPE", "APNIC", "LACNIC", "AFRINIC", "IANA"].indexOf(rir) < 0) {
        return res.status(400).json({ error: "Unknown registry" });
    }
    res.json(getAvailableBlocks(rir));
});

// /search/asn/15169: blocks of this network
router.get("/asn/:asn", (req: express.Request, res: express.Response) => {
    if (!/^[0-9]{1,10}$/.test(req.params.asn)) {
        return res.status(400).json({ error: "Expected an ASN number, e.g. /search/asn/15169" });
    }
    const blocks = getASNBlocks(Number(req.params.asn));
    if (!blocks) {
        return res.status(404).json({ error: "Unknown network" });
    }
    res.json(blocks);
});

export default router;
