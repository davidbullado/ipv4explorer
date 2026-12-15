/**
 * Export the map as an image: the whole IPv4 map (a search) or the part on
 * screen (the camera button). The highlighted blocks keep their colors and
 * the rest is grayed out, as on screen, under a title and above the credits
 * that the IP2Location LITE license asks for. Everything is drawn in the
 * browser, from the same SVG tiles as the map (cached by Cloudflare), so they
 * can be drawn larger than on screen and stay sharp. Only the map is drawn:
 * no "You are here" marker, the visitor's address stays private.
 */

/** a block on the map, in map points (the whole map is 65536 x 65536) */
export interface IRect {
    x: number;
    y: number;
    w: number;
    h: number;
}

/** the part of the map to draw: tiles of zoom z, from the world pixel (x, y) */
export interface IView {
    zoom: number;
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface IExport {
    title: string;
    subtitle: string;
    // [start, prefix, registry], or none
    blocks: number[][];
    rect: (start: number, prefix: number) => IRect;
    hilbert: boolean;
    // as in the tile URLs (already encoded)
    tileVersion: string;
    dataDate: string;
    // the part on screen; the whole map when missing
    view?: IView;
}

const BG: string = "#10141b";
const FONT: string = "system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
// same colors as the map: unknown or IANA, ARIN, RIPE, APNIC, LACNIC, AFRINIC
const COLORS: string[] = ["#e1e0d9", "#eda100", "#6250d6", "#e34948", "#008300", "#1baf7a"];
const LEGEND: [string, string][] = [["ARIN", COLORS[1]], ["RIPE NCC", COLORS[2]], ["APNIC", COLORS[3]],
    ["LACNIC", COLORS[4]], ["AFRINIC", COLORS[5]]];
// the largest side of an image of the screen, in pixels
const MAX_SIDE: number = 4096;
// the narrowest map in an image of the screen, in pixels
const MIN_WIDTH: number = 800;

/** share of the whole IPv4 space (2^32 addresses): "4.66%", "0.052%" */
export function ipv4Share(count: number): string {
    const p: number = count / 4294967296 * 100;
    if (p >= 1) {
        return p.toFixed(2) + "%";
    }
    return p >= 0.001 ? p.toPrecision(2) + "%" : "less than 0.001%";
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

/** where things go on the canvas, in canvas pixels */
interface ILayout {
    // canvas pixels per pixel of the map on screen
    scale: number;
    // size of the text and margins (1 = the size on a screen)
    unit: number;
    margin: number;
    width: number;
    height: number;
    mapTop: number;
    subtitle: string[];
    legendOwnLine: boolean;
    footerTwoLines: boolean;
}

function font(weight: number, size: number, unit: number): string {
    return `${weight} ${Math.round(size * unit)}px ${FONT}`;
}

function credits(e: IExport): string {
    return `Data: IP2Location LITE (CC BY-SA 4.0), NRO, IANA · ${e.dataDate}`;
}

function legendWidth(ctx: CanvasRenderingContext2D, unit: number): number {
    ctx.font = font(400, 13, unit);
    let w: number = 0;
    for (const [name] of LEGEND) {
        w += ctx.measureText(name).width + 28 * unit;
    }
    return w;
}

/** the words of the text on at most two lines */
function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
    if (ctx.measureText(text).width <= width) {
        return [text];
    }
    const words: string[] = text.split(" ");
    let first: string = words[0];
    let i: number = 1;
    while (i < words.length && ctx.measureText(first + " " + words[i]).width <= width) {
        first += " " + words[i++];
    }
    return [first, fit(ctx, words.slice(i).join(" "), width)];
}

function layout(ctx: CanvasRenderingContext2D, e: IExport, view: IView, scale: number, unit: number): ILayout {
    const margin: number = 24 * unit;
    const width: number = Math.round(view.width * scale + 2 * margin);
    const inner: number = width - 2 * margin;
    ctx.font = font(400, 17, unit);
    const subtitle: string[] = wrap(ctx, e.subtitle, inner);
    const legendOwnLine: boolean = subtitle.length > 1
        || ctx.measureText(e.subtitle).width + 24 * unit + legendWidth(ctx, unit) > inner;
    const lastLine: number = 74 + 24 * (subtitle.length - 1);
    const header: number = (legendOwnLine ? lastLine + 47 : lastLine + 21) * unit;
    ctx.font = font(600, 14, unit);
    let footer: number = ctx.measureText("ipv4.dev.sarl").width;
    ctx.font = font(400, 12, unit);
    footer += ctx.measureText("  ·  Z-order layout").width + 24 * unit + ctx.measureText(credits(e)).width;
    const footerTwoLines: boolean = footer > inner;
    const height: number = Math.round(header + view.height * scale + (footerTwoLines ? 66 : 48) * unit);
    return { scale, unit, margin, width, height, mapTop: header, subtitle, legendOwnLine, footerTwoLines };
}

function drawHighlight(ctx: CanvasRenderingContext2D, e: IExport, view: IView, l: ILayout) {
    // map points -> canvas pixels
    const k: number = Math.pow(2, view.zoom - 8);
    const s: number = l.scale;
    const left: number = l.margin;
    const top: number = l.mapTop;
    const X = (p: number) => left + (p * k - view.x) * s;
    const Y = (p: number) => top + (p * k - view.y) * s;
    const visible = (r: IRect) => r.x * k < view.x + view.width && (r.x + r.w) * k > view.x
        && r.y * k < view.y + view.height && (r.y + r.h) * k > view.y;
    const rects: [IRect, number][] = [];
    for (const [start, prefix, rir] of e.blocks) {
        const r: IRect = e.rect(start, prefix);
        if (visible(r)) {
            rects.push([r, rir]);
        }
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(left, top, view.width * s, view.height * s);
    ctx.clip();

    // the rest of the map, grayed and dimmed: the whole map minus the blocks
    ctx.beginPath();
    ctx.rect(X(0), Y(0), 65536 * k * s, 65536 * k * s);
    for (const [r] of rects) {
        ctx.rect(X(r.x), Y(r.y), r.w * k * s, r.h * k * s);
    }
    ctx.globalCompositeOperation = "saturation";
    ctx.fillStyle = "#808080";
    ctx.fill("evenodd");
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = "rgba(16, 20, 27, 0.5)";
    ctx.fill("evenodd");

    // the blocks, as on screen: a tile or more keeps the tile (and its
    // label), smaller ones take their own registry's color, the tiniest
    // become dots
    const dots: [number, number, number][] = [];
    ctx.strokeStyle = "#ffffff";
    for (const [r, rir] of rects) {
        const side: number = Math.min(r.w, r.h) * k;
        const x: number = X(r.x);
        const y: number = Y(r.y);
        const w: number = r.w * k * s;
        const h: number = r.h * k * s;
        if (side < 6) {
            dots.push([x + w / 2, y + h / 2, rir]);
        } else if (side < 256) {
            ctx.fillStyle = COLORS[rir] || COLORS[0];
            ctx.fillRect(x, y, w, h);
            ctx.lineWidth = 1.5 * s;
            ctx.strokeRect(x, y, w, h);
        } else {
            ctx.lineWidth = 2.5 * s;
            ctx.strokeRect(x, y, w, h);
        }
    }
    ctx.lineWidth = 1.5 * s;
    for (const [x, y, rir] of dots) {
        ctx.beginPath();
        ctx.arc(x, y, 4 * s, 0, 2 * Math.PI);
        ctx.fillStyle = COLORS[rir] || COLORS[0];
        ctx.fill();
        ctx.stroke();
    }
    ctx.restore();
}

function drawText(ctx: CanvasRenderingContext2D, e: IExport, l: ILayout) {
    const u: number = l.unit;
    const left: number = l.margin;
    const right: number = l.width - l.margin;
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = "left";

    // title, then what it holds
    ctx.fillStyle = "#ffffff";
    ctx.font = font(700, 30, u);
    ctx.fillText(fit(ctx, e.title, right - left), left, 46 * u);
    ctx.font = font(400, 17, u);
    ctx.fillStyle = "#c9ced6";
    l.subtitle.forEach((line, i) => ctx.fillText(line, left, (74 + 24 * i) * u));

    // registry colors: at the right of the second line, or on their own line
    ctx.font = font(400, 13, u);
    const y: number = (l.legendOwnLine ? 74 + 24 * (l.subtitle.length - 1) + 27 : 73) * u;
    let x: number = l.legendOwnLine ? left : right - legendWidth(ctx, u) + 13 * u;
    for (const [name, color] of LEGEND) {
        ctx.fillStyle = color;
        ctx.fillRect(x, y - 11 * u, 11 * u, 11 * u);
        x += 15 * u;
        ctx.fillStyle = "#c9ced6";
        ctx.fillText(name, x, y);
        x += ctx.measureText(name).width + 13 * u;
    }

    // footer: the site and the layout, and the credits
    const bottom: number = l.height - 19 * u;
    const first: number = l.footerTwoLines ? bottom - 20 * u : bottom;
    ctx.font = font(600, 14, u);
    ctx.fillStyle = "#ffffff";
    ctx.fillText("ipv4.dev.sarl", left, first);
    const site: number = ctx.measureText("ipv4.dev.sarl").width;
    ctx.font = font(400, 12, u);
    ctx.fillStyle = "#9aa3ae";
    ctx.fillText(e.hilbert ? "  ·  Hilbert layout" : "  ·  Z-order layout", left + site, first);
    if (l.footerTwoLines) {
        ctx.fillText(fit(ctx, credits(e), right - left), left, bottom);
    } else {
        ctx.textAlign = "right";
        ctx.fillText(credits(e), right, bottom);
    }
}

function fileName(title: string): string {
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
    return `ipv4-explorer-${slug || "map"}.png`;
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
    // the whole map: zoom 3, 8 x 8 tiles, 2048 x 2048 pixels, large text;
    // the screen: twice as sharp as on screen (less for a very large screen)
    const view: IView = e.view || { zoom: 3, x: 0, y: 0, width: 2048, height: 2048 };
    // (a map narrow on screen is enlarged, so that the title and the credits fit)
    const scale: number = e.view ? Math.min(Math.max(2, MIN_WIDTH / view.width), MAX_SIDE / Math.max(view.width, view.height)) : 1;
    const unit: number = e.view ? Math.min(scale, 2) : 2;
    const canvas: HTMLCanvasElement = document.createElement("canvas");
    const ctx: CanvasRenderingContext2D = canvas.getContext("2d");
    const l: ILayout = layout(ctx, e, view, scale, unit);
    canvas.width = l.width;
    canvas.height = l.height;
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, l.width, l.height);

    // the tiles in view, drawn inside the map area
    const n: number = Math.pow(2, view.zoom);
    const tiles: [number, number][] = [];
    const x0: number = Math.max(0, Math.floor(view.x / 256));
    const x1: number = Math.min(n - 1, Math.floor((view.x + view.width - 1) / 256));
    const y0: number = Math.max(0, Math.floor(view.y / 256));
    const y1: number = Math.min(n - 1, Math.floor((view.y + view.height - 1) / 256));
    for (let tx = x0; tx <= x1; tx++) {
        for (let ty = y0; ty <= y1; ty++) {
            tiles.push([tx, ty]);
        }
    }
    ctx.save();
    ctx.beginPath();
    ctx.rect(l.margin, l.mapTop, view.width * scale, view.height * scale);
    ctx.clip();
    const base: string = (e.hilbert ? "/tiles/hilbert/" : "/tiles/") + view.zoom + "/";
    let left: number = tiles.length + 1;
    let failed: boolean = false;
    const finish = () => {
        if (--left > 0) {
            return;
        }
        ctx.restore();
        if (failed) {
            done("Some tiles of the map could not be loaded. Please try again.");
            return;
        }
        if (e.blocks.length) {
            drawHighlight(ctx, e, view, l);
        }
        drawText(ctx, e, l);
        download(canvas, fileName(e.title), done);
    };
    for (const [tx, ty] of tiles) {
        const img = new Image();
        img.onload = () => {
            ctx.drawImage(img, l.margin + (tx * 256 - view.x) * scale, l.mapTop + (ty * 256 - view.y) * scale,
                256 * scale, 256 * scale);
            finish();
        };
        img.onerror = () => {
            failed = true;
            finish();
        };
        img.src = `${base}${tx}/${ty}.svg?v=${e.tileVersion}`;
    }
    // counted once more, so that an empty view finishes too
    finish();
}
