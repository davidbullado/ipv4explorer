/*
 * Search networks (ASN) by number or name.
 */
import express = require("express");
import { searchASN, getASNBlocks, getNameBlocks } from "../ip2lite/asnIndex";

const router: express.Router = express.Router();

// /search/asn?q=google or ?q=AS15169
router.get("/asn", (req: express.Request, res: express.Response) => {
    const q = typeof req.query.q === "string" ? req.query.q.slice(0, 100) : "";
    res.json({ query: q, results: searchASN(q) });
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
