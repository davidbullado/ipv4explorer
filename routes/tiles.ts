/*
 * GET tiles listing.
 */


import express = require("express");
import fs = require("fs");
import path = require("path");
import crypto = require("crypto");
import { tileConstruct} from "../build-tiles/tilesvg";
import { IDataIP, ip2lite } from "../ip2lite";
import { IPv4, getIPFromXYZ, withCurve } from "../ipv4/index";

const router: express.Router = express.Router();


function buildTileSVG (x: number, y: number, z: number) {
    const myIP: IPv4 = getIPFromXYZ(x, y, z);

    let svgTileContent;

    let tile = tileConstruct( {x, y, z});

    svgTileContent = `<?xml version="1.0" standalone="no"?>
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" 
  "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">

<svg width="256px" height="256px" version="1.1"
     viewBox="0 0 256 256" preserveAspectRatio="none"
     xmlns="http://www.w3.org/2000/svg" shape-rendering="geometricPrecision">
  <defs>
  <style type="text/css">
    <![CDATA[
    text {
      font-family: "Open Sans",arial,x-locale-body,sans-serif;
    
    }
    line{
      stroke: black;
      stroke-width: 1;
    }
    circle{
      fill: black;
    }
    ]]>
  </style>
  ${tile.defs || ""}
  </defs>
  ${tile.svg}
</svg>
`;

    return svgTileContent;
}

/**
 * Version of the tiles: changes when the data or the drawing code changes.
 * The page asks for /tiles/z/x/y.svg?v=<version>; such a tile never changes,
 * so browsers and Cloudflare (which caches .svg files) can keep it.
 */
export function computeTileVersion(dataDates: string[]): string {
    const hash = crypto.createHash("sha1").update(dataDates.join(","));
    // the code drawing the tiles, and the names written on them
    for (const file of ["../build-tiles/tilesvg.js", "../build-tiles/flags.js", "./tiles.js",
                        "../ip2lite/ip2lite.js", "../ip2lite/countryNames.js"]) {
        const full = path.join(__dirname, file);
        if (fs.existsSync(full)) {
            hash.update(fs.readFileSync(full));
        }
    }
    return hash.digest("hex").slice(0, 12);
}

let tileVersion: string = "";
export function setTileVersion(version: string): void {
    tileVersion = version;
}

function sendTile(req: express.Request, res: express.Response, hilbert: boolean = false) {
    const z: number = /^[0-9]{1,2}$/.test(req.params.z) ? Number(req.params.z) : -1;
    const max: number = Math.pow(2, z);
    const x: number = /^[0-9]{1,5}$/.test(req.params.x) ? Number(req.params.x) : -1;
    const y: number = /^[0-9]{1,5}$/.test(req.params.y) ? Number(req.params.y) : -1;
    if (z < 0 || z > 16 || x < 0 || y < 0 || x >= max || y >= max) {
        return res.status(404).type("text").send("No such tile");
    }
    res.type("svg");
    if (tileVersion && req.query.v === tileVersion) {
        res.set("Cache-Control", "public, max-age=31536000, immutable");
    } else {
        // old or missing version: the content may change
        res.set("Cache-Control", "public, max-age=300");
    }
    res.send(withCurve(hilbert ? "hilbert" : "z", () => buildTileSVG(x, y, z)));
}

// Hilbert layout
router.get("/hilbert/:z/:x/:y.svg", (req, res) => sendTile(req, res, true));
// Z-order layout (the original one)
router.get("/:z/:x/:y.svg", (req, res) => sendTile(req, res));
router.get("/:z/:x/:y", (req, res) => sendTile(req, res));


export default router;
