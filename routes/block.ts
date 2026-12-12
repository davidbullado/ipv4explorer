/*
 * GET information about a block of addresses.
 */
import express = require("express");
import { IPv4, withCurve } from "../ipv4/index";
import { getBlockInfo, getDisplayedBlock } from "../build-tiles/blockInfo";

const router: express.Router = express.Router();

const IP_PART = "(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)";
const IP_REG = new RegExp("^" + IP_PART + "\\." + IP_PART + "\\." + IP_PART + "\\." + IP_PART + "$");

function toInt(s: string, min: number, max: number): number {
    if (!/^[0-9]{1,5}$/.test(s)) {
        return null;
    }
    const n = Number(s);
    return n >= min && n <= max ? n : null;
}

// a given block, e.g. /range/10.0.0.0/8
router.get("/range/:ip/:prefix", (req: express.Request, res: express.Response) => {
    const prefix = toInt(req.params.prefix, 0, 32);
    if (!IP_REG.test(req.params.ip) || prefix === null) {
        return res.status(400).json({ error: "Expected an address and a prefix, e.g. 10.0.0.0/8" });
    }
    const size = Math.pow(2, 32 - prefix);
    const ip = IPv4.newIPv4FromString(req.params.ip).pVal;
    res.json(getBlockInfo(new IPv4(ip - (ip % size)), prefix));
});

// block drawn under the point (x, y) (coordinates at zoom 16) on a map at zoom z
router.get("/:x/:y/:z", (req: express.Request, res: express.Response) => {
    const x = toInt(req.params.x, 0, 0xFFFF);
    const y = toInt(req.params.y, 0, 0xFFFF);
    const z = toInt(req.params.z, 0, 16);
    if (x === null || y === null || z === null) {
        return res.status(400).json({ error: "Expected /block/x/y/zoom with x, y in 0..65535 and zoom in 0..16" });
    }
    // the block under a point depends on the layout of the map
    const block = withCurve(req.query.curve === "hilbert" ? "hilbert" : "z", () => getDisplayedBlock(x, y, z));
    if (!block) {
        return res.status(404).json({ error: "No block here" });
    }
    res.json(block);
});

export default router;
