/*
 * GET tiles listing.
 */

import express = require("express");
import {getXYZTileInfo} from "../build-tiles/tilesvg";


const router: express.Router = express.Router();

function retrieveDetails (x: number, y: number, z: number) {
    return getXYZTileInfo({x, y, z});
}

// x and y are map points (0..65535), z a zoom level (0..16). Anything else is
// refused: /info/0/0/Infinity used to loop forever and freeze the server.
export function parseInfoParams(params: {x: string, y: string, z: string}): {x: number, y: number, z: number} {
    const z: number = /^[0-9]{1,2}$/.test(params.z) ? Number(params.z) : -1;
    const x: number = /^[0-9]{1,5}$/.test(params.x) ? Number(params.x) : -1;
    const y: number = /^[0-9]{1,5}$/.test(params.y) ? Number(params.y) : -1;
    if (z < 0 || z > 16 || x < 0 || y < 0 || x > 65535 || y > 65535) {
        return null;
    }
    const alpha = Math.pow(2, (2 + Math.floor(z / 2)));
    return {x: Math.floor((x / 65535) * alpha), y: Math.floor((y / 65535) * alpha), z};
}

router.get("/:x/:y/:z", (req: express.Request, res: express.Response) => {
    const p = parseInfoParams(req.params as any);
    if (!p) {
        return res.status(400).type("text").send("Expected /info/x/y/zoom with x, y in 0..65535 and zoom in 0..16");
    }
    res.type("text/javascript");
    res.send(retrieveDetails (p.x, p.y, p.z));
});

export default router;
