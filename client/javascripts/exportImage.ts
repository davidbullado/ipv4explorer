/**
 * Export a search as an image: the whole IPv4 map at one zoom level, the
 * highlighted blocks in their colors and the rest grayed out, as on screen,
 * with a title (what was searched, how many addresses) and the credits that
 * the IP2Location LITE license asks for. Everything is drawn in the browser,
 * from the same tiles as the map (cached by Cloudflare).
 */

/** a block on the map, in map points (the whole map is 65536 x 65536) */
export interface IRect {
    x: number;
    y: number;
    w: number;
    h: number;
}

export interface IExport {
    label: string;
    count: number;
    ranges: number;
    // [start, prefix, registry]
    blocks: number[][];
    rect: (start: number, prefix: number) => IRect;
    hilbert: boolean;
    // as in the tile URLs (already encoded)
    tileVersion: string;
    dataDate: string;
}

// zoom 3: 8 x 8 tiles, a map of 2048 x 2048 pixels
const ZOOM: number = 3;
const TILES: number = Math.pow(2, ZOOM);
const MAP: number = 256 * TILES;
const SCALE: number = MAP / 65536;
const HEADER: number = 190;
const FOOTER: number = 96;
const MARGIN: number = 48;
const BG: string = "#10141b";
const FONT: string = "system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
// same colors as the map: unknown or IANA, ARIN, RIPE, APNIC, LACNIC, AFRINIC
const COLORS: string[] = ["#e1e0d9", "#eda100", "#6250d6", "#e34948", "#008300", "#1baf7a"];
const LEGEND: [string, string][] = [["ARIN", COLORS[1]], ["RIPE NCC", COLORS[2]], ["APNIC", COLORS[3]],
    ["LACNIC", COLORS[4]], ["AFRINIC", COLORS[5]]];

/** share of the whole IPv4 space (2^32 addresses): "4.66%", "0.052%" */
export function ipv4Share(count: number): string {
    const p: number = count / 4294967296 * 100;
    if (p >= 1) {
        return p.toFixed(2) + "%";
    }
    return p >= 0.001 ? p.toPrecision(2) + "%" : "less than 0.001%";
}

function loadTile(url: string, done: (img: HTMLImageElement) => void, fail: () => void) {
    const img = new Image();
    img.onload = () => done(img);
    img.onerror = fail;
    img.src = url;
}

/** shorten the text with "..." until it fits */
function fit(ctx: CanvasRenderingContext2D, text: string, width: number): string {
    if (ctx.measureText(text).width <= width) {
        return text;
    }
    while (text.length > 1 && ctx.measureText(text + "...").width > width) {
        text = text.slice(0, -1);
    }
    return text + "...";
}

function drawMap(ctx: CanvasRenderingContext2D, e: IExport, top: number) {
    const left: number = MARGIN;
    // the rest of the map, grayed and dimmed: the whole map minus the blocks
    ctx.beginPath();
    ctx.rect(left, top, MAP, MAP);
    for (const [start, prefix] of e.blocks) {
        const r = e.rect(start, prefix);
        ctx.rect(left + r.x * SCALE, top + r.y * SCALE, r.w * SCALE, r.h * SCALE);
    }
    ctx.save();
    ctx.globalCompositeOperation = "saturation";
    ctx.fillStyle = "#808080";
    ctx.fill("evenodd");
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = "rgba(16, 20, 27, 0.5)";
    ctx.fill("evenodd");
    ctx.restore();

    // the blocks: a tile or more keeps the tile (and its label), smaller ones
    // take their own registry's color, the tiniest become dots
    const dots: number[][] = [];
    ctx.strokeStyle = "#ffffff";
    for (const [start, prefix, rir] of e.blocks) {
        const r = e.rect(start, prefix);
        const x = left + r.x * SCALE;
        const y = top + r.y * SCALE;
        const w = r.w * SCALE;
        const h = r.h * SCALE;
        const color: string = COLORS[rir] || COLORS[0];
        if (Math.min(w, h) < 5) {
            dots.push([x + w / 2, y + h / 2, rir]);
        } else if (Math.min(w, h) < 256) {
            ctx.fillStyle = color;
            ctx.fillRect(x, y, w, h);
            ctx.lineWidth = 1.5;
            ctx.strokeRect(x, y, w, h);
        } else {
            ctx.lineWidth = 3;
            ctx.strokeRect(x, y, w, h);
        }
    }
    ctx.lineWidth = 2;
    for (const [x, y, rir] of dots) {
        ctx.beginPath();
        ctx.arc(x, y, 5, 0, 2 * Math.PI);
        ctx.fillStyle = COLORS[rir] || COLORS[0];
        ctx.fill();
        ctx.stroke();
    }
}

function drawText(ctx: CanvasRenderingContext2D, e: IExport, width: number, height: number) {
    const right: number = width - MARGIN;
    ctx.textBaseline = "alphabetic";

    // title: what was searched, then how many addresses
    ctx.fillStyle = "#ffffff";
    ctx.font = `700 60px ${FONT}`;
    ctx.textAlign = "left";
    ctx.fillText(fit(ctx, e.label, right - MARGIN), MARGIN, 92);
    ctx.font = `400 34px ${FONT}`;
    ctx.fillStyle = "#c9ced6";
    const ranges: string = e.ranges.toLocaleString("en-US") + (e.ranges === 1 ? " range" : " ranges");
    const count: string = e.count.toLocaleString("en-US") + (e.count === 1 ? " IPv4 address" : " IPv4 addresses");
    ctx.fillText(`${count} in ${ranges}, ${ipv4Share(e.count)} of the IPv4 space`, MARGIN, 148);

    // registry colors, at the right of the second line
    ctx.font = `400 26px ${FONT}`;
    let x: number = right;
    for (let i = LEGEND.length - 1; i >= 0; i--) {
        const [name, color] = LEGEND[i];
        x -= ctx.measureText(name).width;
        ctx.fillStyle = "#c9ced6";
        ctx.fillText(name, x, 146);
        x -= 30;
        ctx.fillStyle = color;
        ctx.fillRect(x, 124, 22, 22);
        x -= 26;
    }

    // footer: the site, the layout, and the credits
    const y: number = height - 38;
    ctx.font = `600 28px ${FONT}`;
    ctx.fillStyle = "#ffffff";
    ctx.fillText("ipv4.dev.sarl", MARGIN, y);
    const site: number = ctx.measureText("ipv4.dev.sarl").width;
    ctx.font = `400 24px ${FONT}`;
    ctx.fillStyle = "#9aa3ae";
    ctx.fillText(e.hilbert ? "  ·  Hilbert layout" : "  ·  Z-order layout", MARGIN + site, y);
    ctx.textAlign = "right";
    ctx.fillText(`Data: IP2Location LITE (CC BY-SA 4.0), NRO, IANA · ${e.dataDate}`, right, y);
}

function fileName(label: string): string {
    const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
    return `ipv4-explorer-${slug || "search"}.png`;
}

function download(canvas: HTMLCanvasElement, name: string, done: (error?: string) => void) {
    try {
        canvas.toBlob((blob: Blob) => {
            if (!blob) {
                done("The browser could not create the image.");
                return;
            }
            const url: string = URL.createObjectURL(blob);
            const a: HTMLAnchorElement = document.createElement("a");
            a.href = url;
            a.download = name;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            window.setTimeout(() => URL.revokeObjectURL(url), 60000);
            done();
        }, "image/png");
    } catch (err) {
        // a browser that refuses to export a canvas where SVG images were drawn
        done("This browser does not allow exporting the map as an image.");
    }
}

/** draw the image and download it; done() gets an error message, if any */
export function exportImage(e: IExport, done: (error?: string) => void) {
    const width: number = MAP + 2 * MARGIN;
    const height: number = HEADER + MAP + FOOTER;
    const canvas: HTMLCanvasElement = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx: CanvasRenderingContext2D = canvas.getContext("2d");
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, width, height);

    const base: string = (e.hilbert ? "/tiles/hilbert/" : "/tiles/") + ZOOM + "/";
    let left: number = TILES * TILES;
    let failed: boolean = false;
    for (let tx = 0; tx < TILES; tx++) {
        for (let ty = 0; ty < TILES; ty++) {
            const url: string = `${base}${tx}/${ty}.svg?v=${e.tileVersion}`;
            loadTile(url, (img) => {
                ctx.drawImage(img, MARGIN + tx * 256, HEADER + ty * 256, 256, 256);
                finish();
            }, () => {
                failed = true;
                finish();
            });
        }
    }

    function finish() {
        if (--left > 0) {
            return;
        }
        if (failed) {
            done("Some tiles of the map could not be loaded. Please try again.");
            return;
        }
        drawMap(ctx, e, HEADER);
        drawText(ctx, e, width, height);
        download(canvas, fileName(e.label), done);
    }
}
